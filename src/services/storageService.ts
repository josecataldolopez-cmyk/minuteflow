import { MeetingMinute, ActionItem, Attendee, DirectoryItem, Organization, UserProfile } from '../types';
import { getSupabase, isSupabaseConfigured } from './supabaseClient';
import { INITIAL_ORGANIZATIONS, INITIAL_MINUTES, INITIAL_ACTION_ITEMS, INITIAL_ATTENDEES, INITIAL_DIRECTORIES, INITIAL_USER_PROFILE } from '../data/mockData';

/**
 * Función defensiva para parsear JSON de localStorage con fallback seguro
 */
function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    console.warn('PactaCloud: Error parseando JSON de localStorage, usando fallback:', err);
    return fallback;
  }
}

/**
 * Servicio unificado de persistencia para PactaCloud.
 * Sincroniza con Supabase PostgreSQL si está configurado, con fallback transparente a LocalStorage.
 */
export interface StorageMutationResult {
  success: boolean;
  error?: string;
}

export interface OrgAlertChangeEvent {
  table: 'minutes' | 'action_items';
  eventType: string;
}

const normText = (v?: string): string => (v || '').trim().toLowerCase();

/**
 * Resuelve un responsable o asistente contra el directorio institucional
 * para recuperar email, phone, rol y avatarUrl cuando una tarea solo guarda nombre.
 */
export function resolveAttendee(
  assignee?: Attendee,
  allAttendees?: Attendee[]
): Attendee | undefined {
  if (!assignee) return undefined;
  const cleanName = (assignee.name || '').trim();
  if (normText(cleanName) === 'sin asignar') return undefined;
  if (!assignee.id && !assignee.email?.trim() && !cleanName) return undefined;
  if (!allAttendees || allAttendees.length === 0) return assignee;

  const matchById = assignee.id
    ? allAttendees.find((a) => a.id === assignee.id)
    : undefined;
  const cleanEmail = normText(assignee.email);
  const matchByEmail =
    !matchById && cleanEmail
      ? allAttendees.find((a) => normText(a.email) !== '' && normText(a.email) === cleanEmail)
      : undefined;
  const cleanNormName = normText(cleanName);
  const matchByName =
    !matchById && !matchByEmail && cleanNormName
      ? allAttendees.find((a) => normText(a.name) === cleanNormName)
      : undefined;

  const match = matchById || matchByEmail || matchByName;
  if (!match) return assignee;

  const hasCanonicalId = Boolean(assignee.id && allAttendees.some((a) => a.id === assignee.id));
  return {
    ...match,
    ...assignee,
    id: hasCanonicalId ? assignee.id : match.id,
    name: cleanName || match.name,
    role: assignee.role?.trim() || match.role,
    email: assignee.email?.trim() || match.email || '',
    phone: assignee.phone?.trim() || match.phone,
    avatarUrl: assignee.avatarUrl || match.avatarUrl || '',
    organizationId: assignee.organizationId || match.organizationId,
  };
}

function readLocalAttendees(orgId: string): Attendee[] {
  if (typeof localStorage === 'undefined') return [];
  const saved = localStorage.getItem('minuteflow_attendees');
  const all: Attendee[] = safeJsonParse<Attendee[]>(saved, INITIAL_ATTENDEES);
  return all.filter((a) => (a.organizationId || 'org-redq') === orgId);
}

function mapAttendeeRow(att: {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  role?: string | null;
  avatar_url?: string | null;
  organization_id?: string | null;
}): Attendee {
  return {
    id: att.id,
    name: att.name,
    email: att.email || '',
    phone: att.phone || undefined,
    role: att.role || 'Miembro',
    avatarUrl: att.avatar_url || '',
    organizationId: att.organization_id || undefined,
  };
}

async function fetchSupabaseAttendeesSafe(
  supabase: NonNullable<ReturnType<typeof getSupabase>>,
  orgId: string
): Promise<Attendee[]> {
  try {
    const { data, error } = await supabase
      .from('attendees')
      .select('*')
      .eq('organization_id', orgId);
    if (error || !Array.isArray(data)) return [];
    return data.map(mapAttendeeRow);
  } catch {
    return [];
  }
}

function isMissingPhoneColumnError(err?: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === 'PGRST204' || err.code === '42703') return true;
  const msg = err.message || '';
  return /column.*phone|phone.*schema cache|phone.*does not exist/i.test(msg);
}

export function subscribeToOrgAlerts(
  orgId: string,
  onChange: (event: OrgAlertChangeEvent) => void
): () => void {
  const cleanOrgId = orgId?.trim();
  if (!cleanOrgId || !isSupabaseConfigured()) {
    return () => {};
  }
  const supabase = getSupabase();
  if (!supabase || typeof supabase.channel !== 'function') {
    return () => {};
  }

  const channel = supabase
    .channel(`org-alerts-${cleanOrgId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'minutes',
        filter: `organization_id=eq.${cleanOrgId}`,
      },
      (payload: { eventType?: string }) => {
        onChange({ table: 'minutes', eventType: payload.eventType || 'UNKNOWN' });
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'action_items',
        filter: `organization_id=eq.${cleanOrgId}`,
      },
      (payload: { eventType?: string }) => {
        onChange({ table: 'action_items', eventType: payload.eventType || 'UNKNOWN' });
      }
    )
    .subscribe((status: string) => {
      if (status === 'CHANNEL_ERROR') {
        console.warn(`PactaCloud: Error en suscripción Realtime para ${cleanOrgId}; usando estado local.`);
      }
    });

  return () => {
    try {
      if (typeof supabase.removeChannel === 'function') {
        void supabase.removeChannel(channel);
      } else if (typeof channel?.unsubscribe === 'function') {
        void channel.unsubscribe();
      }
    } catch {
      // Ignorar errores de cierre en modo offline o teardown
    }
  };
}

async function execSupabaseWrite(
  label: string,
  operation: () => PromiseLike<{ error: { message: string } | null }>
): Promise<StorageMutationResult> {
  try {
    const { error } = await operation();
    if (error) {
      console.error(`[Supabase ${label}]`, error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error de conexión con Supabase';
    console.error(`[Supabase ${label}]`, msg);
    return { success: false, error: msg };
  }
}

export const storageService = {
  // ================= ORGANIZACIONES =================
  async getOrganizations(): Promise<Organization[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      if (supabase) {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session) {
            const { data, error } = await supabase.from('organizations').select('*');
            if (!error && data) {
              return data.map((o: any) => ({
                id: o.id,
                name: o.name,
                code: o.code,
                taxId: o.tax_id,
                domain: o.domain,
                driveAccount: o.drive_account,
                driveWebhookUrl: o.drive_webhook_url,
                logoUrl: o.logo_url,
                plan: o.plan,
                createdAt: o.created_at,
                primaryColor: o.primary_color || '#4f46e5',
                secondaryColor: o.secondary_color,
                slogan: o.slogan,
                headerText: o.header_text,
                address: o.address
              }));
            }
            return [];
          }
        } catch (err) {
          console.warn('Fallback a localStorage para organizaciones:', err);
        }
      }
    }

    const saved = localStorage.getItem('minuteflow_organizations');
    return safeJsonParse<Organization[]>(saved, INITIAL_ORGANIZATIONS);
  },

  async createMyOrganizationOnboarding(params: {
    name: string;
    code: string;
    taxId?: string;
    address?: string;
    slogan?: string;
    primaryColor?: string;
  }): Promise<{ success: boolean; organization?: Organization; error?: string }> {
    if (!isSupabaseConfigured()) {
      const localOrg: Organization = {
        id: `org-${Date.now()}`,
        name: params.name.trim(),
        code: params.code.trim().toUpperCase(),
        taxId: params.taxId?.trim(),
        address: params.address?.trim(),
        slogan: params.slogan?.trim(),
        primaryColor: params.primaryColor || '#4f46e5',
        driveAccount: '',
        domain: '',
        plan: 'ENTERPRISE',
      };
      return { success: true, organization: localOrg };
    }

    const supabase = getSupabase();
    if (!supabase) return { success: false, error: 'Cliente Supabase no disponible' };

    const { data, error } = await supabase.rpc('create_my_organization', {
      p_name: params.name.trim(),
      p_code: params.code.trim().toUpperCase(),
      p_tax_id: params.taxId?.trim() || null,
      p_address: params.address?.trim() || null,
      p_slogan: params.slogan?.trim() || null,
      p_primary_color: params.primaryColor || '#4f46e5',
    });

    if (error || !data) {
      return { success: false, error: error?.message || 'No se pudo crear la institución' };
    }

    const org: Organization = {
      id: data.id,
      name: data.name,
      code: data.code,
      taxId: data.tax_id,
      domain: data.domain || '',
      driveAccount: data.drive_account || '',
      driveWebhookUrl: data.drive_webhook_url,
      logoUrl: data.logo_url,
      plan: data.plan || 'ENTERPRISE',
      primaryColor: data.primary_color || '#4f46e5',
      secondaryColor: data.secondary_color,
      slogan: data.slogan,
      headerText: data.header_text,
      address: data.address,
    };
    return { success: true, organization: org };
  },

  saveOrganizationsLocal(orgs: Organization[]): void {
    localStorage.setItem('minuteflow_organizations', JSON.stringify(orgs));
  },

  async updateSingleOrganization(org: Organization): Promise<StorageMutationResult> {
    if (!isSupabaseConfigured()) return { success: true };
    const supabase = getSupabase();
    if (!supabase) return { success: true };

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { success: true };

    return execSupabaseWrite('updateSingleOrganization', () =>
      supabase
        .from('organizations')
        .update({
          name: org.name,
          code: org.code,
          tax_id: org.taxId,
          domain: org.domain,
          drive_account: org.driveAccount,
          drive_webhook_url: org.driveWebhookUrl,
          logo_url: org.logoUrl,
          plan: org.plan,
          primary_color: org.primaryColor,
          secondary_color: org.secondaryColor,
          slogan: org.slogan,
          header_text: org.headerText,
          address: org.address
        })
        .eq('id', org.id)
    );
  },

  async saveOrganizations(orgs: Organization[]): Promise<StorageMutationResult> {
    this.saveOrganizationsLocal(orgs);
    return { success: true };
  },

  // ================= ACTAS (MINUTES) =================
  async getMinutes(orgId: string, knownAttendees?: Attendee[]): Promise<MeetingMinute[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      if (supabase) {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session) {
            const [minRes, actRes, fetchedAttendees] = await Promise.all([
              supabase.from('minutes').select('*').eq('organization_id', orgId).order('date', { ascending: false }),
              supabase.from('action_items').select('*').eq('organization_id', orgId),
              knownAttendees !== undefined
                ? Promise.resolve(knownAttendees)
                : fetchSupabaseAttendeesSafe(supabase, orgId)
            ]);

            if (!minRes.error && minRes.data) {
              const rawActions = actRes.data || [];
              const roster = knownAttendees ?? fetchedAttendees;
              return minRes.data.map((m: any) => {
                const minuteActions: ActionItem[] = rawActions
                  .filter((a: any) => a.minute_id === m.id)
                  .map((a: any) => ({
                    id: a.id,
                    text: a.title,
                    completed: a.status === 'COMPLETED',
                    priority: (a.priority ? a.priority.charAt(0).toUpperCase() + a.priority.slice(1).toLowerCase() : 'Medium') as any,
                    dueDate: a.due_date,
                    assignedTo:
                      a.assignee && String(a.assignee).trim().toLowerCase() !== 'sin asignar'
                        ? resolveAttendee(
                            { id: `att-${a.id}`, name: a.assignee, email: '', avatarUrl: a.assignee_avatar || '' },
                            roster
                          )
                        : undefined,
                    sourceMinuteId: a.minute_id,
                    organizationId: a.organization_id
                  }));

                return {
                  id: m.id,
                  title: m.title,
                  directory: m.directory_name || 'Actas Generales',
                  date: m.date,
                  time: m.time,
                  formattedDate: m.formatted_date,
                  status: m.status,
                  objectives: m.objectives,
                  pointsTreated: m.points_treated,
                  keyDecisions: Array.isArray(m.key_decisions) ? m.key_decisions : [],
                  nextSessionDate: m.next_session_date,
                  organizationId: m.organization_id,
                  recordingUrl: m.recording_url,
                  actionItems: minuteActions,
                  attendees: Array.isArray(m.attendees_list)
                    ? m.attendees_list.map((att: Attendee) => resolveAttendee(att, roster) || att)
                    : []
                };
              });
            }
          }
        } catch (err) {
          console.warn('Fallback a localStorage para actas:', err);
        }
      }
    }

    const saved = localStorage.getItem('minuteflow_minutes');
    const all: MeetingMinute[] = safeJsonParse<MeetingMinute[]>(saved, INITIAL_MINUTES);
    const localRoster = knownAttendees ?? readLocalAttendees(orgId);
    return all
      .filter((m) => (m.organizationId || 'org-redq') === orgId)
      .map((m) => ({
        ...m,
        attendees: Array.isArray(m.attendees)
          ? m.attendees.map((att) => resolveAttendee(att, localRoster) || att)
          : [],
        actionItems: Array.isArray(m.actionItems)
          ? m.actionItems.map((act) =>
              act.assignedTo ? { ...act, assignedTo: resolveAttendee(act.assignedTo, localRoster) } : act
            )
          : [],
      }));
  },

  saveMinutesLocal(minutes: MeetingMinute[]): void {
    localStorage.setItem('minuteflow_minutes', JSON.stringify(minutes));
  },

  async saveSingleMinute(minute: MeetingMinute, actionItems?: ActionItem[]): Promise<StorageMutationResult> {
    if (!isSupabaseConfigured()) return { success: true };
    const supabase = getSupabase();
    if (!supabase) return { success: true };

    const row = {
      id: minute.id,
      organization_id: minute.organizationId || 'org-redq',
      title: minute.title,
      directory_name: minute.directory,
      date: minute.date,
      time: minute.time || '12:00',
      formatted_date: minute.formattedDate,
      status: minute.status,
      objectives: minute.objectives,
      points_treated: minute.pointsTreated,
      key_decisions: minute.keyDecisions || [],
      attendees_list: minute.attendees || [],
      next_session_date: minute.nextSessionDate || null,
      recording_url: minute.recordingUrl || null,
      updated_at: new Date().toISOString()
    };

    const minResult = await execSupabaseWrite('saveSingleMinute', () =>
      supabase.from('minutes').upsert(row)
    );
    if (!minResult.success) return minResult;

    if (actionItems) {
      const actionRows = actionItems.map((a) => ({
        id: a.id,
        minute_id: minute.id,
        organization_id: a.organizationId || minute.organizationId || 'org-redq',
        title: a.text,
        assignee: a.assignedTo?.name || 'Sin asignar',
        assignee_avatar: a.assignedTo?.avatarUrl || null,
        due_date: a.dueDate,
        status: a.completed ? 'COMPLETED' : 'PENDING',
        priority: a.priority ? a.priority.toUpperCase() : 'MEDIUM'
      }));

      // Eliminar tareas removidas en el editor para esta acta
      const currentIds = actionItems.map((a) => a.id);
      const { data: existingRows } = await supabase
        .from('action_items')
        .select('id')
        .eq('minute_id', minute.id);

      if (existingRows && existingRows.length > 0) {
        const idsToDelete = existingRows
          .map((r: { id: string }) => r.id)
          .filter((id: string) => !currentIds.includes(id));

        if (idsToDelete.length > 0) {
          await execSupabaseWrite('deleteRemovedActionItems', () =>
            supabase.from('action_items').delete().in('id', idsToDelete)
          );
        }
      }

      if (actionRows.length > 0) {
        return execSupabaseWrite('upsertMinuteActionItems', () =>
          supabase.from('action_items').upsert(actionRows)
        );
      }
    }

    return { success: true };
  },

  async saveMinutes(minutes: MeetingMinute[]): Promise<StorageMutationResult> {
    localStorage.setItem('minuteflow_minutes', JSON.stringify(minutes));

    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      if (supabase) {
        const rows = minutes.map((m) => ({
          id: m.id,
          organization_id: m.organizationId || 'org-redq',
          title: m.title,
          directory_name: m.directory,
          date: m.date,
          time: m.time || '12:00',
          formatted_date: m.formattedDate,
          status: m.status,
          objectives: m.objectives,
          points_treated: m.pointsTreated,
          key_decisions: m.keyDecisions || [],
          attendees_list: m.attendees || [],
          next_session_date: m.nextSessionDate || null,
          recording_url: m.recordingUrl || null,
          updated_at: new Date().toISOString()
        }));

        if (rows.length > 0) {
          return execSupabaseWrite('saveMinutes', () =>
            supabase.from('minutes').upsert(rows)
          );
        }
      }
    }
    return { success: true };
  },

  async deleteMinute(minuteId: string): Promise<StorageMutationResult> {
    const saved = localStorage.getItem('minuteflow_minutes');
    if (saved) {
      const all = safeJsonParse<MeetingMinute[]>(saved, []);
      localStorage.setItem('minuteflow_minutes', JSON.stringify(all.filter((m) => m.id !== minuteId)));
    }

    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      if (supabase) {
        await execSupabaseWrite('deleteMinuteActions', () =>
          supabase.from('action_items').delete().eq('minute_id', minuteId)
        );
        return execSupabaseWrite('deleteMinute', () =>
          supabase.from('minutes').delete().eq('id', minuteId)
        );
      }
    }
    return { success: true };
  },

  // ================= COMPROMISOS / TAREAS =================
  async getActionItems(orgId: string, knownAttendees?: Attendee[]): Promise<ActionItem[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      if (supabase) {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session) {
            const [actRes, fetchedAttendees] = await Promise.all([
              supabase.from('action_items').select('*').eq('organization_id', orgId),
              knownAttendees !== undefined
                ? Promise.resolve(knownAttendees)
                : fetchSupabaseAttendeesSafe(supabase, orgId)
            ]);

            if (!actRes.error && actRes.data) {
              const roster = knownAttendees ?? fetchedAttendees;
              return actRes.data.map((a: any) => ({
                id: a.id,
                text: a.title,
                completed: a.status === 'COMPLETED',
                priority: (a.priority ? a.priority.charAt(0).toUpperCase() + a.priority.slice(1).toLowerCase() : 'Medium') as any,
                dueDate: a.due_date,
                assignedTo:
                  a.assignee && String(a.assignee).trim().toLowerCase() !== 'sin asignar'
                    ? resolveAttendee(
                        { id: `att-${a.id}`, name: a.assignee, email: '', avatarUrl: a.assignee_avatar || '' },
                        roster
                      )
                    : undefined,
                sourceMinuteId: a.minute_id,
                organizationId: a.organization_id
              }));
            }
            return [];
          }
        } catch (err) {
          console.warn('Fallback a localStorage para compromisos:', err);
        }
      }
    }

    const saved = localStorage.getItem('minuteflow_action_items');
    const all: ActionItem[] = safeJsonParse<ActionItem[]>(saved, INITIAL_ACTION_ITEMS);
    const localRoster = knownAttendees ?? readLocalAttendees(orgId);
    return all
      .filter((a) => (a.organizationId || 'org-redq') === orgId)
      .map((a) =>
        a.assignedTo ? { ...a, assignedTo: resolveAttendee(a.assignedTo, localRoster) } : a
      );
  },

  saveActionItemsLocal(items: ActionItem[]): void {
    localStorage.setItem('minuteflow_action_items', JSON.stringify(items));
  },

  async saveSingleActionItem(item: ActionItem): Promise<StorageMutationResult> {
    if (!isSupabaseConfigured()) return { success: true };
    const supabase = getSupabase();
    if (!supabase) return { success: true };

    const row = {
      id: item.id,
      minute_id: item.sourceMinuteId || null,
      organization_id: item.organizationId || 'org-redq',
      title: item.text,
      assignee: item.assignedTo?.name || 'Sin asignar',
      assignee_avatar: item.assignedTo?.avatarUrl || null,
      due_date: item.dueDate,
      status: item.completed ? 'COMPLETED' : 'PENDING',
      priority: item.priority ? item.priority.toUpperCase() : 'MEDIUM'
    };

    return execSupabaseWrite('saveSingleActionItem', () =>
      supabase.from('action_items').upsert(row)
    );
  },

  async saveActionItems(items: ActionItem[]): Promise<StorageMutationResult> {
    localStorage.setItem('minuteflow_action_items', JSON.stringify(items));

    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      if (supabase) {
        const rows = items.map((a) => ({
          id: a.id,
          minute_id: a.sourceMinuteId || null,
          organization_id: a.organizationId || 'org-redq',
          title: a.text,
          assignee: a.assignedTo?.name || 'Sin asignar',
          assignee_avatar: a.assignedTo?.avatarUrl || null,
          due_date: a.dueDate,
          status: a.completed ? 'COMPLETED' : 'PENDING',
          priority: a.priority ? a.priority.toUpperCase() : 'MEDIUM'
        }));

        if (rows.length > 0) {
          return execSupabaseWrite('saveActionItems', () =>
            supabase.from('action_items').upsert(rows)
          );
        }
      }
    }
    return { success: true };
  },

  // ================= CONTACTOS Y ASISTENTES =================
  async getAttendees(orgId: string): Promise<Attendee[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      if (supabase) {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session) {
            const { data, error } = await supabase
              .from('attendees')
              .select('*')
              .eq('organization_id', orgId);

            if (!error && data) {
              return data.map(mapAttendeeRow);
            }
            return [];
          }
        } catch (err) {
          console.warn('Fallback a localStorage para asistentes:', err);
        }
      }
    }

    const saved = localStorage.getItem('minuteflow_attendees');
    const all: Attendee[] = safeJsonParse<Attendee[]>(saved, INITIAL_ATTENDEES);
    return all.filter((a) => (a.organizationId || 'org-redq') === orgId);
  },

  saveAttendeesLocal(attendees: Attendee[]): void {
    localStorage.setItem('minuteflow_attendees', JSON.stringify(attendees));
  },

  async saveSingleAttendee(att: Attendee): Promise<StorageMutationResult> {
    if (!isSupabaseConfigured()) return { success: true };
    const supabase = getSupabase();
    if (!supabase) return { success: true };

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { success: true };

    const baseRow = {
      id: att.id,
      organization_id: att.organizationId || 'org-redq',
      name: att.name,
      email: att.email,
      role: att.role || 'Miembro',
      avatar_url: att.avatarUrl || null
    };
    const fullRow = {
      ...baseRow,
      phone: att.phone?.trim() || null
    };

    try {
      const { error } = await supabase.from('attendees').upsert(fullRow);
      if (!error) return { success: true };

      if (isMissingPhoneColumnError(error)) {
        console.warn('[Supabase saveSingleAttendee] Columna phone no existe aún en attendees; guardando sin phone.');
        return execSupabaseWrite('saveSingleAttendee', () =>
          supabase.from('attendees').upsert(baseRow)
        );
      }

      console.error('[Supabase saveSingleAttendee]', error.message);
      return { success: false, error: error.message };
    } catch (err: unknown) {
      const maybeErr = err as { code?: string; message?: string };
      if (isMissingPhoneColumnError(maybeErr)) {
        console.warn('[Supabase saveSingleAttendee] Columna phone no existe aún en attendees; guardando sin phone.');
        return execSupabaseWrite('saveSingleAttendee', () =>
          supabase.from('attendees').upsert(baseRow)
        );
      }
      const msg = err instanceof Error ? err.message : 'Error de conexión con Supabase';
      console.error('[Supabase saveSingleAttendee]', msg);
      return { success: false, error: msg };
    }
  },

  async deleteSingleAttendee(id: string): Promise<StorageMutationResult> {
    if (!isSupabaseConfigured()) return { success: true };
    const supabase = getSupabase();
    if (!supabase) return { success: true };

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { success: true };

    return execSupabaseWrite('deleteSingleAttendee', () =>
      supabase.from('attendees').delete().eq('id', id)
    );
  },

  async saveAttendees(attendees: Attendee[]): Promise<StorageMutationResult> {
    this.saveAttendeesLocal(attendees);
    return { success: true };
  },

  // ================= CARPETAS / DIRECTORIOS =================
  async getDirectories(orgId: string): Promise<DirectoryItem[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      if (supabase) {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session) {
            const { data, error } = await supabase
              .from('directories')
              .select('*')
              .eq('organization_id', orgId);

            if (!error && data) {
              return data.map((d: any) => ({
                id: d.id,
                name: d.name,
                count: 0,
                icon: 'folder',
                organizationId: d.organization_id
              }));
            }
            return [];
          }
        } catch (err) {
          console.warn('Fallback a localStorage para directorios:', err);
        }
      }
    }

    const saved = localStorage.getItem('minuteflow_directories');
    const all: DirectoryItem[] = safeJsonParse<DirectoryItem[]>(saved, INITIAL_DIRECTORIES);
    return all.filter((d) => (d.organizationId || 'org-redq') === orgId);
  },

  saveDirectoriesLocal(directories: DirectoryItem[]): void {
    localStorage.setItem('minuteflow_directories', JSON.stringify(directories));
  },

  async saveSingleDirectory(dir: DirectoryItem): Promise<StorageMutationResult> {
    if (!isSupabaseConfigured()) return { success: true };
    const supabase = getSupabase();
    if (!supabase) return { success: true };

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { success: true };

    return execSupabaseWrite('saveSingleDirectory', () =>
      supabase.from('directories').upsert({
        id: dir.id,
        organization_id: dir.organizationId || 'org-redq',
        name: dir.name,
        color: '#4f46e5'
      })
    );
  },

  async deleteSingleDirectory(id: string): Promise<StorageMutationResult> {
    if (!isSupabaseConfigured()) return { success: true };
    const supabase = getSupabase();
    if (!supabase) return { success: true };

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { success: true };

    return execSupabaseWrite('deleteSingleDirectory', () =>
      supabase.from('directories').delete().eq('id', id)
    );
  },

  async saveDirectories(directories: DirectoryItem[]): Promise<StorageMutationResult> {
    this.saveDirectoriesLocal(directories);
    return { success: true };
  },

  // ================= PERFIL DE USUARIO =================
  getUserProfile(): UserProfile {
    const saved = localStorage.getItem('minuteflow_user_profile');
    return safeJsonParse<UserProfile>(saved, INITIAL_USER_PROFILE);
  },

  saveUserProfile(profile: UserProfile): void {
    localStorage.setItem('minuteflow_user_profile', JSON.stringify(profile));
  },

  async getProfileFromSupabase(userId: string): Promise<UserProfile | null> {
    if (!isSupabaseConfigured()) return null;
    const supabase = getSupabase();
    if (!supabase) return null;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (error || !data) return null;
      return {
        id: data.id,
        name: data.full_name || 'Usuario',
        email: data.email,
        role: data.role === 'admin' || data.role === 'superadmin' ? 'Administrador' : 'Secretario de Actas',
        systemRole: data.role,
        avatarUrl: data.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(data.full_name || data.email)}`,
        organizationId: data.organization_id
      };
    } catch {
      return null;
    }
  },

  subscribeToOrgAlerts,

  // ================= SINCRONIZACIÓN CLOUD COMPLETA =================
  async syncAll(orgId: string): Promise<{
    success: boolean;
    message: string;
    organizations: Organization[];
    minutes: MeetingMinute[];
    actionItems: ActionItem[];
    attendees: Attendee[];
    directories: DirectoryItem[];
  }> {
    if (!isSupabaseConfigured()) {
      const attendees = await this.getAttendees(orgId);
      return {
        success: false,
        message: 'Supabase no está configurado. Operando con caché local.',
        organizations: await this.getOrganizations(),
        minutes: await this.getMinutes(orgId, attendees),
        actionItems: await this.getActionItems(orgId, attendees),
        attendees,
        directories: await this.getDirectories(orgId)
      };
    }

    try {
      const [organizations, rawMinutes, rawActionItems, attendees, directories] = await Promise.all([
        this.getOrganizations(),
        this.getMinutes(orgId, []),
        this.getActionItems(orgId, []),
        this.getAttendees(orgId),
        this.getDirectories(orgId)
      ]);

      const minutes = rawMinutes.map((m) => ({
        ...m,
        attendees: m.attendees.map((att) => resolveAttendee(att, attendees) || att),
        actionItems: m.actionItems.map((act) =>
          act.assignedTo ? { ...act, assignedTo: resolveAttendee(act.assignedTo, attendees) } : act
        )
      }));

      const actionItems = rawActionItems.map((act) =>
        act.assignedTo ? { ...act, assignedTo: resolveAttendee(act.assignedTo, attendees) } : act
      );

      return {
        success: true,
        message: `Sincronización completa: ${minutes.length} actas y ${actionItems.length} compromisos verificados.`,
        organizations,
        minutes,
        actionItems,
        attendees,
        directories
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error de sincronización con Supabase';
      const attendees = await this.getAttendees(orgId);
      return {
        success: false,
        message: msg,
        organizations: await this.getOrganizations(),
        minutes: await this.getMinutes(orgId, attendees),
        actionItems: await this.getActionItems(orgId, attendees),
        attendees,
        directories: await this.getDirectories(orgId)
      };
    }
  }
};

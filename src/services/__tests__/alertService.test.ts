import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  classifyAlerts,
  dismissAlert,
  formatAlertRelativeTime,
  getDismissedAlertIds,
  getReadAlertIds,
  markAlertRead,
  markAllAlertsRead,
} from '../alertService';
import { resolveAttendee, storageService, subscribeToOrgAlerts } from '../storageService';
import * as supabaseClientModule from '../supabaseClient';
import { ActionItem, Attendee, MeetingMinute, ScheduleItem } from '../../types';

describe('alertService & M1 hydration/realtime helpers', () => {
  const store: Record<string, string> = {};
  const now = new Date(2026, 11, 2, 10, 0, 0, 0); // 2026-12-02 10:00:00.000 local

  const roster: Attendee[] = [
    {
      id: 'att-miguel',
      name: 'Miguel Torres',
      email: 'miguel.torres@pactacloud.cl',
      phone: '+56 9 8765 4321',
      role: 'Director Legal',
      avatarUrl: '',
      organizationId: 'org-1',
    },
    {
      id: 'att-elena',
      name: 'Elena Vance',
      email: 'elena@pactacloud.cl',
      phone: '+56911112222',
      role: 'Presidenta',
      avatarUrl: '',
      organizationId: 'org-1',
    },
  ];

  beforeEach(() => {
    vi.restoreAllMocks();
    Object.keys(store).forEach((k) => delete store[k]);
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (key: string) => store[key] ?? null,
        setItem: (key: string, val: string) => {
          store[key] = val;
        },
        removeItem: (key: string) => {
          delete store[key];
        },
        clear: () => {
          Object.keys(store).forEach((k) => delete store[k]);
        },
      },
      configurable: true,
    });
  });

  it('classifies overdue, due_soon_48h, and excludes completed and >48h tasks', () => {
    const actionItems: ActionItem[] = [
      {
        id: 't-overdue',
        text: 'Enviar informe regulatorio',
        completed: false,
        dueDate: '2026-12-01',
        assignedTo: { id: 'att-row-1', name: 'Miguel Torres', email: '', avatarUrl: '' },
        sourceMinuteId: 'm-1',
        sourceMinuteTitle: 'Acta Comité',
      },
      {
        id: 't-today',
        text: 'Firmar acta ordinaria',
        completed: false,
        dueDate: '2026-12-02',
      },
      {
        id: 't-completed',
        text: 'Tarea completada vencida',
        completed: true,
        dueDate: '2026-11-20',
      },
      {
        id: 't-future',
        text: 'Tarea fuera de ventana 48h',
        completed: false,
        dueDate: '2026-12-10',
      },
    ];

    const alerts = classifyAlerts({
      actionItems,
      minutes: [],
      schedule: [],
      allAttendees: roster,
      now,
    });

    expect(alerts.map((a) => a.id)).toEqual(['task-t-overdue', 'task-t-today']);
    expect(alerts[0]).toMatchObject({
      category: 'overdue',
      severity: 'critical',
      targetType: 'task',
      targetId: 't-overdue',
      sourceMinuteId: 'm-1',
    });
    expect(alerts[0].assignee?.email).toBe('miguel.torres@pactacloud.cl');
    expect(alerts[0].assignee?.phone).toBe('+56 9 8765 4321');
    expect(alerts[1]).toMatchObject({
      category: 'due_soon_48h',
      severity: 'warning',
    });
  });

  it('enforces exact 48h vs 48h+1ms and local end-of-day date boundaries', () => {
    const atEndOfDec2 = new Date(2026, 11, 2, 23, 59, 59, 999);
    const exact48hDateOnly: ActionItem = {
      id: 't-48h-eod',
      text: 'Exacto 48h fin del día',
      completed: false,
      dueDate: '2026-12-04',
    };
    const sameDayNotOverdue: ActionItem = {
      id: 't-same-day',
      text: 'Vence hoy',
      completed: false,
      dueDate: '2026-12-02',
    };

    const resAtEndOfDec2 = classifyAlerts({
      actionItems: [exact48hDateOnly, sameDayNotOverdue],
      minutes: [],
      schedule: [],
      now: atEndOfDec2,
    });
    expect(resAtEndOfDec2.map((a) => ({ id: a.id, cat: a.category }))).toEqual([
      { id: 'task-t-same-day', cat: 'due_soon_48h' },
      { id: 'task-t-48h-eod', cat: 'due_soon_48h' },
    ]);

    // 1ms into Dec 3 turns Dec 2 task into overdue
    const startOfDec3 = new Date(2026, 11, 3, 0, 0, 0, 0);
    const resAtDec3 = classifyAlerts({
      actionItems: [sameDayNotOverdue],
      minutes: [],
      schedule: [],
      now: startOfDec3,
    });
    expect(resAtDec3[0].category).toBe('overdue');

    // Exact 48h vs 48h + 1ms using local ISO timestamps
    const exact48hIso: ActionItem = {
      id: 't-iso-48h',
      text: 'Exacto 48h ISO',
      completed: false,
      dueDate: '2026-12-04T10:00:00.000',
    };
    const over48hBy1Ms: ActionItem = {
      id: 't-iso-48h-1ms',
      text: '48h + 1ms ISO',
      completed: false,
      dueDate: '2026-12-04T10:00:00.001',
    };
    const pastBy1Ms: ActionItem = {
      id: 't-iso-past-1ms',
      text: 'Vencida por 1ms',
      completed: false,
      dueDate: '2026-12-02T09:59:59.999',
    };

    const boundaryAlerts = classifyAlerts({
      actionItems: [exact48hIso, over48hBy1Ms, pastBy1Ms],
      minutes: [],
      schedule: [],
      now,
    });

    expect(boundaryAlerts.map((a) => ({ id: a.id, cat: a.category }))).toEqual([
      { id: 'task-t-iso-past-1ms', cat: 'overdue' },
      { id: 'task-t-iso-48h', cat: 'due_soon_48h' },
    ]);
  });

  it('ignores invalid, missing, and calendar-rollover dates safely without throwing', () => {
    const badTasks: ActionItem[] = [
      { id: 't-empty', text: 'Sin fecha', completed: false, dueDate: '' },
      { id: 't-undef', text: 'Undefined', completed: false },
      { id: 't-rollover', text: 'Feb 30', completed: false, dueDate: '2026-02-30' },
      { id: 't-iso-rollover', text: 'ISO Feb 30', completed: false, dueDate: '2026-02-30T10:00:00' },
      { id: 't-month13', text: 'Mes 13', completed: false, dueDate: '2026-13-01' },
      { id: 't-garbage', text: 'Texto inválido', completed: false, dueDate: 'no-es-fecha' },
    ];
    const badMinutes: MeetingMinute[] = [
      {
        id: 'm-bad',
        title: 'Acta fecha mala',
        directory: 'General',
        date: '2026-12-01',
        formattedDate: '1 dic 2026',
        status: 'Borrador',
        pointsTreated: '',
        keyDecisions: [],
        actionItems: [],
        attendees: [],
        nextSessionDate: '2026-02-30',
      },
    ];
    const badSchedule: ScheduleItem[] = [
      {
        id: 's-bad',
        time: '10:00',
        ampm: 'AM',
        title: 'Sesión inválida',
        participants: 'Equipo',
        platform: 'Meet',
        date: 'invalid-date',
      },
    ];

    const alerts = classifyAlerts({
      actionItems: badTasks,
      minutes: badMinutes,
      schedule: badSchedule,
      now,
    });
    expect(alerts).toEqual([]);
  });

  it('classifies upcoming sessions from minutes and schedule with 12h/24h parsing and deterministic sort', () => {
    const minutes: MeetingMinute[] = [
      {
        id: 'm-past',
        title: 'Sesión pasada',
        directory: 'Legal',
        date: '2026-11-20',
        formattedDate: '20 nov 2026',
        time: '09:00 AM',
        status: 'Aprobada',
        pointsTreated: '',
        keyDecisions: [],
        actionItems: [],
        attendees: [],
        nextSessionDate: '2026-12-02', // 09:00 < 10:00 now -> past
      },
      {
        id: 'm-upcoming',
        title: 'Comité Directorio',
        directory: 'Directorio',
        date: '2026-12-01',
        formattedDate: '1 dic 2026',
        time: '02:30 PM',
        status: 'Aprobada',
        pointsTreated: '',
        keyDecisions: [],
        actionItems: [],
        attendees: [],
        nextSessionDate: '2026-12-04',
      },
      {
        id: 'm-too-far',
        title: 'Sesión lejana',
        directory: 'Directorio',
        date: '2026-12-01',
        formattedDate: '1 dic 2026',
        time: '10:00',
        status: 'Borrador',
        pointsTreated: '',
        keyDecisions: [],
        actionItems: [],
        attendees: [],
        nextSessionDate: '2026-12-20',
      },
    ];

    const schedule: ScheduleItem[] = [
      {
        id: 's-noon',
        time: '12:00',
        ampm: 'PM',
        title: 'Revisión Mediodía',
        participants: 'Gerencia',
        platform: 'Google Meet',
        date: '2026-12-02', // 12:00 >= 10:00
      },
      {
        id: 's-midnight-past',
        time: '12:00',
        ampm: 'AM',
        title: 'Mantenimiento Medianoche',
        participants: 'TI',
        platform: 'Zoom',
        date: '2026-12-02', // 00:00 < 10:00 -> past
      },
    ];

    const alerts = classifyAlerts({
      actionItems: [
        { id: 't-dup', text: 'Tarea duplicada', completed: false, dueDate: '2026-12-01' },
        { id: 't-dup', text: 'Tarea duplicada', completed: false, dueDate: '2026-12-01' },
      ],
      minutes,
      schedule,
      now,
    });

    expect(alerts.map((a) => a.id)).toEqual([
      'task-t-dup',
      'session-schedule-s-noon',
      'session-minute-m-upcoming',
    ]);
    expect(alerts[1].category).toBe('upcoming_session');
    expect(alerts[1].severity).toBe('info');
    expect(new Date(alerts[1].dueAt).getHours()).toBe(12);
    expect(new Date(alerts[2].dueAt).getHours()).toBe(14);
    expect(new Date(alerts[2].dueAt).getMinutes()).toBe(30);

    // IDs remain stable across 60s clock ticks
    const tickAlerts = classifyAlerts({
      actionItems: [{ id: 't-dup', text: 'Tarea duplicada', completed: false, dueDate: '2026-12-01' }],
      minutes,
      schedule,
      now: new Date(now.getTime() + 60_000),
    });
    expect(tickAlerts.map((a) => a.id)).toEqual(alerts.map((a) => a.id));
  });

  it('formats relative alert times in Spanish', () => {
    const yesterdayIso = new Date(2026, 11, 1, 10, 0, 0, 0).toISOString();
    const soonIso = new Date(2026, 11, 2, 16, 0, 0, 0).toISOString();
    expect(formatAlertRelativeTime(yesterdayIso, 'overdue', now)).toContain('Venció hace');
    expect(formatAlertRelativeTime(soonIso, 'due_soon_48h', now)).toContain('Vence en 6 h');
  });

  it('resolves attendee email and phone by id, email, or name and ignores Sin asignar', () => {
    expect(resolveAttendee({ id: 'x', name: 'Sin asignar', email: '', avatarUrl: '' }, roster)).toBeUndefined();

    const byName = resolveAttendee(
      { id: 'att-row-99', name: '  miguel torres ', email: '', avatarUrl: '' },
      roster
    );
    expect(byName?.id).toBe('att-miguel');
    expect(byName?.email).toBe('miguel.torres@pactacloud.cl');
    expect(byName?.phone).toBe('+56 9 8765 4321');

    const byEmail = resolveAttendee(
      { id: 'att-row-100', name: 'E. Vance', email: 'ELENA@PACTACLOUD.CL', avatarUrl: '' },
      roster
    );
    expect(byEmail?.id).toBe('att-elena');
    expect(byEmail?.phone).toBe('+56911112222');
  });

  it('retries saveSingleAttendee without phone when Supabase lacks phone column (PGRST204/42703)', async () => {
    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const payloads: Record<string, unknown>[] = [];

    vi.spyOn(supabaseClientModule, 'getSupabase').mockReturnValue({
      auth: {
        getSession: async () => ({ data: { session: { user: { id: 'u-1' } } } }),
      },
      from: () => ({
        upsert: async (row: Record<string, unknown>) => {
          payloads.push(row);
          if ('phone' in row) {
            return {
              error: {
                code: 'PGRST204',
                message: "Could not find the 'phone' column of 'attendees' in the schema cache",
              },
            };
          }
          return { error: null };
        },
      }),
    } as unknown as ReturnType<typeof supabaseClientModule.getSupabase>);

    const result = await storageService.saveSingleAttendee({
      id: 'att-1',
      name: 'Ana Pérez',
      email: 'ana@pactacloud.cl',
      phone: '+56 9 5555 0000',
      avatarUrl: '',
      organizationId: 'org-1',
    });

    expect(result).toEqual({ success: true });
    expect(payloads).toHaveLength(2);
    expect(payloads[0]).toHaveProperty('phone', '+56 9 5555 0000');
    expect(payloads[1]).not.toHaveProperty('phone');
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('subscribeToOrgAlerts safely no-ops in Demo/offline mode and cleans up channel on unsubscribe', () => {
    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(false);
    const noopUnsub = subscribeToOrgAlerts('org-1', vi.fn());
    expect(() => noopUnsub()).not.toThrow();

    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);
    const removeChannel = vi.fn();
    const handlers: Array<(payload: { eventType?: string }) => void> = [];
    const fakeChannel = {
      on: vi.fn((_type: string, _filter: unknown, cb: (payload: { eventType?: string }) => void) => {
        handlers.push(cb);
        return fakeChannel;
      }),
      subscribe: vi.fn(() => fakeChannel),
    };
    const channelFn = vi.fn(() => fakeChannel);

    vi.spyOn(supabaseClientModule, 'getSupabase').mockReturnValue({
      channel: channelFn,
      removeChannel,
    } as unknown as ReturnType<typeof supabaseClientModule.getSupabase>);

    const onChange = vi.fn();
    const unsub = subscribeToOrgAlerts('org-abc', onChange);
    expect(channelFn).toHaveBeenCalledWith('org-alerts-org-abc');
    expect(handlers).toHaveLength(2);

    handlers[0]({ eventType: 'UPDATE' });
    handlers[1]({ eventType: 'INSERT' });
    expect(onChange).toHaveBeenNthCalledWith(1, { table: 'minutes', eventType: 'UPDATE' });
    expect(onChange).toHaveBeenNthCalledWith(2, { table: 'action_items', eventType: 'INSERT' });

    unsub();
    expect(removeChannel).toHaveBeenCalledWith(fakeChannel);
  });

  it('deduplicates duplicate minute/schedule IDs and safely falls back when upcomingWindowHours is NaN/Infinity', () => {
    const dupMinutes: MeetingMinute[] = [
      {
        id: 'm-dup',
        title: 'Comité Duplicado',
        directory: 'Directorio',
        date: '2026-12-01',
        formattedDate: '1 dic 2026',
        time: '11:00 AM',
        status: 'Aprobada',
        pointsTreated: '',
        keyDecisions: [],
        actionItems: [],
        attendees: [],
        nextSessionDate: '2026-12-03',
      },
      {
        id: 'm-dup',
        title: 'Comité Duplicado (copia)',
        directory: 'Directorio',
        date: '2026-12-01',
        formattedDate: '1 dic 2026',
        time: '11:00 AM',
        status: 'Aprobada',
        pointsTreated: '',
        keyDecisions: [],
        actionItems: [],
        attendees: [],
        nextSessionDate: '2026-12-03',
      },
    ];
    const dupSchedule: ScheduleItem[] = [
      {
        id: 's-dup',
        time: '03:00',
        ampm: 'PM',
        title: 'Sesión Duplicada',
        participants: 'Equipo',
        platform: 'Meet',
        date: '2026-12-03',
      },
      {
        id: 's-dup',
        time: '03:00',
        ampm: 'PM',
        title: 'Sesión Duplicada (copia)',
        participants: 'Equipo',
        platform: 'Meet',
        date: '2026-12-03',
      },
    ];

    const nanAlerts = classifyAlerts({
      actionItems: [],
      minutes: dupMinutes,
      schedule: dupSchedule,
      now,
      upcomingWindowHours: Number.NaN,
    });
    expect(nanAlerts.map((a) => a.id)).toEqual(['session-minute-m-dup', 'session-schedule-s-dup']);

    const infAlerts = classifyAlerts({
      actionItems: [],
      minutes: dupMinutes,
      schedule: dupSchedule,
      now,
      upcomingWindowHours: Number.POSITIVE_INFINITY,
    });
    expect(infAlerts.map((a) => a.id)).toEqual(['session-minute-m-dup', 'session-schedule-s-dup']);
  });

  it('subscribeToOrgAlerts returns a no-op without calling supabase.channel when orgId is blank or whitespace', () => {
    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);
    const channelFn = vi.fn();
    vi.spyOn(supabaseClientModule, 'getSupabase').mockReturnValue({
      channel: channelFn,
      removeChannel: vi.fn(),
    } as unknown as ReturnType<typeof supabaseClientModule.getSupabase>);

    const unsubWhitespace = subscribeToOrgAlerts('   ', vi.fn());
    const unsubEmpty = subscribeToOrgAlerts('', vi.fn());

    expect(channelFn).not.toHaveBeenCalled();
    expect(() => {
      unsubWhitespace();
      unsubEmpty();
    }).not.toThrow();
  });

  it('persists read and dismissed alert IDs scoped by organization', () => {
    markAlertRead('task-1', 'org-a');
    markAllAlertsRead(['task-2', 'session-minute-m1'], 'org-a');
    dismissAlert('task-1', 'org-a');

    expect(Array.from(getReadAlertIds('org-a'))).toEqual(['task-1', 'task-2', 'session-minute-m1']);
    expect(Array.from(getReadAlertIds('org-b'))).toEqual([]);
    expect(Array.from(getDismissedAlertIds('org-a'))).toEqual(['task-1']);
    expect(Array.from(getDismissedAlertIds('org-b'))).toEqual([]);
  });
});

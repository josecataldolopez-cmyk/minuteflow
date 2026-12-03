// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import {
  formatLocalDate,
  addLocalDays,
  makeOrganization,
  makeUserProfile,
  makeAttendee,
  makeActionItem,
  makeMinute,
  makeScheduleItem,
  createMockReq,
  createMockRes,
  seedAppLocalStorage,
  installDomSpies
} from './fixtures/mockFactory.mjs';

const mockSupabaseState = {
  configured: false,
  session: null,
  realtimeCallbacks: [],
  profiles: [],
  minutes: [],
  actionItems: [],
  attendees: [],
  organizations: [],
  directories: []
};

vi.mock('@/src/services/supabaseClient', () => ({
  isSupabaseConfigured: () => mockSupabaseState.configured,
  getSupabase: () => {
    if (!mockSupabaseState.configured) return null;
    const makeTableQuery = (table) => {
      const getRows = () => {
        if (table === 'profiles') return mockSupabaseState.profiles;
        if (table === 'organizations') return mockSupabaseState.organizations;
        if (table === 'minutes') return mockSupabaseState.minutes;
        if (table === 'action_items') return mockSupabaseState.actionItems;
        if (table === 'attendees') return mockSupabaseState.attendees;
        if (table === 'directories') return mockSupabaseState.directories;
        return [];
      };
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        single: async () => ({ data: getRows()[0] || null, error: null }),
        maybeSingle: async () => ({ data: getRows()[0] || null, error: null }),
        upsert: async () => ({ data: null, error: null }),
        insert: async () => ({ data: null, error: null }),
        update: async () => ({ data: null, error: null }),
        delete: async () => ({ data: null, error: null }),
        then: (resolve) => resolve({ data: getRows(), error: null })
      };
      return chain;
    };
    const channelMock = {
      on: (_event, filter, cb) => {
        mockSupabaseState.realtimeCallbacks.push({ filter, cb });
        return channelMock;
      },
      subscribe: () => channelMock
    };
    return {
      auth: {
        getSession: async () => ({ data: { session: mockSupabaseState.session }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } })
      },
      from: (table) => makeTableQuery(table),
      channel: () => channelMock,
      removeChannel: vi.fn()
    };
  },
  testSupabaseConnection: async () => ({ success: mockSupabaseState.configured, message: 'Mock' })
}));

async function ensureExportDialogOpen() {
  const existing = screen.queryByRole('dialog');
  if (existing && document.body.contains(existing)) return existing;
  fireEvent.click(screen.getByRole('button', { name: /Exportar/i }));
  return await screen.findByRole('dialog');
}

describe('Tier 4 — Real-World PactaCloud Scenarios', () => {
  let domSpies;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSupabaseState.configured = false;
    mockSupabaseState.session = null;
    mockSupabaseState.realtimeCallbacks = [];
    mockSupabaseState.profiles = [];
    domSpies = installDomSpies();
  });

  afterEach(() => {
    domSpies.restore();
    vi.unstubAllGlobals();
  });

  it('T4-01: Board Secretary full governance loop across MinuteEditorView, alerts, email mailto fallback, WhatsApp, .ics, and Google Calendar', async () => {
    const today = new Date();
    const yesterday = formatLocalDate(addLocalDays(today, -1));
    const tomorrow = formatLocalDate(addLocalDays(today, 1));
    const inThreeDays = formatLocalDate(addLocalDays(today, 3));

    const org = makeOrganization();
    const attendee = makeAttendee({ id: 'att-sec-1', name: 'Elena Vance', email: 'elena.v@redq.cl', phone: '+56 9 8765 4321' });

    seedAppLocalStorage({
      organizations: [org],
      currentOrgId: org.id,
      userProfile: makeUserProfile({ organizationId: org.id, organizationName: org.name }),
      allAttendees: [attendee],
      minutes: [],
      actionItems: [],
      directories: [{ id: 'dir-1', name: 'Directorio', count: 0, organizationId: org.id }]
    });

    const fetch503 = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ ok: false, configured: false, fallback: 'mailto', error: 'Unconfigured' })
    });
    vi.stubGlobal('fetch', fetch503);

    const { default: App } = await import('@/src/App');
    render(<App />);

    // 1. Create and approve minute in MinuteEditorView with nextSessionDate + overdue & due-soon tasks
    fireEvent.click(await screen.findByRole('button', { name: /Crear Acta/i }));
    fireEvent.change(await screen.findByPlaceholderText(/Sesión Extraordinaria de Directorio Q3/i), {
      target: { value: 'Acta de Directorio Ejecutivo Q4' }
    });
    fireEvent.change(screen.getByLabelText(/Fecha de Próxima Reunión/i), {
      target: { value: inThreeDays }
    });

    const syncCheckbox = screen.getByLabelText(/Agendar automáticamente al guardar el acta/i);
    expect(syncCheckbox).toBeChecked();
    fireEvent.click(syncCheckbox);

    const taskInputs = screen.getAllByPlaceholderText(/Descripción del compromiso/i);
    expect(taskInputs.length).toBeGreaterThanOrEqual(2);
    const row0 = taskInputs[0].parentElement.parentElement;
    const row1 = taskInputs[1].parentElement.parentElement;
    const dateInput0 = row0.querySelector('input[type="date"]');
    const dateInput1 = row1.querySelector('input[type="date"]');
    expect(dateInput0).not.toBeNull();
    expect(dateInput1).not.toBeNull();

    fireEvent.change(taskInputs[0], { target: { value: 'Firmar anexo presupuestario vencido' } });
    fireEvent.change(dateInput0, { target: { value: yesterday } });
    fireEvent.change(taskInputs[1], { target: { value: 'Enviar informe de cumplimiento 24h' } });
    fireEvent.change(dateInput1, { target: { value: tomorrow } });

    fireEvent.click(screen.getByRole('button', { name: /Aprobar y Guardar/i }));

    // Return from Library to Dashboard
    fireEvent.click(screen.getByTitle(/Alternar entre Tablero y Biblioteca/i));

    // 2. Verify TopAppBar & Dashboard show all 3 alert categories
    await waitFor(() => {
      const bellBtn = document.getElementById('btn-notifications');
      expect(bellBtn).not.toBeNull();
      expect(bellBtn.textContent || '').toMatch(/3/);
    });
    expect((await screen.findAllByText(/Firmar anexo presupuestario vencido/i)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Enviar informe de cumplimiento 24h/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Acta de Directorio Ejecutivo Q4/i).length).toBeGreaterThan(0);

    // 3. Open ExportShareModal from recent minute card and send Email -> 503 -> mailto: fallback
    const dialog = await ensureExportDialogOpen();

    fireEvent.click(within(dialog).getByText(/Correo Institucional/i));
    fireEvent.click(within(dialog).getByRole('button', { name: /Enviar Notificación/i }));
    await waitFor(() => expect(fetch503).toHaveBeenCalledTimes(1));

    await waitFor(() => {
      const mailtoAnchor = dialog.querySelector('a[href^="mailto:"]');
      if (domSpies.getMailtoUrls().length === 0 && mailtoAnchor) {
        fireEvent.click(mailtoAnchor);
      }
      const mailtos = [
        ...domSpies.getMailtoUrls(),
        ...(mailtoAnchor ? [mailtoAnchor.getAttribute('href') || ''] : [])
      ];
      expect(mailtos.length).toBeGreaterThan(0);
      expect(mailtos[0]).toContain('elena.v@redq.cl');
      expect(mailtos[0]).toContain('%20');
      expect(mailtos[0]).not.toMatch(/\+/);
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Guardando\.\.\./i })).not.toBeInTheDocument();
    });

    // 4. Send WhatsApp
    const waDialog = await ensureExportDialogOpen();
    fireEvent.click(within(waDialog).getByText(/WhatsApp Business/i));
    fireEvent.click(within(waDialog).getByRole('button', { name: /Enviar Notificación/i }));
    await waitFor(() => {
      expect(domSpies.getWhatsAppUrls().length).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Guardando\.\.\./i })).not.toBeInTheDocument();
    });

    // 5. Download .ics & Open Google Calendar
    const calDialog = await ensureExportDialogOpen();
    fireEvent.click(within(calDialog).getByText(/Google Calendar & iCal/i));
    fireEvent.click(within(calDialog).getByRole('button', { name: /Abrir y Agendar en Google Calendar/i }));
    fireEvent.click(within(calDialog).getByRole('button', { name: /Descargar archivo \.ics/i }));

    expect(domSpies.getCalendarUrls().length).toBeGreaterThan(0);
    const icsFiles = await domSpies.getDownloadedIcsTexts();
    expect(icsFiles.length).toBeGreaterThan(0);
    expect(icsFiles[0].text).toContain('BEGIN:VCALENDAR');
    expect(icsFiles[0].text).toContain('END:VCALENDAR');

    domSpies.assertNoConsoleErrors();
  });

  it('T4-02: Demo / Offline mode supports contact phone creation, task creation, alerts, WhatsApp, mailto:, and .ics via localStorage', async () => {
    const org = makeOrganization();
    const attendee = makeAttendee({ id: 'att-off-1', name: 'José Cataldo', email: 'jose.cataldo@redq.cl', phone: '+56 9 1111 0000' });

    seedAppLocalStorage({
      organizations: [org],
      currentOrgId: org.id,
      userProfile: makeUserProfile({ organizationId: org.id, organizationName: org.name }),
      allAttendees: [attendee],
      minutes: [makeMinute({ id: 'min-off-1', organizationId: org.id, attendees: [attendee] })],
      actionItems: [],
      directories: [{ id: 'dir-1', name: 'General', count: 1, organizationId: org.id }]
    });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline')));

    const { default: App } = await import('@/src/App');
    render(<App />);

    // Go to Settings -> Directory tab -> add contact with phone
    fireEvent.click(await screen.findByRole('button', { name: /Ir a Configuración/i }));
    const directoryTab = (await screen.findAllByRole('button', { name: /Directorio/i }))[0];
    fireEvent.click(directoryTab);

    fireEvent.click(await screen.findByRole('button', { name: /Agregar Miembro/i }));
    fireEvent.change(screen.getByPlaceholderText(/Nombre y Apellidos/i), { target: { value: 'Camila Rojas' } });
    fireEvent.change(screen.getByPlaceholderText(/correo@institucion\.cl/i), { target: { value: 'camila@redq.cl' } });
    fireEvent.change(screen.getByPlaceholderText(/tel[eé]fono|whatsapp|celular|\+56/i), {
      target: { value: '+56 9 7777 8888' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Guardar Miembro/i }));

    // Verify persisted in localStorage
    const storedAttendees = JSON.parse(localStorage.getItem('minuteflow_attendees') || '[]');
    expect(storedAttendees.some((a) => a.name === 'Camila Rojas' && a.phone === '+56 9 7777 8888')).toBe(true);

    // Return to Dashboard and add a task due tomorrow
    const dashNav = screen.getByTitle(/Alternar entre Tablero y Biblioteca/i);
    fireEvent.click(dashNav);
    // Ensure we are on Dashboard (if toggled to library, click again)
    if (!screen.queryByTitle(/Agregar tarea o acuerdo/i)) {
      fireEvent.click(screen.getByTitle(/Alternar entre Tablero y Biblioteca/i));
    }

    fireEvent.click(await screen.findByTitle(/Agregar tarea o acuerdo/i));
    fireEvent.change(screen.getByPlaceholderText(/Escribe la tarea o compromiso oficial/i), {
      target: { value: 'Revisar acta offline' }
    });
    const tomorrow = formatLocalDate(addLocalDays(new Date(), 1));
    fireEvent.change(screen.getByLabelText(/Fecha límite/i), { target: { value: tomorrow } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar/i }));

    expect((await screen.findAllByText(/Revisar acta offline/i)).length).toBeGreaterThan(0);

    // Check TopAppBar bell badge reflects live alert
    await waitFor(() => {
      const bellBtn = document.getElementById('btn-notifications');
      expect(bellBtn).not.toBeNull();
      expect(bellBtn.textContent || '').toMatch(/[1-9]/);
    });

    // Open ExportShareModal in offline mode: trigger mailto: fallback, WhatsApp, and .ics
    const dialog = await ensureExportDialogOpen();

    fireEvent.click(within(dialog).getByText(/Correo Institucional/i));
    fireEvent.click(within(dialog).getByRole('button', { name: /Enviar Notificación/i }));
    await waitFor(() => {
      const mailtoAnchor = dialog.querySelector('a[href^="mailto:"]');
      if (domSpies.getMailtoUrls().length === 0 && mailtoAnchor) {
        fireEvent.click(mailtoAnchor);
      }
      const mailtos = [
        ...domSpies.getMailtoUrls(),
        ...(mailtoAnchor ? [mailtoAnchor.getAttribute('href') || ''] : [])
      ];
      expect(mailtos.length).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Guardando\.\.\./i })).not.toBeInTheDocument();
    });

    const waDialog = await ensureExportDialogOpen();
    fireEvent.click(within(waDialog).getByText(/WhatsApp Business/i));
    fireEvent.click(within(waDialog).getByRole('button', { name: /Enviar Notificación/i }));
    await waitFor(() => {
      expect(domSpies.getWhatsAppUrls().length).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Guardando\.\.\./i })).not.toBeInTheDocument();
    });

    const calDialog = await ensureExportDialogOpen();
    fireEvent.click(within(calDialog).getByText(/Google Calendar & iCal/i));
    fireEvent.click(within(calDialog).getByRole('button', { name: /Descargar archivo \.ics/i }));
    expect((await domSpies.getDownloadedIcsTexts()).length).toBeGreaterThan(0);

    domSpies.assertNoConsoleErrors();
  });

  it('T4-03: Multi-tenant isolation scopes alerts, emails, WhatsApp phones, and Calendar exports strictly to active org', async () => {
    const yesterday = formatLocalDate(addLocalDays(new Date(), -1));
    const tomorrow = formatLocalDate(addLocalDays(new Date(), 1));

    const orgRedq = makeOrganization({ id: 'org-redq', name: 'REDQ Consultores y Tecnología', code: 'REDQ-CORP' });
    const orgColegio = makeOrganization({ id: 'org-colegio', name: 'Colegio San Ignacio El Bosque', code: 'CSANIGNACIO' });

    const attRedq = makeAttendee({ id: 'att-r', name: 'Miguel Torres', email: 'miguel.t@redq.cl', phone: '+56 9 1000 2000', organizationId: orgRedq.id });
    const attColegio = makeAttendee({ id: 'att-c', name: 'Padre Gonzalo', email: 'rectoria@sanignacio.cl', phone: '+56 9 3000 4000', organizationId: orgColegio.id });

    seedAppLocalStorage({
      organizations: [orgRedq, orgColegio],
      currentOrgId: orgRedq.id,
      userProfile: makeUserProfile({ systemRole: 'superadmin', organizationId: orgRedq.id, organizationName: orgRedq.name }),
      allAttendees: [attRedq, attColegio],
      minutes: [
        makeMinute({ id: 'min-r', title: 'Acta REDQ', attendees: [attRedq], organizationId: orgRedq.id }),
        makeMinute({ id: 'min-c', title: 'Consejo San Ignacio', attendees: [attColegio], organizationId: orgColegio.id })
      ],
      actionItems: [
        makeActionItem({ id: 'act-r', text: 'Compromiso REDQ', completed: false, dueDate: yesterday, assignedTo: attRedq, organizationId: orgRedq.id }),
        makeActionItem({ id: 'act-c', text: 'Calendario Escolar', completed: false, dueDate: tomorrow, assignedTo: attColegio, organizationId: orgColegio.id })
      ],
      directories: [
        { id: 'dir-r', name: 'REDQ', count: 1, organizationId: orgRedq.id },
        { id: 'dir-c', name: 'Colegio', count: 1, organizationId: orgColegio.id }
      ]
    });

    const { default: App } = await import('@/src/App');
    render(<App />);

    expect((await screen.findAllByText(/Compromiso REDQ/i)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Calendario Escolar/i)).not.toBeInTheDocument();

    // Switch to Colegio San Ignacio
    const switcherBtn = screen.getByTitle(/Cambiar de Establecimiento/i);
    fireEvent.click(switcherBtn);
    fireEvent.click(await within(switcherBtn.parentElement).findByText(/Colegio San Ignacio El Bosque/i));

    expect((await screen.findAllByText(/Calendario Escolar/i)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Compromiso REDQ/i)).not.toBeInTheDocument();

    // Open ExportShareModal for Colegio minute and verify WhatsApp/Calendar target Colegio attendee only
    fireEvent.click(screen.getByRole('button', { name: /Exportar/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Consejo San Ignacio/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByText(/Google Calendar & iCal/i));
    fireEvent.click(within(dialog).getByRole('button', { name: /Abrir y Agendar en Google Calendar/i }));

    const calUrls = domSpies.getCalendarUrls();
    expect(calUrls.length).toBeGreaterThan(0);
    const addEmails = new URL(calUrls[0]).searchParams.get('add') || '';
    expect(addEmails).toContain('rectoria@sanignacio.cl');
    expect(addEmails).not.toContain('miguel.t@redq.cl');

    domSpies.assertNoConsoleErrors();
  });

  it('T4-04: Supabase hydration gap recovery resolves Miguel Torres real email and phone from allAttendees', async () => {
    const { resolveAttendee } = await import('@/src/services/storageService');
    const { classifyAlerts } = await import('@/src/services/alertService');
    const notifModules = import.meta.glob('../../src/services/notificationService.{ts,tsx,js,mjs}');
    const loadNotif = Object.values(notifModules)[0];
    if (!loadNotif) {
      throw new Error('notificationService not yet implemented (expected in M2/M3)');
    }
    const { sendEmailNotification, buildWhatsAppUrl } = await loadNotif();

    const directory = [
      makeAttendee({
        id: 'att-miguel',
        name: 'Miguel Torres',
        email: 'miguel.t@redq.cl',
        phone: '+56 9 1111 2222'
      })
    ];
    const hydratedTask = makeActionItem({
      id: 'act-supa-row',
      text: 'Actualizar certificado TLS',
      completed: false,
      dueDate: '2026-12-03',
      assignedTo: {
        id: 'att-act-supa-row',
        name: 'Miguel Torres',
        email: '',
        avatarUrl: ''
      }
    });

    const resolved = resolveAttendee(hydratedTask.assignedTo, directory);
    expect(resolved?.email).toBe('miguel.t@redq.cl');
    expect(resolved?.phone).toBe('+56 9 1111 2222');

    const alerts = classifyAlerts({
      actionItems: [hydratedTask],
      minutes: [],
      schedule: [],
      allAttendees: directory,
      now: new Date(2026, 11, 2, 10, 0, 0, 0)
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].assignee?.email).toBe('miguel.t@redq.cl');
    expect(alerts[0].assignee?.phone).toBe('+56 9 1111 2222');

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, provider: 'resend', recipientsCount: 1 })
    });
    vi.stubGlobal('fetch', fetchMock);

    const emailRes = await sendEmailNotification({
      to: [alerts[0].assignee.email],
      subject: `Alerta: ${hydratedTask.text}`,
      text: 'Por favor completar antes del vencimiento.'
    });
    expect(emailRes.ok).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).to).toEqual(['miguel.t@redq.cl']);

    const waUrl = buildWhatsAppUrl({
      phone: alerts[0].assignee.phone,
      message: `Recordatorio: ${hydratedTask.text}`
    });
    expect(waUrl).toBe('https://wa.me/56911112222?text=Recordatorio%3A%20Actualizar%20certificado%20TLS');

    domSpies.assertNoConsoleErrors();
  });

  it('T4-05: Authenticated Resend backend + simulated Supabase Realtime INSERT updates UI live and delivers 200 email', async () => {
    const tomorrow = formatLocalDate(addLocalDays(new Date(), 1));
    const org = makeOrganization();
    const attendee = makeAttendee({ id: 'att-rt-1', name: 'Elena Vance', email: 'elena.v@redq.cl' });

    mockSupabaseState.configured = true;
    mockSupabaseState.session = {
      access_token: 'jwt-prod-123',
      user: { id: 'user-primary', email: 'jose.cataldo@redq.cl' }
    };
    mockSupabaseState.profiles = [
      {
        id: 'user-primary',
        full_name: 'José Cataldo',
        email: 'jose.cataldo@redq.cl',
        role: 'admin',
        organization_id: org.id
      }
    ];
    mockSupabaseState.organizations = [
      { id: org.id, name: org.name, code: org.code, tax_id: org.taxId, domain: org.domain }
    ];
    mockSupabaseState.attendees = [
      { id: attendee.id, name: attendee.name, email: attendee.email, phone: attendee.phone, organization_id: org.id, avatar_url: attendee.avatarUrl }
    ];
    mockSupabaseState.minutes = [];
    mockSupabaseState.actionItems = [];
    mockSupabaseState.directories = [{ id: 'dir-1', name: 'General', count: 0, organization_id: org.id }];

    const { default: App } = await import('@/src/App');
    render(<App />);

    await waitFor(() => {
      expect(mockSupabaseState.realtimeCallbacks.some((r) => r.filter?.table === 'action_items')).toBe(true);
    });

    // Simulate Realtime INSERT of a new urgent task due within 24h
    const newRealtimeRow = {
      id: 'act-rt-new',
      title: 'Aprobar parche de seguridad 12h',
      status: 'PENDING',
      due_date: tomorrow,
      priority: 'High',
      assignee: attendee.name,
      organization_id: org.id
    };
    mockSupabaseState.actionItems = [newRealtimeRow];

    await act(async () => {
      const actionSub = mockSupabaseState.realtimeCallbacks.find((r) => r.filter?.table === 'action_items');
      actionSub.cb({
        eventType: 'INSERT',
        table: 'action_items',
        new: newRealtimeRow
      });
    });

    expect((await screen.findAllByText(/Aprobar parche de seguridad 12h/i)).length).toBeGreaterThan(0);

    // Verify authenticated /api/notify request reaches Resend handler cleanly
    const notifyModules = import.meta.glob('../../api/notify.{ts,js,mjs}');
    const loadNotify = Object.values(notifyModules)[0];
    if (!loadNotify) {
      throw new Error('api/notify not yet implemented (expected in M2)');
    }
    const { createNotifyHandler } = await loadNotify();
    const resendFetch = vi.fn(async (url, init) => {
      if (String(url).includes('/auth/v1/user')) {
        return { ok: true, status: 200, json: async () => ({ id: 'user-primary' }) };
      }
      return { ok: true, status: 200, json: async () => ({ id: 're_prod_99' }) };
    });
    const handler = createNotifyHandler({
      fetch: resendFetch,
      env: {
        RESEND_API_KEY: 're_live_mock',
        NOTIFY_FROM_EMAIL: 'alertas@pactacloud.cl',
        SUPABASE_URL: 'https://demo.supabase.co',
        SUPABASE_ANON_KEY: 'anon-key'
      }
    });

    const req = createMockReq({
      method: 'POST',
      ip: '10.9.0.1',
      headers: { authorization: 'Bearer jwt-prod-123' },
      body: {
        to: ['elena.v@redq.cl'],
        subject: 'Urgente: Aprobar parche\r\nBcc: evil@x.com',
        text: '<script>alert(1)</script> Revisar en 12h'
      }
    });
    const res = createMockRes();
    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, provider: 'resend', messageId: 're_prod_99' });

    const resendCall = resendFetch.mock.calls.find(([u]) => String(u).includes('api.resend.com/emails'));
    expect(resendCall).toBeDefined();
    const sent = JSON.parse(resendCall[1].body);
    expect(sent.subject).not.toMatch(/[\r\n]/);
    expect(sent.html).toContain('&lt;script&gt;');

    domSpies.assertNoConsoleErrors();
  });
});

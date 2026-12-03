import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  makeAttendee,
  makeActionItem,
  makeMinute,
  makeScheduleItem,
  createMockReq,
  createMockRes
} from './fixtures/mockFactory.mjs';

const mockCreateTransport = vi.fn();
vi.mock('nodemailer', () => ({
  default: {
    createTransport: (...args) => mockCreateTransport(...args)
  },
  createTransport: (...args) => mockCreateTransport(...args)
}));

const ENV_KEYS = [
  'RESEND_API_KEY',
  'NOTIFY_FROM_EMAIL',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'ALLOWED_ORIGIN',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY'
];

describe('Tier 1 — Core Services & /api/notify (R1–R4)', () => {
  let savedEnv = {};

  beforeEach(() => {
    savedEnv = {};
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    vi.restoreAllMocks();
    mockCreateTransport.mockReset();
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
    vi.unstubAllGlobals();
  });

  // ============================================================================
  // R1: Real-Time Alert Classification Engine
  // ============================================================================

  it('T1-R1-01: classifies overdue pending task as critical alert', async () => {
    const { classifyAlerts } = await import('@/src/services/alertService');
    const now = new Date(2026, 11, 4, 10, 0, 0, 0); // Dec 4, 2026 10:00 local
    const overdueTask = makeActionItem({
      id: 'act-overdue-1',
      text: 'Enviar informe financiero vencido',
      completed: false,
      dueDate: '2026-12-03'
    });

    const alerts = classifyAlerts({
      actionItems: [overdueTask],
      minutes: [],
      schedule: [],
      now
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      category: 'overdue',
      severity: 'critical',
      targetType: 'task',
      targetId: 'act-overdue-1'
    });
    expect(alerts[0].title).toContain('Enviar informe financiero vencido');
  });

  it('T1-R1-02: classifies pending task due within 48h as warning alert', async () => {
    const { classifyAlerts } = await import('@/src/services/alertService');
    const now = new Date(2026, 11, 2, 12, 0, 0, 0); // Dec 2, 2026 12:00 local
    const dueSoonTask = makeActionItem({
      id: 'act-soon-1',
      text: 'Revisar borrador de auditoría',
      completed: false,
      dueDate: '2026-12-03' // ~36h until end of Dec 3
    });

    const alerts = classifyAlerts({
      actionItems: [dueSoonTask],
      minutes: [],
      schedule: [],
      now
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      category: 'due_soon_48h',
      severity: 'warning',
      targetType: 'task',
      targetId: 'act-soon-1'
    });
  });

  it('T1-R1-03: classifies upcoming MeetingMinute nextSessionDate and ScheduleItem', async () => {
    const { classifyAlerts } = await import('@/src/services/alertService');
    const now = new Date(2026, 11, 2, 9, 0, 0, 0);
    const minute = makeMinute({
      id: 'min-upcoming-1',
      title: 'Directorio Mensual',
      nextSessionDate: '2026-12-04',
      time: '10:00 AM'
    });
    const scheduleItem = makeScheduleItem({
      id: 'sch-upcoming-1',
      title: 'Comité Técnico Cloud',
      date: '2026-12-03',
      time: '02:30',
      ampm: 'PM'
    });

    const alerts = classifyAlerts({
      actionItems: [],
      minutes: [minute],
      schedule: [scheduleItem],
      now
    });

    const sessionAlerts = alerts.filter((a) => a.category === 'upcoming_session');
    expect(sessionAlerts).toHaveLength(2);
    expect(sessionAlerts.every((a) => a.severity === 'info')).toBe(true);
    expect(sessionAlerts.map((a) => a.targetType).sort()).toEqual(['minute', 'schedule']);
    expect(sessionAlerts.map((a) => a.targetId)).toContain('min-upcoming-1');
    expect(sessionAlerts.map((a) => a.targetId)).toContain('sch-upcoming-1');
  });

  // ============================================================================
  // R2: Email Notifications (/api/notify + client mailto: fallback)
  // ============================================================================

  it('T1-R2-01: /api/notify sends email via Resend provider when configured', async () => {
    const { createNotifyHandler } = await import('../../api/notify');
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 're_1' })
    });
    const env = {
      RESEND_API_KEY: 're_test_key_123',
      NOTIFY_FROM_EMAIL: 'notificaciones@pactacloud.cl'
    };
    Object.assign(process.env, env);

    const handler = createNotifyHandler({ fetch: mockFetch, env });
    const req = createMockReq({
      method: 'POST',
      ip: '10.1.0.1',
      body: {
        to: ['ana@redq.cl', 'miguel.t@redq.cl'],
        subject: 'Convocatoria Directorio',
        text: 'Estimado equipo, se adjuntan los acuerdos de la sesión.',
        organizationName: 'REDQ Consultores'
      }
    });
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      provider: 'resend',
      messageId: 're_1',
      recipientsCount: 2
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [fetchUrl, fetchInit] = mockFetch.mock.calls[0];
    expect(String(fetchUrl)).toContain('api.resend.com/emails');
    expect(fetchInit.headers.Authorization || fetchInit.headers.authorization).toBe('Bearer re_test_key_123');
  });

  it('T1-R2-02: /api/notify sends email via SMTP provider when SMTP env is configured', async () => {
    const { createNotifyHandler } = await import('../../api/notify');
    const sendMail = vi.fn().mockResolvedValue({ messageId: 'smtp-msg-42' });
    const fakeTransporter = { sendMail };
    mockCreateTransport.mockReturnValue(fakeTransporter);

    const env = {
      SMTP_HOST: 'smtp.example.cl',
      SMTP_PORT: '587',
      SMTP_USER: 'mailer@redq.cl',
      SMTP_PASS: 'super-secret',
      NOTIFY_FROM_EMAIL: 'mailer@redq.cl'
    };
    Object.assign(process.env, env);

    const handler = createNotifyHandler({
      env,
      transporter: fakeTransporter,
      createTransport: () => fakeTransporter
    });
    const req = createMockReq({
      method: 'POST',
      ip: '10.1.0.2',
      body: {
        to: ['elena.v@redq.cl'],
        subject: 'Recordatorio de Compromiso',
        text: 'Por favor revisar tarea pendiente antes del viernes.'
      }
    });
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      provider: 'smtp',
      recipientsCount: 1
    });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('T1-R2-03: /api/notify returns controlled 503 with mailto fallback when unconfigured', async () => {
    const { createNotifyHandler } = await import('../../api/notify');
    const handler = createNotifyHandler({ env: {} });
    const req = createMockReq({
      method: 'POST',
      ip: '10.1.0.3',
      body: {
        to: ['ana@redq.cl'],
        subject: 'Aviso de sesión',
        text: 'Detalle de la reunión.'
      }
    });
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({
      ok: false,
      configured: false,
      fallback: 'mailto'
    });
    expect(typeof res.body.error).toBe('string');
  });

  it('T1-R2-04: client sendEmailNotification triggers mailto: fallback on 503 with %20 spaces', async () => {
    const supabaseClient = await import('@/src/services/supabaseClient');
    vi.spyOn(supabaseClient, 'isSupabaseConfigured').mockReturnValue(false);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({
          ok: false,
          configured: false,
          fallback: 'mailto',
          error: 'Proveedor no configurado'
        })
      })
    );

    const { sendEmailNotification } = await import('@/src/services/notificationService');
    const result = await sendEmailNotification({
      to: ['ana@redq.cl'],
      subject: 'Seguimiento Acta Q4',
      text: 'Revisar compromisos pendientes hoy.',
      organizationName: 'REDQ'
    });

    expect(result.ok).toBe(true);
    expect(result.mode).toBe('mailto');
    expect(result.mailtoUrl).toBeDefined();
    expect(result.mailtoUrl.startsWith('mailto:ana@redq.cl?')).toBe(true);
    expect(result.mailtoUrl).toContain('subject=Seguimiento%20Acta%20Q4');
    expect(result.mailtoUrl).toContain('body=Revisar%20compromisos%20pendientes%20hoy.');
    expect(result.mailtoUrl).not.toMatch(/\+/);
  });

  // ============================================================================
  // R3: WhatsApp Quick Alert (wa.me URL Builder)
  // ============================================================================

  it('T1-R3-01: builds direct https://wa.me/<digits>?text=... URL for valid phone', async () => {
    const { buildWhatsAppUrl } = await import('@/src/services/notificationService');
    const url = buildWhatsAppUrl({
      phone: '+56 9 8765 4321',
      message: 'Recordatorio tarea'
    });

    expect(url).toBe('https://wa.me/56987654321?text=Recordatorio%20tarea');
  });

  it('T1-R3-02: falls back to https://wa.me/?text=... picker when phone is missing', async () => {
    const { buildWhatsAppUrl } = await import('@/src/services/notificationService');
    const url = buildWhatsAppUrl({
      phone: undefined,
      message: 'Hola equipo'
    });

    expect(url.startsWith('https://wa.me/?text=')).toBe(true);
    expect(new URL(url).searchParams.get('text')).toBe('Hola equipo');
  });

  it('T1-R3-03: encodes pre-written Spanish task and session messages cleanly', async () => {
    const { buildWhatsAppUrl } = await import('@/src/services/notificationService');
    const message = '📋 Recordatorio REDQ: Revisión anual mañana — Responsable: José Ñandú ✅';
    const url = buildWhatsAppUrl({
      phone: '+56 9 1122 3344',
      message
    });

    const parsed = new URL(url);
    expect(parsed.origin).toBe('https://wa.me');
    expect(parsed.pathname).toBe('/56911223344');
    expect(parsed.searchParams.get('text')).toBe(message);
  });

  // ============================================================================
  // R4: Google Calendar & RFC 5545 .ics Generation
  // ============================================================================

  it('T1-R4-01: generates valid Google Calendar URL for MeetingMinute session', async () => {
    const { generateGoogleCalendarUrl } = await import('@/src/services/calendarService');
    const minute = makeMinute({
      title: 'Comité de Ciberseguridad',
      nextSessionDate: '2026-12-10',
      time: '02:30 PM',
      location: 'Sala Ejecutiva 2',
      attendees: [
        makeAttendee({ email: 'jose.cataldo@redq.cl' }),
        makeAttendee({ id: 'att-2', name: 'Miguel Torres', email: 'miguel.t@redq.cl' })
      ]
    });

    const urlStr = generateGoogleCalendarUrl(minute, 'REDQ');
    const parsed = new URL(urlStr);

    expect(parsed.origin + parsed.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(parsed.searchParams.get('action')).toBe('TEMPLATE');
    expect(parsed.searchParams.get('text')).toContain('Comité de Ciberseguridad');
    expect(parsed.searchParams.get('dates')).toBe('20261210T143000/20261210T153000');
    expect(parsed.searchParams.get('details')).toContain('REDQ');
    expect(parsed.searchParams.get('location')).toBe('Sala Ejecutiva 2');
    expect(parsed.searchParams.get('add')).toContain('jose.cataldo@redq.cl');
    expect(parsed.searchParams.get('add')).toContain('miguel.t@redq.cl');
  });

  it('T1-R4-02: generates valid Google Calendar URL for ActionItem task', async () => {
    const { generateTaskGoogleCalendarUrl } = await import('@/src/services/calendarService');
    const task = makeActionItem({
      text: 'Entregar presupuesto 2027',
      dueDate: '2026-12-12',
      sourceMinuteTitle: 'Directorio Q4',
      assignedTo: makeAttendee({ name: 'David Chen', email: 'david.c@redq.cl' })
    });

    const urlStr = generateTaskGoogleCalendarUrl(task, 'REDQ');
    const parsed = new URL(urlStr);

    expect(parsed.origin + parsed.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(parsed.searchParams.get('action')).toBe('TEMPLATE');
    expect(parsed.searchParams.get('text')).toContain('Entregar presupuesto 2027');
    expect(parsed.searchParams.get('dates')).toMatch(/^20261212T\d{6}\/20261212T\d{6}$/);
    expect(parsed.searchParams.get('details')).toContain('Directorio Q4');
  });

  it('T1-R4-03: generates RFC 5545 .ics content for MeetingMinute and ScheduleItem', async () => {
    const { generateIcsContent, generateScheduleIcsContent } = await import('@/src/services/calendarService');
    const minute = makeMinute({
      title: 'Sesión Estratégica',
      nextSessionDate: '2026-12-11',
      time: '10:00 AM',
      location: 'Sala Principal'
    });
    const scheduleItem = makeScheduleItem({
      title: 'Revisión Trimestral',
      date: '2026-12-12',
      time: '03:00',
      ampm: 'PM',
      platform: 'Google Meet'
    });

    const minuteIcs = generateIcsContent(minute, 'REDQ');
    const scheduleIcs = generateScheduleIcsContent(scheduleItem, 'REDQ');

    for (const ics of [minuteIcs, scheduleIcs]) {
      expect(ics).toContain('\r\n');
      expect(ics).toContain('BEGIN:VCALENDAR');
      expect(ics).toContain('VERSION:2.0');
      expect(ics).toContain('BEGIN:VEVENT');
      expect(ics).toContain('DTSTART:');
      expect(ics).toContain('DTEND:');
      expect(ics).toContain('SUMMARY:');
      expect(ics).toContain('END:VEVENT');
      expect(ics).toContain('END:VCALENDAR');
    }
    expect(minuteIcs).toContain('DTSTART:20261211T100000');
    expect(scheduleIcs).toContain('DTSTART:20261212T150000');
  });

  it('T1-R4-04: generates RFC 5545 .ics content for ActionItem task including DUE', async () => {
    const { generateTaskIcsContent } = await import('@/src/services/calendarService');
    const task = makeActionItem({
      id: 'act-ics-1',
      text: 'Aprobar reglamento interno',
      dueDate: '2026-12-15',
      assignedTo: makeAttendee({ email: 'raquel.s@redq.cl' })
    });

    const ics = generateTaskIcsContent(task, 'REDQ');

    expect(ics).toContain('\r\n');
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('DTSTART:');
    expect(ics).toContain('DTEND:');
    expect(ics).toMatch(/DUE[:;].*20261215/);
    expect(ics).toContain('SUMMARY:');
    expect(ics).toContain('Aprobar reglamento interno');
    expect(ics).toContain('END:VEVENT');
    expect(ics).toContain('END:VCALENDAR');
  });
});

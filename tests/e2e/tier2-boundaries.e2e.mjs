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

describe('Tier 2 — Boundary, Negative & Security Cases (R1–R4)', () => {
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
  // R1 Boundaries: Exact 48h, 0ms/-1ms, Invalid/Completed, Local Timezone
  // ============================================================================

  it('T2-R1-01: distinguishes exact 48h remaining vs 48h + 1ms remaining', async () => {
    const { classifyAlerts } = await import('@/src/services/alertService');
    const task = makeActionItem({
      id: 'act-b-48h',
      text: 'Tarea límite 48h',
      completed: false,
      dueDate: '2026-12-03'
    });

    // End of local day Dec 3 = 2026-12-03 23:59:59.999
    // Exact 48h before = 2026-12-01 23:59:59.999
    const exact48h = new Date(2026, 11, 1, 23, 59, 59, 999);
    const justOutside48h = new Date(exact48h.getTime() - 1); // 48h + 1ms remaining

    const at48h = classifyAlerts({ actionItems: [task], minutes: [], schedule: [], now: exact48h });
    const at48hPlus1ms = classifyAlerts({ actionItems: [task], minutes: [], schedule: [], now: justOutside48h });

    expect(at48h).toHaveLength(1);
    expect(at48h[0].category).toBe('due_soon_48h');
    expect(at48hPlus1ms).toHaveLength(0);
  });

  it('T2-R1-02: distinguishes 0ms (23:59:59.999 local) vs -1ms (00:00:00.000 next day overdue)', async () => {
    const { classifyAlerts } = await import('@/src/services/alertService');
    const task = makeActionItem({
      id: 'act-b-zero',
      text: 'Tarea límite medianoche',
      completed: false,
      dueDate: '2026-12-02'
    });

    const endOfDueDay = new Date(2026, 11, 2, 23, 59, 59, 999);
    const oneMsPast = new Date(2026, 11, 3, 0, 0, 0, 0);

    const beforeMidnight = classifyAlerts({ actionItems: [task], minutes: [], schedule: [], now: endOfDueDay });
    const afterMidnight = classifyAlerts({ actionItems: [task], minutes: [], schedule: [], now: oneMsPast });

    expect(beforeMidnight).toHaveLength(1);
    expect(beforeMidnight[0].category).toBe('due_soon_48h');
    expect(afterMidnight).toHaveLength(1);
    expect(afterMidnight[0]).toMatchObject({
      category: 'overdue',
      severity: 'critical'
    });
  });

  it('T2-R1-03: ignores completed tasks and malformed or missing dates without throwing', async () => {
    const { classifyAlerts } = await import('@/src/services/alertService');
    const now = new Date(2026, 11, 10, 12, 0, 0, 0);

    const alerts = classifyAlerts({
      actionItems: [
        makeActionItem({ id: 'done', completed: true, dueDate: '2026-11-01' }),
        makeActionItem({ id: 'empty', completed: false, dueDate: '' }),
        makeActionItem({ id: 'undef', completed: false, dueDate: undefined }),
        makeActionItem({ id: 'bad1', completed: false, dueDate: 'not-a-date' }),
        makeActionItem({ id: 'bad2', completed: false, dueDate: '2026-13-45' })
      ],
      minutes: [
        makeMinute({ id: 'm-bad', nextSessionDate: 'invalid' }),
        makeMinute({ id: 'm-past', nextSessionDate: '2026-11-01' })
      ],
      schedule: [
        makeScheduleItem({ id: 's-bad', date: '2026-99-99' })
      ],
      now
    });

    expect(alerts).toEqual([]);
  });

  // ============================================================================
  // R2 Boundaries: Security Guards, Validation, XSS/Header Injection, mailto Cap
  // ============================================================================

  it('T2-R2-01: enforces 405 Method Not Allowed, 403 Origin, 401 JWT Auth, and 429 Rate Limit', async () => {
    const { createNotifyHandler } = await import('../../api/notify');

    // 405 non-POST
    {
      const handler = createNotifyHandler({ env: {} });
      const res = createMockRes();
      await handler(createMockReq({ method: 'GET', ip: '10.2.0.1' }), res);
      expect(res.statusCode).toBe(405);
      expect(res.body?.error).toBeTruthy();
    }

    // 403 disallowed Origin
    {
      const env = { ALLOWED_ORIGIN: 'https://pactacloud.vercel.app' };
      Object.assign(process.env, env);
      const handler = createNotifyHandler({ env });
      const res = createMockRes();
      await handler(
        createMockReq({
          method: 'POST',
          ip: '10.2.0.2',
          headers: { origin: 'https://evil.example' },
          body: { to: ['a@b.cl'], subject: 'Test', text: 'Body' }
        }),
        res
      );
      expect(res.statusCode).toBe(403);
      expect(res.body?.error).toBeTruthy();
      delete process.env.ALLOWED_ORIGIN;
    }

    // 401 missing/invalid Bearer JWT when Supabase configured
    {
      const env = {
        SUPABASE_URL: 'https://demo.supabase.co',
        SUPABASE_ANON_KEY: 'anon-key-123',
        RESEND_API_KEY: 're_key'
      };
      Object.assign(process.env, env);
      const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
      const handler = createNotifyHandler({ env, fetch: mockFetch });
      const res = createMockRes();
      await handler(
        createMockReq({
          method: 'POST',
          ip: '10.2.0.3',
          body: { to: ['a@b.cl'], subject: 'Test', text: 'Body' }
        }),
        res
      );
      expect(res.statusCode).toBe(401);
      expect(res.body?.error).toBeTruthy();
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_ANON_KEY;
      delete process.env.RESEND_API_KEY;
    }

    // 429 after 20 requests within 60s from same IP
    {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ id: 're_rl' })
      });
      const env = { RESEND_API_KEY: 're_rl_key', NOTIFY_FROM_EMAIL: 'noreply@redq.cl' };
      Object.assign(process.env, env);
      const handler = createNotifyHandler({ env, fetch: mockFetch });
      let lastRes;
      for (let i = 0; i < 21; i += 1) {
        lastRes = createMockRes();
        await handler(
          createMockReq({
            method: 'POST',
            ip: '203.0.113.99',
            body: { to: ['a@b.cl'], subject: 'Ping', text: 'Mensaje' }
          }),
          lastRes
        );
      }
      expect(lastRes.statusCode).toBe(429);
      expect(lastRes.body?.error).toBeTruthy();
    }
  });

  it('T2-R2-02: rejects 0 recipients, >50 recipients, malformed emails, and >20000-char body with 400', async () => {
    const { createNotifyHandler } = await import('../../api/notify');
    const mockFetch = vi.fn();
    const env = { RESEND_API_KEY: 're_valid_key', NOTIFY_FROM_EMAIL: 'noreply@redq.cl' };
    Object.assign(process.env, env);
    const handler = createNotifyHandler({ env, fetch: mockFetch });

    const invalidPayloads = [
      { to: [], subject: 'Hola', text: 'Cuerpo' },
      { to: Array.from({ length: 51 }, (_, i) => `u${i}@redq.cl`), subject: 'Hola', text: 'Cuerpo' },
      { to: ['bad@'], subject: 'Hola', text: 'Cuerpo' },
      { to: ['ok@redq.cl'], subject: '   ', text: 'Cuerpo' },
      { to: ['ok@redq.cl'], subject: 'Hola', text: 'a'.repeat(20001) }
    ];

    for (let idx = 0; idx < invalidPayloads.length; idx += 1) {
      const res = createMockRes();
      await handler(createMockReq({ method: 'POST', ip: `10.3.0.${idx + 1}`, body: invalidPayloads[idx] }), res);
      expect(res.statusCode).toBe(400);
      expect(res.body?.error).toBeTruthy();
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('T2-R2-03: strips CR/LF in subject, rejects injected replyTo with 400, and escapes HTML XSS in email body', async () => {
    const { createNotifyHandler } = await import('../../api/notify');
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 're_safe' })
    });
    const env = { RESEND_API_KEY: 're_safe_key', NOTIFY_FROM_EMAIL: 'noreply@redq.cl' };
    Object.assign(process.env, env);

    const handler = createNotifyHandler({ env, fetch: mockFetch });

    // (a) Valid replyTo + CR/LF-injected subject + XSS text -> 200 with sanitized subject & escaped HTML
    const res = createMockRes();
    await handler(
      createMockReq({
        method: 'POST',
        ip: '10.4.0.1',
        body: {
          to: ['elena.v@redq.cl'],
          subject: 'Acta Oficial\r\nBcc: attacker@evil.com',
          replyTo: 'jose@redq.cl',
          text: '<script>alert("xss")</script> & acuerdos'
        }
      }),
      res
    );

    expect(res.statusCode).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const sentPayload = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(JSON.stringify({ ...sentPayload, html: undefined })).not.toMatch(/\\r|\\n/);
    expect(sentPayload.subject).toContain('Acta Oficial');
    expect(sentPayload.subject).not.toMatch(/[\r\n]/);
    expect(sentPayload.reply_to ?? sentPayload.replyTo).toBe('jose@redq.cl');
    expect(sentPayload.html).toContain('&lt;script&gt;');
    expect(sentPayload.html).not.toContain('<script>');

    // (b) CR/LF-injected replyTo -> rejected with 400 before invoking Resend
    const resInjectedReply = createMockRes();
    await handler(
      createMockReq({
        method: 'POST',
        ip: '10.4.0.2',
        body: {
          to: ['elena.v@redq.cl'],
          subject: 'Acta Oficial',
          replyTo: 'jose@redq.cl\r\nCc: spy@evil.com',
          text: 'Cuerpo válido'
        }
      }),
      resInjectedReply
    );

    expect(resInjectedReply.statusCode).toBe(400);
    expect(resInjectedReply.body?.error).toBeTruthy();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('T2-R2-04: buildMailtoUrl caps total URL length <= 2000 and encodes spaces as %20 (never +)', async () => {
    const { buildMailtoUrl } = await import('@/src/services/notificationService');
    const longBody = Array.from({ length: 120 }, (_, i) => `Compromiso crítico número ${i + 1} con revisión.`).join('\n');
    const url = buildMailtoUrl({
      to: ['jose.cataldo@redq.cl', 'elena.v@redq.cl'],
      subject: 'Revisión Q4 & Presupuesto Oficial',
      body: longBody
    });

    expect(url.startsWith('mailto:jose.cataldo@redq.cl,elena.v@redq.cl?')).toBe(true);
    expect(url.length).toBeLessThanOrEqual(2000);
    expect(url).toContain('%20');
    expect(url).not.toMatch(/\+/);
  });

  it('T2-R2-05: client sendEmailNotification does NOT mask 401/400/429 behind mailto: fallback', async () => {
    const supabaseClient = await import('@/src/services/supabaseClient');
    vi.spyOn(supabaseClient, 'isSupabaseConfigured').mockReturnValue(false);

    const { sendEmailNotification } = await import('@/src/services/notificationService');

    for (const status of [400, 401, 429]) {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status,
          json: async () => ({ ok: false, error: `Error HTTP ${status}` })
        })
      );

      const res = await sendEmailNotification({
        to: ['ana@redq.cl'],
        subject: 'Prueba',
        text: 'Mensaje de prueba'
      });

      expect(res.ok).toBe(false);
      expect(res.mailtoUrl).toBeUndefined();
      expect(res.mode).not.toBe('mailto');
    }
  });

  // ============================================================================
  // R3 Boundaries: Phone Sanitization, Digit Bounds, Empty/Null, Special Chars, Hydration
  // ============================================================================

  it('T2-R3-01: normalizeWhatsAppPhone strips +, spaces, dashes, parens, dots, and leading 00', async () => {
    const { normalizeWhatsAppPhone } = await import('@/src/services/notificationService');
    expect(normalizeWhatsAppPhone('+56 (9) 8765-4321')).toBe('56987654321');
    expect(normalizeWhatsAppPhone('0034 612.345.678')).toBe('34612345678');
  });

  it('T2-R3-02: enforces phone digit bounds (7 invalid, 8 valid, 15 valid, 16 invalid)', async () => {
    const { normalizeWhatsAppPhone, buildWhatsAppUrl } = await import('@/src/services/notificationService');

    expect(normalizeWhatsAppPhone('1234567')).toBe('');
    expect(normalizeWhatsAppPhone('12345678')).toBe('12345678');
    expect(normalizeWhatsAppPhone('123456789012345')).toBe('123456789012345');
    expect(normalizeWhatsAppPhone('1234567890123456')).toBe('');

    expect(buildWhatsAppUrl({ phone: '1234567', message: 'Hola' }).startsWith('https://wa.me/?text=')).toBe(true);
    expect(buildWhatsAppUrl({ phone: '12345678', message: 'Hola' })).toBe('https://wa.me/12345678?text=Hola');
    expect(buildWhatsAppUrl({ phone: '123456789012345', message: 'Hola' })).toBe('https://wa.me/123456789012345?text=Hola');
    expect(buildWhatsAppUrl({ phone: '1234567890123456', message: 'Hola' }).startsWith('https://wa.me/?text=')).toBe(true);
  });

  it('T2-R3-03: handles undefined, empty, and non-numeric phone strings safely', async () => {
    const { buildWhatsAppUrl } = await import('@/src/services/notificationService');
    for (const raw of [undefined, null, '', 'N/A', '---', 'sin-telefono']) {
      const url = buildWhatsAppUrl({ phone: raw, message: 'Aviso' });
      expect(url.startsWith('https://wa.me/?text=')).toBe(true);
      expect(url).not.toContain('undefined');
      expect(url).not.toContain('NaN');
    }
  });

  it('T2-R3-04: preserves #, &, ?, +, and newlines in WhatsApp query string', async () => {
    const { buildWhatsAppUrl } = await import('@/src/services/notificationService');
    const msg = '#urgente & aprobar? 100% + línea\n2';
    const url = buildWhatsAppUrl({ phone: '+56912345678', message: msg });
    const parsed = new URL(url);

    expect(parsed.pathname).toBe('/56912345678');
    expect(parsed.searchParams.get('text')).toBe(msg);
  });

  it('T2-R3-05: resolveAttendee enriches Supabase-hydrated assignee email & phone from allAttendees', async () => {
    const { resolveAttendee } = await import('@/src/services/storageService');
    const { buildWhatsAppUrl } = await import('@/src/services/notificationService');

    const hydratedStub = {
      id: 'att-row-99',
      name: 'Miguel Torres',
      email: '',
      avatarUrl: ''
    };
    const directory = [
      makeAttendee({
        id: 'att-2',
        name: 'Miguel Torres',
        email: 'miguel.t@redq.cl',
        phone: '+56 9 1111 2222'
      })
    ];

    const resolved = resolveAttendee(hydratedStub, directory);
    expect(resolved).toBeDefined();
    expect(resolved.email).toBe('miguel.t@redq.cl');
    expect(resolved.phone).toBe('+56 9 1111 2222');

    const waUrl = buildWhatsAppUrl({ phone: resolved.phone, message: 'Recordatorio tarea' });
    expect(waUrl).toBe('https://wa.me/56911112222?text=Recordatorio%20tarea');
  });

  // ============================================================================
  // R4 Boundaries: 12h AM/PM, Midnight Rollover, RFC 5545 Escaping, Invalid Data, ScheduleItem
  // ============================================================================

  it('T2-R4-01: formatToCalendarDateTime parses 12:00 AM, 12:00 PM, and 01:30 PM accurately', async () => {
    const { formatToCalendarDateTime } = await import('@/src/services/calendarService');

    expect(formatToCalendarDateTime('2026-12-02', '12:00 AM', 0)).toBe('20261202T000000');
    expect(formatToCalendarDateTime('2026-12-02', '12:00 PM', 0)).toBe('20261202T120000');
    expect(formatToCalendarDateTime('2026-12-02', '01:30 PM', 0)).toBe('20261202T133000');
  });

  it('T2-R4-02: formatToCalendarDateTime handles year-end midnight rollover cleanly', async () => {
    const { formatToCalendarDateTime } = await import('@/src/services/calendarService');
    expect(formatToCalendarDateTime('2026-12-31', '23:30', 1)).toBe('20270101T003000');
  });

  it('T2-R4-03: generateIcsContent escapes backslash, semicolon, comma, and newline per RFC 5545', async () => {
    const { generateIcsContent } = await import('@/src/services/calendarService');
    const minute = makeMinute({
      title: 'Acta; Fase 1, C:\\Docs',
      directory: 'Carpeta; A, B\\C',
      pointsTreated: 'Línea 1\nLínea 2',
      objectives: 'Objetivo 1\nObjetivo 2',
      nextSessionDate: '2026-12-10',
      time: '10:00 AM'
    });

    const ics = generateIcsContent(minute, 'REDQ');

    expect(ics).toContain('\r\n');
    expect(ics).toContain('\\;');
    expect(ics).toContain('\\,');
    expect(ics).toContain('\\\\');
    // Unfolded lines check: every non-empty line ends cleanly with \r\n (no bare \n breaking records)
    const bareNewlines = ics.replace(/\r\n/g, '').includes('\n');
    expect(bareNewlines).toBe(false);
    expect(ics).toContain('END:VCALENDAR');
  });

  it('T2-R4-04: handles missing dueDate and strips CR/LF or invalid emails in .ics and Google URL', async () => {
    const { generateIcsContent, generateTaskIcsContent, generateGoogleCalendarUrl } = await import(
      '@/src/services/calendarService'
    );

    const dirtyMinute = makeMinute({
      date: '',
      nextSessionDate: '',
      attendees: [
        makeAttendee({ id: 'bad-1', email: 'invalido' }),
        makeAttendee({ id: 'bad-2', email: 'a@b.cl\r\nX-Inject: 1' })
      ]
    });
    const dirtyTask = makeActionItem({ dueDate: '' });

    const minuteUrl = generateGoogleCalendarUrl(dirtyMinute, 'REDQ');
    const minuteIcs = generateIcsContent(dirtyMinute, 'REDQ');
    const taskIcs = generateTaskIcsContent(dirtyTask, 'REDQ');

    for (const out of [minuteUrl, minuteIcs, taskIcs]) {
      expect(out).not.toContain('NaN');
      expect(out).not.toContain('undefined');
    }
    expect(minuteIcs).not.toContain('invalido');
    expect(minuteIcs).not.toContain('X-Inject');
  });

  it('T2-R4-05: ScheduleItem with PM time and platform encodes 13:30-14:30 and LOCATION', async () => {
    const { generateScheduleGoogleCalendarUrl, generateScheduleIcsContent } = await import(
      '@/src/services/calendarService'
    );
    const item = makeScheduleItem({
      time: '01:30',
      ampm: 'PM',
      title: 'Sincronización de Arquitectura y Seguridad Cloud',
      platform: 'Sala de Conferencias 1',
      date: '2026-12-06'
    });

    const url = generateScheduleGoogleCalendarUrl(item, 'REDQ');
    const parsed = new URL(url);
    const ics = generateScheduleIcsContent(item, 'REDQ');

    expect(parsed.searchParams.get('dates')).toBe('20261206T133000/20261206T143000');
    expect(parsed.searchParams.get('location')).toBe('Sala de Conferencias 1');
    expect(ics).toContain('DTSTART:20261206T133000');
    expect(ics).toContain('DTEND:20261206T143000');
    expect(ics).toContain('LOCATION:Sala de Conferencias 1');
  });
});

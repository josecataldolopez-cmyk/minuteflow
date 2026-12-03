import nodemailer from 'nodemailer';

const MAX_RECIPIENTS = 50;
const MAX_TEXT_CHARS = 20000;
const MAX_SUBJECT_CHARS = 300;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 20;

const EMAIL_REGEX = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export interface NotifyHandlerDeps {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  transporter?: {
    sendMail: (options: Record<string, unknown>) => Promise<{ messageId?: string }>;
  };
  createTransport?: (options: Record<string, unknown>) => {
    sendMail: (options: Record<string, unknown>) => Promise<{ messageId?: string }>;
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripCrLf(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function isAllowedOrigin(req: any, env: Record<string, string | undefined>): boolean {
  const allowed = env.ALLOWED_ORIGIN?.trim().replace(/\/+$/, '');
  if (!allowed) return true;
  const origin = req.headers?.origin || req.headers?.referer || '';
  try {
    return new URL(origin).origin === allowed;
  } catch {
    return false;
  }
}

async function verifySupabaseJwt(
  authHeader: string | undefined,
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch
): Promise<{ valid: boolean; userId?: string }> {
  const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
  const supabaseKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return { valid: true };
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { valid: false };
  }

  const token = authHeader.slice(7).trim();
  if (!token) return { valid: false };

  try {
    const res = await fetchImpl(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseKey,
      },
    });
    if (!res.ok) return { valid: false };
    const user = await res.json();
    return { valid: Boolean(user?.id), userId: user?.id };
  } catch {
    return { valid: false };
  }
}

function buildSafeHtml(text: string, organizationName?: string): string {
  const safeOrg = organizationName ? escapeHtml(stripCrLf(organizationName)) : 'PactaCloud Suite';
  const safeBody = escapeHtml(text).replace(/\r?\n/g, '<br />');
  return [
    '<div style="font-family:Inter,Arial,sans-serif;max-width:640px;margin:0 auto;color:#0f172a;line-height:1.55;">',
    `<div style="padding:14px 18px;background:#4f46e5;color:#ffffff;border-radius:10px 10px 0 0;font-weight:700;">${safeOrg}</div>`,
    `<div style="padding:18px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 10px 10px;background:#ffffff;">${safeBody}</div>`,
    '</div>',
  ].join('');
}

export function createNotifyHandler(deps: NotifyHandlerDeps = {}) {
  const hits = new Map<string, number[]>();

  function isRateLimited(key: string): boolean {
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
    if (recent.length >= RATE_MAX_REQUESTS) {
      hits.set(key, recent);
      return true;
    }
    recent.push(now);
    hits.set(key, recent);
    return false;
  }

  return async function handler(req: any, res: any) {
    const env = deps.env ?? process.env;
    const fetchImpl = deps.fetch ?? globalThis.fetch;

    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    }

    if (!isAllowedOrigin(req, env)) {
      return res.status(403).json({ ok: false, error: 'Origen no permitido' });
    }

    const authResult = await verifySupabaseJwt(req.headers?.authorization, env, fetchImpl);
    if (!authResult.valid) {
      return res.status(401).json({
        ok: false,
        error: 'Sesión no válida o expirada. Inicia sesión para enviar notificaciones.',
      });
    }

    const ip =
      (req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() ||
      req.socket?.remoteAddress ||
      'unknown';
    const rateKey = authResult.userId ? `user:${authResult.userId}` : `ip:${ip}`;
    if (isRateLimited(rateKey)) {
      return res.status(429).json({
        ok: false,
        error: 'Demasiadas solicitudes de notificación. Reintenta en un minuto.',
      });
    }

    const body = req.body || {};
    const { to, subject, text, replyTo, organizationName } = body;

    if (!Array.isArray(to) || to.length === 0) {
      return res.status(400).json({ ok: false, error: 'Debes indicar al menos un destinatario válido.' });
    }
    if (to.length > MAX_RECIPIENTS) {
      return res.status(400).json({
        ok: false,
        error: `No se pueden enviar más de ${MAX_RECIPIENTS} destinatarios por solicitud.`,
      });
    }

    const normalizedRecipients: string[] = [];
    for (const entry of to) {
      if (typeof entry !== 'string' || /[\r\n]/.test(entry)) {
        return res.status(400).json({ ok: false, error: 'Formato de correo de destinatario inválido.' });
      }
      const trimmed = entry.trim();
      if (!EMAIL_REGEX.test(trimmed)) {
        return res.status(400).json({ ok: false, error: `Correo electrónico inválido: ${trimmed}` });
      }
      normalizedRecipients.push(trimmed);
    }

    if (typeof subject !== 'string' || !stripCrLf(subject)) {
      return res.status(400).json({ ok: false, error: 'El asunto del correo es obligatorio.' });
    }
    const cleanSubject = stripCrLf(subject).slice(0, MAX_SUBJECT_CHARS);

    if (typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ ok: false, error: 'El contenido del mensaje es obligatorio.' });
    }
    if (text.length > MAX_TEXT_CHARS) {
      return res.status(400).json({
        ok: false,
        error: `El contenido excede el máximo de ${MAX_TEXT_CHARS} caracteres.`,
      });
    }

    let cleanReplyTo: string | undefined;
    if (replyTo !== undefined && replyTo !== null && replyTo !== '') {
      if (typeof replyTo !== 'string' || /[\r\n]/.test(replyTo) || !EMAIL_REGEX.test(replyTo.trim())) {
        return res.status(400).json({ ok: false, error: 'El correo replyTo es inválido.' });
      }
      cleanReplyTo = replyTo.trim();
    }

    const safeHtml = buildSafeHtml(text, typeof organizationName === 'string' ? organizationName : undefined);
    const fromAddress = env.NOTIFY_FROM_EMAIL?.trim() || env.SMTP_USER?.trim() || 'notificaciones@pactacloud.app';

    const resendKey = env.RESEND_API_KEY?.trim();
    if (resendKey) {
      try {
        const resendPayload: Record<string, unknown> = {
          from: fromAddress,
          to: normalizedRecipients,
          subject: cleanSubject,
          text,
          html: safeHtml,
        };
        if (cleanReplyTo) {
          resendPayload.reply_to = cleanReplyTo;
        }

        const resendRes = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(resendPayload),
        });

        const resendData = await resendRes.json().catch(() => ({}));
        if (!resendRes.ok) {
          return res.status(502).json({
            ok: false,
            provider: 'resend',
            error: resendData?.message || resendData?.error || 'Error al enviar correo con Resend.',
          });
        }

        return res.status(200).json({
          ok: true,
          provider: 'resend',
          messageId: resendData?.id || 'resend-sent',
          recipientsCount: normalizedRecipients.length,
        });
      } catch (err) {
        return res.status(502).json({
          ok: false,
          provider: 'resend',
          error: err instanceof Error ? err.message : 'Error de red con Resend.',
        });
      }
    }

    const smtpHost = env.SMTP_HOST?.trim();
    if (smtpHost) {
      try {
        const smtpPort = Number(env.SMTP_PORT || 587);
        const createTransportFn = deps.createTransport ?? nodemailer.createTransport.bind(nodemailer);
        const transporter =
          deps.transporter ??
          createTransportFn({
            host: smtpHost,
            port: Number.isFinite(smtpPort) ? smtpPort : 587,
            secure: smtpPort === 465,
            auth:
              env.SMTP_USER && env.SMTP_PASS
                ? { user: env.SMTP_USER.trim(), pass: env.SMTP_PASS }
                : undefined,
          });

        const info = await transporter.sendMail({
          from: fromAddress,
          to: normalizedRecipients.join(', '),
          subject: cleanSubject,
          text,
          html: safeHtml,
          ...(cleanReplyTo ? { replyTo: cleanReplyTo } : {}),
        });

        return res.status(200).json({
          ok: true,
          provider: 'smtp',
          messageId: info?.messageId || 'smtp-sent',
          recipientsCount: normalizedRecipients.length,
        });
      } catch (err) {
        return res.status(502).json({
          ok: false,
          provider: 'smtp',
          error: err instanceof Error ? err.message : 'Error al enviar correo por SMTP.',
        });
      }
    }

    return res.status(503).json({
      ok: false,
      configured: false,
      fallback: 'mailto',
      error: 'No hay credenciales de correo (Resend o SMTP) configuradas en el servidor.',
    });
  };
}

export default createNotifyHandler();

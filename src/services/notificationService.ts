import { getSupabase, isSupabaseConfigured } from './supabaseClient';

export interface SendEmailNotificationParams {
  to: string[];
  subject: string;
  text: string;
  replyTo?: string;
  organizationName?: string;
}

export interface SendEmailNotificationResult {
  ok: boolean;
  mode: 'resend' | 'smtp' | 'mailto' | 'error';
  provider?: string;
  messageId?: string;
  recipientsCount?: number;
  mailtoUrl?: string;
  error?: string;
}

const MAX_MAILTO_URL_LENGTH = 2000;

/**
 * Normaliza un número telefónico para enlaces wa.me (solo dígitos E.164 sin '+').
 * Retorna '' si tiene menos de 8 o más de 15 dígitos.
 */
export function normalizeWhatsAppPhone(phone?: string | null): string {
  if (!phone || typeof phone !== 'string') return '';
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.length < 8 || digits.length > 15) {
    return '';
  }
  return digits;
}

/**
 * Construye una URL oficial https://wa.me/ con el mensaje pre-redactado codificado.
 */
export function buildWhatsAppUrl(params: { phone?: string | null; message: string }): string {
  const digits = normalizeWhatsAppPhone(params.phone);
  const encodedText = encodeURIComponent(params.message || '');
  if (digits) {
    return `https://wa.me/${digits}?text=${encodedText}`;
  }
  return `https://wa.me/?text=${encodedText}`;
}

/**
 * Construye una URL mailto: con espacios codificados como %20 (nunca '+')
 * y longitud total acotada a 2000 caracteres para compatibilidad con clientes de correo.
 */
export function buildMailtoUrl(params: { to: string[]; subject: string; body: string }): string {
  const cleanRecipients = (params.to || [])
    .map((email) => email.trim())
    .filter((email) => email.includes('@'));
  const recipientsPart = cleanRecipients.join(',');
  const encodedSubject = encodeURIComponent(params.subject || '');
  const prefix = `mailto:${recipientsPart}?subject=${encodedSubject}&body=`;

  if (prefix.length >= MAX_MAILTO_URL_LENGTH) {
    return prefix.slice(0, MAX_MAILTO_URL_LENGTH);
  }

  const maxBodyEncodedLen = MAX_MAILTO_URL_LENGTH - prefix.length;
  let bodyText = params.body || '';
  let encodedBody = encodeURIComponent(bodyText);

  if (encodedBody.length > maxBodyEncodedLen) {
    // Recorte binario sobre texto original para no cortar secuencias %XX a la mitad
    let low = 0;
    let high = bodyText.length;
    const suffix = encodeURIComponent('...');
    const targetLen = Math.max(0, maxBodyEncodedLen - suffix.length);

    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (encodeURIComponent(bodyText.slice(0, mid)).length <= targetLen) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    bodyText = bodyText.slice(0, low);
    encodedBody = encodeURIComponent(bodyText) + (targetLen > 0 ? suffix : '');
  }

  return `${prefix}${encodedBody}`.slice(0, MAX_MAILTO_URL_LENGTH);
}

/**
 * Envía una notificación por correo a través de /api/notify.
 * Si el servidor responde 503 (sin credenciales) o no hay conexión, genera respaldo mailto:.
 */
export async function sendEmailNotification(
  params: SendEmailNotificationParams
): Promise<SendEmailNotificationResult> {
  const recipients = (params.to || []).map((e) => e.trim()).filter(Boolean);
  if (recipients.length === 0) {
    return { ok: false, mode: 'error', error: 'No hay destinatarios de correo válidos.' };
  }

  let accessToken: string | undefined;
  try {
    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      const sessionRes = await supabase?.auth.getSession();
      accessToken = sessionRes?.data?.session?.access_token;
    }
  } catch {
    accessToken = undefined;
  }

  try {
    const res = await fetch('/api/notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({
        to: recipients,
        subject: params.subject,
        text: params.text,
        replyTo: params.replyTo,
        organizationName: params.organizationName,
      }),
    });

    const data = await res.json().catch(() => ({}));

    if (res.ok && data?.ok) {
      return {
        ok: true,
        mode: data.provider === 'smtp' ? 'smtp' : 'resend',
        provider: data.provider,
        messageId: data.messageId,
        recipientsCount: data.recipientsCount ?? recipients.length,
      };
    }

    if (res.status === 503 || data?.fallback === 'mailto') {
      const mailtoUrl = buildMailtoUrl({
        to: recipients,
        subject: params.subject,
        body: params.text,
      });
      return {
        ok: true,
        mode: 'mailto',
        mailtoUrl,
      };
    }

    return {
      ok: false,
      mode: 'error',
      error: data?.error || `Error HTTP ${res.status}`,
    };
  } catch {
    const mailtoUrl = buildMailtoUrl({
      to: recipients,
      subject: params.subject,
      body: params.text,
    });
    return {
      ok: true,
      mode: 'mailto',
      mailtoUrl,
    };
  }
}

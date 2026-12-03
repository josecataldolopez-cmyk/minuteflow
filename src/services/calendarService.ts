import { ActionItem, MeetingMinute, ScheduleItem } from '../types';

/**
 * Servicio de sincronización y generación de eventos para Google Calendar e iCalendar (.ics).
 */

function parseTimeString(
  timeStr: string = '10:00',
  explicitAmpm?: 'AM' | 'PM'
): { hours: number; minutes: number } {
  const match = String(timeStr || '').match(/^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?\s*$/i);
  if (!match) {
    return { hours: 10, minutes: 0 };
  }

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const meridiem = (match[3] || explicitAmpm || '').toUpperCase();

  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes < 0 || minutes > 59) {
    return { hours: 10, minutes: 0 };
  }

  if (meridiem === 'AM' || meridiem === 'PM') {
    if (hours >= 1 && hours <= 12) {
      if (meridiem === 'AM') {
        hours = hours === 12 ? 0 : hours;
      } else {
        hours = hours === 12 ? 12 : hours + 12;
      }
    }
  }

  if (hours < 0 || hours > 23) {
    return { hours: 10, minutes: 0 };
  }

  return { hours, minutes };
}

/**
 * Convierte fecha (YYYY-MM-DD) y hora (HH:mm o HH:mm AM/PM) al formato YYYYMMDDTHHmm00 para Google Calendar e iCal.
 */
export function formatToCalendarDateTime(
  dateStr?: string,
  timeStr: string = '10:00',
  addHours: number = 0,
  ampm?: 'AM' | 'PM'
): string {
  const now = new Date();
  let year = now.getFullYear();
  let monthIdx = now.getMonth();
  let day = now.getDate();

  if (dateStr && dateStr.trim()) {
    const parts = dateStr.trim().split(/[-/]/);
    if (parts.length === 3) {
      const y = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10) - 1;
      const dNum = parseInt(parts[2], 10);
      if (!Number.isNaN(y) && !Number.isNaN(m) && !Number.isNaN(dNum) && m >= 0 && m <= 11 && dNum >= 1 && dNum <= 31) {
        year = y;
        monthIdx = m;
        day = dNum;
      }
    }
  }

  const { hours, minutes } = parseTimeString(timeStr, ampm);
  const d = new Date(year, monthIdx, day, hours + addHours, minutes, 0, 0);

  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
}

function escapeIcsText(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function escapeIcsEmail(email: string): string {
  return email.replace(/[\r\n:;,]/g, '');
}

function extractValidEmails(emails: Array<string | undefined>): string[] {
  return emails
    .map((e) => (e || '').trim())
    .filter((email): email is string => Boolean(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)));
}

function buildIcsDocument(lines: string[]): string {
  return lines.join('\r\n');
}

function triggerIcsDownload(icsContent: string, filename: string): void {
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Genera la URL oficial de Google Calendar Web Intent para agendar una reunión.
 */
export function generateGoogleCalendarUrl(minute: MeetingMinute, organizationName?: string): string {
  const dateToUse = minute.nextSessionDate || minute.date;
  const timeToUse = minute.time || '10:00';

  const startFormatted = formatToCalendarDateTime(dateToUse, timeToUse, 0);
  const endFormatted = formatToCalendarDateTime(dateToUse, timeToUse, 1);

  const org = organizationName || 'PactaCloud';
  const eventTitle = `Próxima Sesión: ${minute.title} (${org})`;

  const decisionsSummary =
    minute.keyDecisions && minute.keyDecisions.length > 0
      ? `\n\nAcuerdos y Compromisos:\n${minute.keyDecisions.map((d) => `• ${d}`).join('\n')}`
      : '';

  const details = `Convocatoria oficial gestionada en PactaCloud Suite (${org}).\n\nCarpeta: ${minute.directory}\nActa de referencia: ${minute.title}${decisionsSummary}\n\nAcceso a la plataforma: https://pactacloud.vercel.app`;

  const guestEmails = extractValidEmails((minute.attendees || []).map((a) => a.email)).join(',');

  const params = new URLSearchParams();
  params.set('action', 'TEMPLATE');
  params.set('text', eventTitle);
  params.set('dates', `${startFormatted}/${endFormatted}`);
  params.set('details', details);
  if (minute.location?.trim()) {
    params.set('location', minute.location.trim());
  }
  if (guestEmails) {
    params.set('add', guestEmails);
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function generateTaskGoogleCalendarUrl(task: ActionItem, organizationName?: string): string {
  const dateToUse = task.dueDate;
  const startFormatted = formatToCalendarDateTime(dateToUse, '09:00', 0);
  const endFormatted = formatToCalendarDateTime(dateToUse, '09:00', 1);
  const org = organizationName || 'PactaCloud';

  const params = new URLSearchParams();
  params.set('action', 'TEMPLATE');
  params.set('text', `Compromiso: ${task.text} (${org})`);
  params.set('dates', `${startFormatted}/${endFormatted}`);
  params.set(
    'details',
    [
      `Compromiso gestionado en PactaCloud Suite (${org}).`,
      task.sourceMinuteTitle ? `Acta de origen: ${task.sourceMinuteTitle}` : '',
      task.assignedTo?.name ? `Responsable: ${task.assignedTo.name}` : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
  if (task.assignedTo?.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(task.assignedTo.email.trim())) {
    params.set('add', task.assignedTo.email.trim());
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function generateScheduleGoogleCalendarUrl(item: ScheduleItem, organizationName?: string): string {
  const startFormatted = formatToCalendarDateTime(item.date, item.time || '10:00', 0, item.ampm);
  const endFormatted = formatToCalendarDateTime(item.date, item.time || '10:00', 1, item.ampm);
  const org = organizationName || 'PactaCloud';

  const params = new URLSearchParams();
  params.set('action', 'TEMPLATE');
  params.set('text', `${item.title} (${org})`);
  params.set('dates', `${startFormatted}/${endFormatted}`);
  params.set(
    'details',
    [
      `Sesión programada en PactaCloud Suite (${org}).`,
      item.participants ? `Participantes: ${item.participants}` : '',
      item.platform ? `Plataforma: ${item.platform}` : '',
      item.link ? `Enlace: ${item.link}` : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
  if (item.platform?.trim()) {
    params.set('location', item.platform.trim());
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function openGoogleCalendarEvent(minute: MeetingMinute, organizationName?: string): Window | null {
  return window.open(generateGoogleCalendarUrl(minute, organizationName), '_blank', 'noopener,noreferrer');
}

export function openTaskGoogleCalendarEvent(task: ActionItem, organizationName?: string): Window | null {
  return window.open(generateTaskGoogleCalendarUrl(task, organizationName), '_blank', 'noopener,noreferrer');
}

export function openScheduleGoogleCalendarEvent(item: ScheduleItem, organizationName?: string): Window | null {
  return window.open(generateScheduleGoogleCalendarUrl(item, organizationName), '_blank', 'noopener,noreferrer');
}

export function generateIcsContent(minute: MeetingMinute, organizationName?: string): string {
  const dateToUse = minute.nextSessionDate || minute.date;
  const timeToUse = minute.time || '10:00';

  const start = formatToCalendarDateTime(dateToUse, timeToUse, 0);
  const end = formatToCalendarDateTime(dateToUse, timeToUse, 1);
  const org = organizationName || 'PactaCloud';

  const guestEmails = extractValidEmails((minute.attendees || []).map((a) => a.email));
  const attendeeLines = guestEmails.map(
    (email) => `ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${escapeIcsEmail(email)}`
  );

  const dtstamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const descParts = [
    `Acta gestionada en PactaCloud Suite - Carpeta ${minute.directory}`,
    minute.objectives ? `Objetivos: ${minute.objectives}` : '',
    minute.pointsTreated ? `Puntos: ${minute.pointsTreated}` : '',
  ].filter(Boolean);

  const icsLines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PactaCloud Suite//Actas y Compromisos//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:pactacloud-${minute.id}-${Date.now()}@pactacloud.vercel.app`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${escapeIcsText(`Próxima Sesión: ${minute.title} (${org})`)}`,
    `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
    ...(minute.location?.trim() ? [`LOCATION:${escapeIcsText(minute.location.trim())}`] : []),
    'STATUS:CONFIRMED',
    ...attendeeLines,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return buildIcsDocument(icsLines);
}

export function generateScheduleIcsContent(item: ScheduleItem, organizationName?: string): string {
  const start = formatToCalendarDateTime(item.date, item.time || '10:00', 0, item.ampm);
  const end = formatToCalendarDateTime(item.date, item.time || '10:00', 1, item.ampm);
  const org = organizationName || 'PactaCloud';
  const dtstamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  const icsLines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PactaCloud Suite//Actas y Compromisos//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:pactacloud-sch-${item.id}-${Date.now()}@pactacloud.vercel.app`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${escapeIcsText(`${item.title} (${org})`)}`,
    `DESCRIPTION:${escapeIcsText(`Sesión programada - ${item.participants || 'Equipo'} (${item.platform || 'Online'})`)}`,
    ...(item.platform?.trim() ? [`LOCATION:${escapeIcsText(item.platform.trim())}`] : []),
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return buildIcsDocument(icsLines);
}

export function generateTaskIcsContent(task: ActionItem, organizationName?: string): string {
  const start = formatToCalendarDateTime(task.dueDate, '09:00', 0);
  const end = formatToCalendarDateTime(task.dueDate, '09:00', 1);
  const compactDate = start.slice(0, 8);
  const org = organizationName || 'PactaCloud';
  const dtstamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  const attendeeEmail =
    task.assignedTo?.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(task.assignedTo.email.trim())
      ? `ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${escapeIcsEmail(task.assignedTo.email.trim())}`
      : '';

  const icsLines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PactaCloud Suite//Actas y Compromisos//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:pactacloud-task-${task.id}-${Date.now()}@pactacloud.vercel.app`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `DUE;VALUE=DATE:${compactDate}`,
    `SUMMARY:${escapeIcsText(`Compromiso: ${task.text} (${org})`)}`,
    `DESCRIPTION:${escapeIcsText(
      [
        `Compromiso de acta (${org})`,
        task.sourceMinuteTitle ? `Acta: ${task.sourceMinuteTitle}` : '',
        task.assignedTo?.name ? `Responsable: ${task.assignedTo.name}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    )}`,
    'STATUS:CONFIRMED',
    ...(attendeeEmail ? [attendeeEmail] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return buildIcsDocument(icsLines);
}

export function downloadIcsFile(minute: MeetingMinute, organizationName?: string): void {
  const icsContent = generateIcsContent(minute, organizationName);
  triggerIcsDownload(icsContent, `reunion-${minute.nextSessionDate || minute.date || 'proxima-sesion'}.ics`);
}

export function downloadScheduleIcsFile(item: ScheduleItem, organizationName?: string): void {
  const icsContent = generateScheduleIcsContent(item, organizationName);
  triggerIcsDownload(icsContent, `sesion-${item.date || 'programada'}.ics`);
}

export function downloadTaskIcsFile(task: ActionItem, organizationName?: string): void {
  const icsContent = generateTaskIcsContent(task, organizationName);
  triggerIcsDownload(icsContent, `compromiso-${task.dueDate || 'tarea'}.ics`);
}

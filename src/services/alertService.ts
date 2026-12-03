import {
  ActionItem,
  AlertCategory,
  AlertSeverity,
  AppAlert,
  Attendee,
  MeetingMinute,
  ScheduleItem,
} from '../types';
import { resolveAttendee } from './storageService';

export type { AlertCategory, AlertSeverity, AppAlert };

export const DUE_SOON_WINDOW_MS = 48 * 60 * 60 * 1000;
export const DEFAULT_UPCOMING_SESSION_HOURS = 7 * 24;

const CATEGORY_RANK: Record<AlertCategory, number> = {
  overdue: 0,
  due_soon_48h: 1,
  upcoming_session: 2,
};

export interface ClassifyAlertsParams {
  actionItems: ActionItem[];
  minutes: MeetingMinute[];
  schedule: ScheduleItem[];
  allAttendees?: Attendee[];
  now?: Date;
  upcomingWindowHours?: number;
}

export function parseTimeParts(
  timeStr?: string,
  ampm?: 'AM' | 'PM'
): { hours: number; minutes: number } | null {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const match = timeStr.match(/^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?\s*$/i);
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) {
    return null;
  }

  const meridiem = (match[3] || ampm || '').toUpperCase();
  if (meridiem === 'AM' || meridiem === 'PM') {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'AM') {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
  } else if (hours < 0 || hours > 23) {
    return null;
  }

  return { hours, minutes };
}

function isValidLocalCalendarDate(year: number, month: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const test = new Date(year, month - 1, day, 12, 0, 0, 0);
  return (
    test.getFullYear() === year &&
    test.getMonth() === month - 1 &&
    test.getDate() === day
  );
}

export function parseLocalDate(
  dateStr?: string,
  options?: {
    endOfDay?: boolean;
    timeStr?: string;
    ampm?: 'AM' | 'PM';
    defaultHour?: number;
  }
): Date | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const raw = dateStr.trim();
  if (!raw) return null;

  const dateOnlyMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (!isValidLocalCalendarDate(year, month, day)) return null;

    if (options?.timeStr || options?.ampm) {
      const parsedTime = parseTimeParts(options.timeStr, options.ampm);
      if (parsedTime) {
        return new Date(year, month - 1, day, parsedTime.hours, parsedTime.minutes, 0, 0);
      }
      return new Date(year, month - 1, day, options?.defaultHour ?? 10, 0, 0, 0);
    }

    if (options?.endOfDay) {
      return new Date(year, month - 1, day, 23, 59, 59, 999);
    }

    return new Date(year, month - 1, day, options?.defaultHour ?? 10, 0, 0, 0);
  }

  if (raw.includes('T')) {
    const isoDatePrefix = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})T/);
    if (isoDatePrefix) {
      const year = Number(isoDatePrefix[1]);
      const month = Number(isoDatePrefix[2]);
      const day = Number(isoDatePrefix[3]);
      if (!isValidLocalCalendarDate(year, month, day)) return null;
    }
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  return null;
}

export function classifyAlerts(params: ClassifyAlertsParams): AppAlert[] {
  const nowDate = params.now && !Number.isNaN(params.now.getTime()) ? params.now : new Date();
  const nowMs = nowDate.getTime();
  const upcomingHours =
    typeof params.upcomingWindowHours === 'number' && Number.isFinite(params.upcomingWindowHours)
      ? params.upcomingWindowHours
      : DEFAULT_UPCOMING_SESSION_HOURS;
  const upcomingWindowMs = Math.max(0, upcomingHours * 60 * 60 * 1000);

  const alerts: AppAlert[] = [];
  const seenTaskIds = new Set<string>();
  const seenMinuteIds = new Set<string>();
  const seenScheduleIds = new Set<string>();
  const actionItems = Array.isArray(params.actionItems) ? params.actionItems : [];
  const minutes = Array.isArray(params.minutes) ? params.minutes : [];
  const schedule = Array.isArray(params.schedule) ? params.schedule : [];

  for (const item of actionItems) {
    if (!item || !item.id || seenTaskIds.has(item.id) || item.completed === true) {
      continue;
    }
    seenTaskIds.add(item.id);

    const due = parseLocalDate(item.dueDate, { endOfDay: true });
    if (!due) continue;

    const deltaMs = due.getTime() - nowMs;
    let category: AlertCategory;
    let severity: AlertSeverity;

    if (deltaMs < 0) {
      category = 'overdue';
      severity = 'critical';
    } else if (deltaMs <= DUE_SOON_WINDOW_MS) {
      category = 'due_soon_48h';
      severity = 'warning';
    } else {
      continue;
    }

    const assignee = resolveAttendee(item.assignedTo, params.allAttendees);
    alerts.push({
      id: `task-${item.id}`,
      category,
      severity,
      title: item.text,
      subtitle: item.sourceMinuteTitle || assignee?.name,
      dueAt: due.toISOString(),
      targetType: 'task',
      targetId: item.id,
      sourceMinuteId: item.sourceMinuteId,
      assignee,
    });
  }

  for (const minute of minutes) {
    if (!minute?.id || seenMinuteIds.has(minute.id) || !minute?.nextSessionDate) continue;
    seenMinuteIds.add(minute.id);
    const sessionAt = parseLocalDate(minute.nextSessionDate, {
      timeStr: minute.time,
      defaultHour: 10,
    });
    if (!sessionAt) continue;

    const deltaMs = sessionAt.getTime() - nowMs;
    if (deltaMs >= 0 && deltaMs <= upcomingWindowMs) {
      alerts.push({
        id: `session-minute-${minute.id}`,
        category: 'upcoming_session',
        severity: 'info',
        title: minute.title,
        subtitle: `Próxima sesión • ${minute.directory || 'General'}`,
        dueAt: sessionAt.toISOString(),
        targetType: 'minute',
        targetId: minute.id,
        sourceMinuteId: minute.id,
      });
    }
  }

  for (const sch of schedule) {
    if (!sch?.id || seenScheduleIds.has(sch.id) || !sch?.date) continue;
    seenScheduleIds.add(sch.id);
    const schAt = parseLocalDate(sch.date, {
      timeStr: sch.time,
      ampm: sch.ampm,
      defaultHour: 10,
    });
    if (!schAt) continue;

    const deltaMs = schAt.getTime() - nowMs;
    if (deltaMs >= 0 && deltaMs <= upcomingWindowMs) {
      alerts.push({
        id: `session-schedule-${sch.id}`,
        category: 'upcoming_session',
        severity: 'info',
        title: sch.title,
        subtitle: `${sch.time} ${sch.ampm} • ${sch.platform}`,
        dueAt: schAt.toISOString(),
        targetType: 'schedule',
        targetId: sch.id,
      });
    }
  }

  return alerts.sort((a, b) => {
    const rankDiff = CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category];
    if (rankDiff !== 0) return rankDiff;
    const timeDiff = new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return a.id.localeCompare(b.id);
  });
}

export function formatAlertRelativeTime(
  dueAt: string,
  category: AlertCategory,
  now: Date = new Date()
): string {
  const dueDate = new Date(dueAt);
  if (Number.isNaN(dueDate.getTime())) return '';

  const nowMs = Number.isNaN(now.getTime()) ? Date.now() : now.getTime();
  const diffMs = dueDate.getTime() - nowMs;

  if (category === 'overdue' || diffMs < 0) {
    const absMs = Math.abs(diffMs);
    const hours = Math.floor(absMs / (60 * 60 * 1000));
    if (hours < 1) return 'Venció hace menos de 1 h';
    if (hours < 24) return `Venció hace ${hours} h`;
    const days = Math.floor(hours / 24);
    return days === 1 ? 'Venció hace 1 día' : `Venció hace ${days} días`;
  }

  const totalMinutes = Math.ceil(diffMs / (60 * 1000));
  if (totalMinutes <= 60) {
    return category === 'due_soon_48h' ? 'Vence hoy' : `En ${Math.max(1, totalMinutes)} min`;
  }

  const hours = Math.ceil(diffMs / (60 * 60 * 1000));
  if (hours < 24) {
    return category === 'due_soon_48h' ? `Vence en ${hours} h` : `En ${hours} h`;
  }

  const days = Math.ceil(hours / 24);
  if (category === 'due_soon_48h') {
    return `Vence en ${hours} h`;
  }
  return days === 1 ? 'En 1 día' : `En ${days} días`;
}

const READ_ALERTS_PREFIX = 'minuteflow_alerts_read_';
const DISMISSED_ALERTS_PREFIX = 'minuteflow_alerts_dismissed_';

function getStorageKey(prefix: string, orgId?: string): string {
  const cleanOrg = orgId?.trim() || 'default';
  return `${prefix}${cleanOrg}`;
}

function readIdSet(key: string): Set<string> {
  if (typeof localStorage === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function writeIdSet(key: string, ids: Set<string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignorar errores de cuota o entorno sin almacenamiento
  }
}

export function getReadAlertIds(orgId?: string): Set<string> {
  return readIdSet(getStorageKey(READ_ALERTS_PREFIX, orgId));
}

export function markAlertRead(alertId: string, orgId?: string): Set<string> {
  const key = getStorageKey(READ_ALERTS_PREFIX, orgId);
  const next = readIdSet(key);
  next.add(alertId);
  writeIdSet(key, next);
  return next;
}

export function markAllAlertsRead(alertIds: string[], orgId?: string): Set<string> {
  const key = getStorageKey(READ_ALERTS_PREFIX, orgId);
  const next = readIdSet(key);
  for (const id of alertIds) {
    if (id) next.add(id);
  }
  writeIdSet(key, next);
  return next;
}

export function getDismissedAlertIds(orgId?: string): Set<string> {
  return readIdSet(getStorageKey(DISMISSED_ALERTS_PREFIX, orgId));
}

export function dismissAlert(alertId: string, orgId?: string): Set<string> {
  const key = getStorageKey(DISMISSED_ALERTS_PREFIX, orgId);
  const next = readIdSet(key);
  next.add(alertId);
  writeIdSet(key, next);
  return next;
}

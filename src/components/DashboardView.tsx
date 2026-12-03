import React, { useMemo, useState } from 'react';
import {
  ActionItem,
  AlertCategory,
  AppAlert,
  Attendee,
  MeetingMinute,
  ScheduleItem,
  UserProfile,
  ViewMode
} from '../types';
import { DashboardCalendar } from './DashboardCalendar';
import { classifyAlerts, formatAlertRelativeTime } from '../services/alertService';
import { buildWhatsAppUrl, sendEmailNotification } from '../services/notificationService';
import {
  downloadIcsFile,
  downloadScheduleIcsFile,
  downloadTaskIcsFile,
  openGoogleCalendarEvent,
  openScheduleGoogleCalendarEvent,
  openTaskGoogleCalendarEvent
} from '../services/calendarService';
import { resolveAttendee } from '../services/storageService';

interface DashboardViewProps {
  schedule: ScheduleItem[];
  actionItems: ActionItem[];
  recentMinutes: MeetingMinute[];
  allAttendees: Attendee[];
  onToggleActionItem: (id: string) => void;
  onAddActionItem: (
    text: string,
    dueDate?: string,
    priority?: 'Low' | 'Medium' | 'High',
    assignedTo?: Attendee
  ) => void;
  onSelectMinute: (minute: MeetingMinute) => void;
  onOpenExport: (minute: MeetingMinute) => void;
  onNewMinute: () => void;
  onNavigate: (view: ViewMode) => void;
  userProfile: UserProfile;
  alerts?: AppAlert[];
  now?: Date;
  onDismissAlert?: (alertId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  schedule,
  actionItems,
  recentMinutes,
  allAttendees,
  onToggleActionItem,
  onAddActionItem,
  onSelectMinute,
  onOpenExport,
  onNewMinute,
  onNavigate,
  userProfile,
  alerts,
  now,
  onDismissAlert
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'calendar'>('overview');
  const [alertFilter, setAlertFilter] = useState<'all' | AlertCategory>('all');
  const [newActionText, setNewActionText] = useState('');
  const [newActionDueDate, setNewActionDueDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [newActionPriority, setNewActionPriority] = useState<'Low' | 'Medium' | 'High'>('High');
  const [newActionAssigneeId, setNewActionAssigneeId] = useState<string>(allAttendees[0]?.id || '');
  const [isAddingAction, setIsAddingAction] = useState(false);
  const [alertNotifyState, setAlertNotifyState] = useState<{
    alertId: string;
    message: string;
    mailtoUrl?: string;
    isError?: boolean;
  } | null>(null);

  const liveAlerts = useMemo(
    () =>
      alerts ??
      classifyAlerts({
        actionItems,
        minutes: recentMinutes,
        schedule,
        allAttendees,
        now
      }),
    [alerts, actionItems, recentMinutes, schedule, allAttendees, now]
  );

  const overdueCount = useMemo(
    () => liveAlerts.filter((a) => a.category === 'overdue').length,
    [liveAlerts]
  );
  const dueSoonCount = useMemo(
    () => liveAlerts.filter((a) => a.category === 'due_soon_48h').length,
    [liveAlerts]
  );
  const upcomingCount = useMemo(
    () => liveAlerts.filter((a) => a.category === 'upcoming_session').length,
    [liveAlerts]
  );

  const filteredAlerts = useMemo(
    () =>
      alertFilter === 'all'
        ? liveAlerts
        : liveAlerts.filter((a) => a.category === alertFilter),
    [liveAlerts, alertFilter]
  );

  const handleActionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newActionText.trim()) {
      const assigned = allAttendees.find((a) => a.id === newActionAssigneeId);
      onAddActionItem(newActionText.trim(), newActionDueDate, newActionPriority, assigned);
      setNewActionText('');
      setIsAddingAction(false);
    }
  };

  const firstName = userProfile.name.split(' ')[0] || userProfile.name;

  // Pending action items count
  const pendingCount = actionItems.filter((a) => !a.completed).length;

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8 bg-slate-50 custom-scrollbar">
      <div className="max-w-7xl mx-auto pb-24 space-y-6">
        {/* Welcome Briefing Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <span>Bienvenida/o de nuevo, {firstName}</span>
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              {userProfile.role} • {userProfile.department || 'Dirección General'} — Este es tu resumen ejecutivo y calendario de compromisos.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onNavigate('library')}
              className="text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 px-3.5 py-2 rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px] text-slate-500">inventory_2</span>
              <span>Todas las Actas ({recentMinutes.length})</span>
            </button>
            <button
              onClick={onNewMinute}
              className="text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 px-3.5 py-2 rounded-xl transition-all shadow-md shadow-indigo-100 flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">add</span>
              <span>Crear Acta</span>
            </button>
          </div>
        </div>

        {/* Top View Selector Tabs (Resumen vs Calendario) */}
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
          <div className="flex items-center gap-2 bg-slate-200/60 p-1 rounded-xl">
            <button
              onClick={() => setActiveTab('overview')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'overview'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">dashboard</span>
              <span>Resumen Ejecutivo</span>
            </button>
            <button
              onClick={() => setActiveTab('calendar')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'calendar'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">calendar_month</span>
              <span>Calendario de Tareas</span>
              <span className="bg-indigo-100 text-indigo-800 text-[10px] px-1.5 py-0.2 rounded-full font-bold">
                {actionItems.length}
              </span>
            </button>
          </div>

          <div className="hidden sm:flex items-center gap-3 text-xs text-slate-500 font-medium">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              {pendingCount} tareas pendientes
            </span>
            <span>•</span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              {actionItems.length - pendingCount} completadas
            </span>
          </div>
        </div>

        {/* Tab 1: Resumen Ejecutivo (Bento Grid) */}
        {activeTab === 'overview' && (
          <div className="space-y-6 animate-in fade-in">
            {/* Real-Time Alerts Panel */}
            <section
              aria-label="Alertas en Tiempo Real"
              className="bg-white border border-slate-100 rounded-2xl p-5 shadow-sm space-y-4"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <span className="material-symbols-outlined text-rose-600 text-[21px]" aria-hidden="true">
                      notifications_active
                    </span>
                    <span>Alertas en Tiempo Real</span>
                  </h2>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                    <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                      {overdueCount} vencidas
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                      {dueSoonCount} por vencer (48h)
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                      {upcomingCount} próximas sesiones
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      { id: 'all', label: 'Todas' },
                      { id: 'overdue', label: 'Vencidas' },
                      { id: 'due_soon_48h', label: '48h' },
                      { id: 'upcoming_session', label: 'Sesiones' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setAlertFilter(tab.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        alertFilter === tab.id
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredAlerts.length === 0 ? (
                <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/50 p-4 text-xs text-emerald-800 flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-emerald-600 text-[20px]" aria-hidden="true">
                    verified
                  </span>
                  <span>
                    No hay alertas activas en esta categoría. Todo está al día: sin tareas vencidas ni vencimientos en las próximas 48 horas.
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {filteredAlerts.map((alert) => {
                    const targetMinuteId =
                      alert.sourceMinuteId || (alert.targetType === 'minute' ? alert.targetId : '');
                    const targetMinute = targetMinuteId
                      ? recentMinutes.find((m) => m.id === targetMinuteId)
                      : undefined;
                    const cardTheme =
                      alert.severity === 'critical'
                        ? 'border-rose-200 bg-rose-50/40'
                        : alert.severity === 'warning'
                          ? 'border-amber-200 bg-amber-50/40'
                          : 'border-indigo-200 bg-indigo-50/35';
                    const badgeTheme =
                      alert.severity === 'critical'
                        ? 'bg-rose-100 text-rose-800'
                        : alert.severity === 'warning'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-indigo-100 text-indigo-800';
                    const categoryLabel =
                      alert.category === 'overdue'
                        ? 'Vencida'
                        : alert.category === 'due_soon_48h'
                          ? 'Por vencer (48h)'
                          : 'Próxima sesión';

                    return (
                      <div
                        key={alert.id}
                        className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 ${cardTheme}`}
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${badgeTheme}`}>
                              {categoryLabel}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-semibold text-slate-600">
                                {formatAlertRelativeTime(alert.dueAt, alert.category, now)}
                              </span>
                              {onDismissAlert && (
                                <button
                                  type="button"
                                  onClick={() => onDismissAlert(alert.id)}
                                  aria-label={`Descartar alerta ${alert.title}`}
                                  title="Descartar alerta"
                                  className="text-slate-400 hover:text-rose-600 p-0.5 rounded-md cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                                    close
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>

                          <h3 className="text-xs font-bold text-slate-900 line-clamp-2">{alert.title}</h3>

                          {(alert.subtitle?.trim() || alert.assignee?.name?.trim()) && (
                            <p className="text-[11px] text-slate-600 truncate">
                              {[
                                alert.subtitle?.trim(),
                                alert.assignee?.name?.trim() &&
                                alert.assignee.name.trim() !== alert.subtitle?.trim()
                                  ? alert.assignee.name.trim()
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' • ')}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/60">
                          {alert.targetType === 'task' && (
                            <button
                              type="button"
                              onClick={() => onToggleActionItem(alert.targetId)}
                              className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer flex items-center gap-1 transition-colors"
                            >
                              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                check_circle
                              </span>
                              <span>Completar</span>
                            </button>
                          )}
                          {targetMinute && (
                            <button
                              type="button"
                              onClick={() => onSelectMinute(targetMinute)}
                              className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 text-indigo-700 border border-indigo-200 cursor-pointer flex items-center gap-1 transition-colors"
                            >
                              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                description
                              </span>
                              <span>Abrir acta</span>
                            </button>
                          )}
                          {alert.targetType === 'schedule' && (
                            <button
                              type="button"
                              onClick={() => setActiveTab('calendar')}
                              className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 text-indigo-700 border border-indigo-200 cursor-pointer flex items-center gap-1 transition-colors"
                            >
                              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                calendar_month
                              </span>
                              <span>Ver calendario</span>
                            </button>
                          )}

                          <button
                            type="button"
                            aria-label={`Notificar por correo: ${alert.title}`}
                            title="Notificar por correo"
                            onClick={async () => {
                              const resolvedAssignee = resolveAttendee(alert.assignee, allAttendees);
                              const minuteRecipients = targetMinute
                                ? targetMinute.attendees
                                    .map((a) => resolveAttendee(a, allAttendees)?.email?.trim() || a.email?.trim())
                                    .filter((e): e is string => Boolean(e && e.includes('@')))
                                : [];
                              const to = Array.from(
                                new Set(
                                  [
                                    resolvedAssignee?.email?.trim(),
                                    ...minuteRecipients,
                                    ...(minuteRecipients.length === 0 && !resolvedAssignee?.email?.trim()
                                      ? [userProfile.email?.trim()]
                                      : []),
                                  ].filter((e): e is string => Boolean(e && e.includes('@')))
                                )
                              );
                              if (to.length === 0) {
                                setAlertNotifyState({
                                  alertId: alert.id,
                                  message: 'No hay correo de destinatario disponible.',
                                  isError: true,
                                });
                                return;
                              }
                              const orgName = userProfile.organizationName || 'PactaCloud';
                              const res = await sendEmailNotification({
                                to,
                                subject: `[Alerta PactaCloud] ${alert.title}`,
                                text: [
                                  `Organización: ${orgName}`,
                                  `Alerta: ${categoryLabel} — ${alert.title}`,
                                  alert.subtitle ? `Detalle: ${alert.subtitle}` : '',
                                  resolvedAssignee?.name ? `Responsable: ${resolvedAssignee.name}` : '',
                                ]
                                  .filter(Boolean)
                                  .join('\n'),
                                organizationName: orgName,
                              });
                              if (res.ok && res.mode === 'mailto' && res.mailtoUrl) {
                                window.open(res.mailtoUrl, '_self');
                                setAlertNotifyState({
                                  alertId: alert.id,
                                  message: 'Enlace mailto: listo para enviar.',
                                  mailtoUrl: res.mailtoUrl,
                                });
                              } else if (res.ok) {
                                setAlertNotifyState({
                                  alertId: alert.id,
                                  message: `Correo enviado a ${to.join(', ')}.`,
                                });
                              } else {
                                setAlertNotifyState({
                                  alertId: alert.id,
                                  message: res.error || 'Error al enviar correo.',
                                  isError: true,
                                });
                              }
                            }}
                            className="text-[11px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-purple-50 text-purple-700 border border-purple-200 cursor-pointer flex items-center gap-1 transition-colors"
                          >
                            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">mail</span>
                            <span>Correo</span>
                          </button>

                          <button
                            type="button"
                            aria-label={`Avisar por WhatsApp: ${alert.title}`}
                            title="Avisar por WhatsApp"
                            onClick={() => {
                              const resolvedAssignee = resolveAttendee(alert.assignee, allAttendees);
                              const orgName = userProfile.organizationName || 'PactaCloud';
                              const msg = `📋 Alerta ${orgName} (${categoryLabel}): ${alert.title}${
                                resolvedAssignee?.name ? ` — Responsable: ${resolvedAssignee.name}` : ''
                              }`;
                              const waUrl = buildWhatsAppUrl({
                                phone: resolvedAssignee?.phone,
                                message: msg,
                              });
                              window.open(waUrl, '_blank', 'noopener,noreferrer');
                            }}
                            className="text-[11px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-pointer flex items-center gap-1 transition-colors"
                          >
                            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">chat</span>
                            <span>WhatsApp</span>
                          </button>

                          <button
                            type="button"
                            aria-label={`Agendar en Google Calendar: ${alert.title}`}
                            title="Agendar en Google Calendar"
                            onClick={() => {
                              const orgName = userProfile.organizationName || 'PactaCloud';
                              if (alert.targetType === 'task') {
                                const task = actionItems.find((a) => a.id === alert.targetId);
                                if (task) {
                                  openTaskGoogleCalendarEvent(task, orgName);
                                  return;
                                }
                              }
                              if (alert.targetType === 'schedule') {
                                const sch = schedule.find((s) => s.id === alert.targetId);
                                if (sch) {
                                  openScheduleGoogleCalendarEvent(sch, orgName);
                                  return;
                                }
                              }
                              if (targetMinute) {
                                openGoogleCalendarEvent(targetMinute, orgName);
                              }
                            }}
                            className="text-[11px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-amber-50 text-amber-800 border border-amber-200 cursor-pointer flex items-center gap-1 transition-colors"
                          >
                            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">event</span>
                            <span>Google Calendar</span>
                          </button>

                          <button
                            type="button"
                            aria-label={`Descargar archivo .ics: ${alert.title}`}
                            title="Descargar archivo .ics"
                            onClick={() => {
                              const orgName = userProfile.organizationName || 'PactaCloud';
                              if (alert.targetType === 'task') {
                                const task = actionItems.find((a) => a.id === alert.targetId);
                                if (task) {
                                  downloadTaskIcsFile(task, orgName);
                                  return;
                                }
                              }
                              if (alert.targetType === 'schedule') {
                                const sch = schedule.find((s) => s.id === alert.targetId);
                                if (sch) {
                                  downloadScheduleIcsFile(sch, orgName);
                                  return;
                                }
                              }
                              if (targetMinute) {
                                downloadIcsFile(targetMinute, orgName);
                              }
                            }}
                            className="text-[11px] font-bold px-2 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 cursor-pointer flex items-center gap-1 transition-colors"
                          >
                            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">download</span>
                            <span>.ics</span>
                          </button>
                        </div>

                        {alertNotifyState?.alertId === alert.id && (
                          <div
                            className={`text-[11px] px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 ${
                              alertNotifyState.isError
                                ? 'bg-rose-50 border-rose-200 text-rose-800'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            }`}
                          >
                            <span>{alertNotifyState.message}</span>
                            {alertNotifyState.mailtoUrl && (
                              <a
                                href={alertNotifyState.mailtoUrl}
                                className="font-bold text-indigo-700 underline shrink-0"
                              >
                                Abrir correo (mailto:)
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Bento Grid */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-6 auto-rows-min">
              {/* Upcoming Schedule (Span 8) */}
              <div className="bento-card md:col-span-8 flex flex-col h-full min-h-[320px] p-6 bg-white border border-slate-100 rounded-2xl shadow-sm hover:shadow-md transition-shadow">
                <div className="flex justify-between items-center mb-4">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                      <span className="material-symbols-outlined text-indigo-600 text-[22px]">event</span>
                      Agenda y Sesiones Programadas
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Próximas reuniones de directorio y sincronizaciones de equipo
                    </p>
                  </div>
                  <button
                    onClick={() => setActiveTab('calendar')}
                    className="text-indigo-600 hover:text-indigo-700 text-xs font-semibold cursor-pointer flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-xl transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]">calendar_month</span>
                    <span>Ver en Calendario</span>
                  </button>
                </div>

                <div className="space-y-3 flex-1">
                  {schedule.map((item, idx) => (
                    <div
                      key={item.id}
                      onClick={() => onNewMinute()}
                      className="flex items-center gap-4 p-3.5 rounded-xl border border-slate-100 hover:border-indigo-200 hover:bg-slate-50/70 transition-all group cursor-pointer"
                    >
                      <div
                        className={`${
                          idx === 0
                            ? 'bg-indigo-50 text-indigo-700 border border-indigo-100'
                            : 'bg-slate-100 text-slate-700 border border-slate-200/60'
                        } p-2 rounded-xl text-center min-w-[64px] shrink-0`}
                      >
                        <div className="text-base font-bold leading-none">{item.time}</div>
                        <div className="text-[10px] font-bold uppercase mt-0.5 tracking-wider">
                          {item.ampm}
                        </div>
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="text-sm font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors truncate">
                          {item.title}
                        </h4>
                        <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                          <span className="material-symbols-outlined text-[14px] text-slate-400">group</span>
                          <span className="truncate">{item.participants}</span>
                        </p>
                      </div>
                      <div className="hidden sm:flex items-center gap-2">
                        <span className="bg-slate-100 text-slate-600 px-2.5 py-1 rounded-full text-xs font-medium border border-slate-200/50">
                          {item.platform}
                        </span>
                        <span className="material-symbols-outlined text-slate-400 group-hover:text-indigo-600 text-[18px] opacity-0 group-hover:opacity-100 transition-opacity">
                          edit_note
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Action Items (Span 4) */}
              <div className="bento-card md:col-span-4 flex flex-col h-full min-h-[320px] p-6 bg-white border border-slate-100 rounded-2xl shadow-sm hover:shadow-md transition-shadow">
                <div className="flex justify-between items-center mb-4">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                      <span className="material-symbols-outlined text-emerald-600 text-[22px] material-symbols-fill">
                        task_alt
                      </span>
                      Tareas y Acuerdos
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {pendingCount} pendientes de resolución
                    </p>
                  </div>
                  <button
                    onClick={() => setIsAddingAction(!isAddingAction)}
                    title="Agregar tarea o acuerdo"
                    className="text-indigo-600 hover:text-indigo-700 text-xs font-semibold hover:bg-indigo-50 p-1.5 rounded-lg transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">add</span>
                  </button>
                </div>

                {/* Inline Add Action Item */}
                {isAddingAction && (
                  <form onSubmit={handleActionSubmit} className="mb-3 p-3.5 bg-slate-50/90 rounded-xl border border-slate-200/90 space-y-2.5 shadow-xs">
                    <input
                      type="text"
                      value={newActionText}
                      onChange={(e) => setNewActionText(e.target.value)}
                      placeholder="Escribe la tarea o compromiso oficial..."
                      className="w-full text-xs px-3 py-2 bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100 font-medium text-slate-800 placeholder:text-slate-400"
                      autoFocus
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="quick-action-date" className="text-[10px] font-semibold text-slate-600 block mb-0.5">Fecha límite</label>
                        <input
                          id="quick-action-date"
                          type="date"
                          value={newActionDueDate}
                          onChange={(e) => setNewActionDueDate(e.target.value)}
                          className="w-full text-xs px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 outline-none focus:border-indigo-600"
                        />
                      </div>
                      <div>
                        <label htmlFor="quick-action-priority" className="text-[10px] font-semibold text-slate-600 block mb-0.5">Prioridad</label>
                        <select
                          id="quick-action-priority"
                          value={newActionPriority}
                          onChange={(e) => setNewActionPriority(e.target.value as 'Low' | 'Medium' | 'High')}
                          className="w-full text-xs px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 outline-none focus:border-indigo-600 font-medium cursor-pointer"
                        >
                          <option value="High">🔴 Alta</option>
                          <option value="Medium">🟡 Media</option>
                          <option value="Low">🟢 Baja</option>
                        </select>
                      </div>
                    </div>
                    <div className="flex justify-end items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setIsAddingAction(false)}
                        className="text-xs font-semibold text-slate-600 hover:text-slate-800 px-3 py-1.5 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={!newActionText.trim()}
                        className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs px-4 py-1.5 rounded-lg font-bold shadow-xs hover:shadow transition-all cursor-pointer flex items-center gap-1 active:scale-98"
                      >
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">check</span>
                        <span>Guardar</span>
                      </button>
                    </div>
                  </form>
                )}

                <div className="space-y-2 flex-1 overflow-y-auto custom-scrollbar pr-1 max-h-[320px]">
                  {actionItems.slice(0, 5).map((action) => (
                    <div
                      key={action.id}
                      onClick={() => onToggleActionItem(action.id)}
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 border border-slate-100 transition-colors cursor-pointer group ${
                        action.completed ? 'opacity-60 bg-slate-50/50' : 'bg-white'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={action.completed}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => onToggleActionItem(action.id)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                        aria-label={`Marcar tarea ${action.text} como completada`}
                      />
                      <div className="flex-1 min-w-0">
                        <p
                          className={`text-xs font-medium ${
                            action.completed ? 'line-through text-slate-400' : 'text-slate-800'
                          }`}
                        >
                          {action.text}
                        </p>
                        <div className="flex items-center justify-between gap-1.5 mt-1">
                          <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                            <span className="material-symbols-outlined text-[11px] text-slate-400" aria-hidden="true">calendar_today</span>
                            <span>{action.dueDate || 'Sin fecha'}</span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            {action.priority && (
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                action.priority === 'High' ? 'bg-rose-50 text-rose-700 border border-rose-200' :
                                action.priority === 'Medium' ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                                'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}>
                                {action.priority === 'High' ? 'Alta' : action.priority === 'Medium' ? 'Media' : 'Baja'}
                              </span>
                            )}
                            {action.assignedTo && (
                              action.assignedTo.avatarUrl?.trim() ? (
                                <img
                                  src={action.assignedTo.avatarUrl}
                                  alt={action.assignedTo.name}
                                  title={action.assignedTo.name}
                                  className="w-4 h-4 rounded-full object-cover border border-slate-200"
                                />
                              ) : (
                                <div
                                  title={action.assignedTo.name}
                                  className="w-4 h-4 rounded-full bg-indigo-100 text-indigo-700 text-[9px] font-bold flex items-center justify-center border border-indigo-200"
                                >
                                  {action.assignedTo.name?.trim()?.charAt(0).toUpperCase() || '?'}
                                </div>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                  {actionItems.length > 5 && (
                    <button
                      onClick={() => setActiveTab('calendar')}
                      className="w-full text-center py-1.5 text-xs text-indigo-600 font-bold hover:underline"
                    >
                      Ver todas ({actionItems.length}) en el Calendario →
                    </button>
                  )}
                </div>
              </div>

              {/* Recent Minutes (Span 12) */}
              <div className="bento-card md:col-span-12 p-6 bg-white border border-slate-100 rounded-2xl shadow-sm">
                <div className="flex justify-between items-center mb-6">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                      <span className="material-symbols-outlined text-indigo-600 text-[22px]">history</span>
                      Actas Recientes de Directorio
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Documentos ejecutivos redactados y acuerdos consolidados
                    </p>
                  </div>
                  <button
                    onClick={() => onNavigate('library')}
                    className="text-indigo-600 hover:text-indigo-700 text-xs font-semibold cursor-pointer flex items-center gap-1"
                  >
                    <span>Ver Biblioteca</span>
                    <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6">
                  {recentMinutes.slice(0, 3).map((minute) => (
                    <div
                      key={minute.id}
                      onClick={() => onSelectMinute(minute)}
                      className="border border-slate-100 rounded-2xl p-5 hover:shadow-md hover:border-indigo-200 transition-all cursor-pointer bg-white group relative overflow-hidden flex flex-col justify-between"
                    >
                      {/* Status Indicator Bar */}
                      <div
                        className={`absolute top-0 left-0 w-1.5 h-full ${
                          minute.status === 'Approved' || minute.status === 'Aprobada'
                            ? 'bg-emerald-500'
                            : 'bg-indigo-600'
                        }`}
                      />

                      <div>
                        <div className="flex justify-between items-start mb-2 pl-2">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-bold flex items-center gap-1 ${
                              minute.status === 'Approved' || minute.status === 'Aprobada'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/50'
                                : 'bg-indigo-50 text-indigo-700 border border-indigo-200/50'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[14px]">
                              {minute.status === 'Approved' || minute.status === 'Aprobada'
                                ? 'check_circle'
                                : 'pending'}
                            </span>
                            {minute.status}
                          </span>
                          <span className="text-xs text-slate-400 font-medium">
                            {minute.formattedDate}
                          </span>
                        </div>

                        <h4 className="text-base font-semibold text-slate-900 mb-1 pl-2 group-hover:text-indigo-600 transition-colors">
                          {minute.title}
                        </h4>
                        <p className="text-xs text-slate-500 line-clamp-2 pl-2 mb-4 leading-relaxed">
                          {minute.pointsTreated.split('\n')[0]?.replace(/^[•\-*]\s*/, '') ||
                            minute.objectives ||
                            'Puntos de acuerdo capturados durante la reunión ejecutiva.'}
                        </p>
                      </div>

                      <div className="pl-2 pt-3 border-t border-slate-100 flex items-center justify-between mt-auto">
                        <div className="flex -space-x-2 overflow-hidden">
                          {minute.attendees.map((att) =>
                            att.avatarUrl?.trim() ? (
                              <img
                                key={att.id}
                                src={att.avatarUrl}
                                alt={att.name}
                                title={att.name}
                                className="w-7 h-7 rounded-full border-2 border-white object-cover"
                              />
                            ) : (
                              <div
                                key={att.id}
                                title={att.name}
                                className="w-7 h-7 rounded-full border-2 border-white bg-indigo-100 text-indigo-700 text-[10px] font-bold flex items-center justify-center"
                              >
                                {att.name?.trim()?.charAt(0).toUpperCase() || '?'}
                              </div>
                            )
                          )}
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenExport(minute);
                          }}
                          title="Exportar y Compartir"
                          className="text-xs text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 p-1.5 rounded-lg flex items-center gap-1 transition-colors"
                        >
                          <span className="material-symbols-outlined text-[18px]">ios_share</span>
                          <span className="hidden sm:inline font-semibold">Exportar</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Full-Featured Calendar Visualization */}
        {activeTab === 'calendar' && (
          <div className="animate-in fade-in">
            <DashboardCalendar
              actionItems={actionItems}
              schedule={schedule}
              minutes={recentMinutes}
              allAttendees={allAttendees}
              onToggleActionItem={onToggleActionItem}
              onAddActionItem={onAddActionItem}
              onSelectMinute={onSelectMinute}
              onNewMinute={onNewMinute}
            />
          </div>
        )}
      </div>

      {/* Floating Action Button (FAB) */}
      <button
        onClick={onNewMinute}
        id="btn-fab-new-minute"
        title="Iniciar Nueva Acta con Voz o Texto"
        className="fixed bottom-6 right-6 bg-indigo-600 hover:bg-indigo-700 text-white rounded-full p-4 shadow-xl shadow-indigo-200 hover:scale-105 transition-all duration-200 flex items-center justify-center z-40 group cursor-pointer ring-4 ring-white"
      >
        <span className="material-symbols-outlined text-[28px] material-symbols-fill">mic</span>
        <span className="max-w-0 overflow-hidden whitespace-nowrap group-hover:max-w-xs group-hover:ml-2.5 transition-all duration-300 font-semibold text-sm">
          Nueva Acta
        </span>
      </button>
    </div>
  );
};

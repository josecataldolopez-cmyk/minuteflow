import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  ActionItem,
  AlertCategory,
  AppAlert,
  Attendee,
  MeetingMinute,
  Organization,
  ScheduleItem,
  UserProfile,
  UserRole,
  ViewMode,
} from '../types';
import { classifyAlerts, formatAlertRelativeTime } from '../services/alertService';

interface TopAppBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  minutes: MeetingMinute[];
  onSelectMinute: (minute: MeetingMinute) => void;
  currentView: ViewMode;
  onNavigate: (view: ViewMode) => void;
  userProfile: UserProfile;
  organizations?: Organization[];
  currentOrganization?: Organization;
  onSelectOrganization?: (org: Organization) => void;
  onChangeUserRole?: (role: UserRole) => void;
  isAuthenticated?: boolean;
  onOpenAuthModal?: () => void;
  onSignOut?: () => void;
  alerts?: AppAlert[];
  readAlertIds?: Set<string>;
  onSelectAlert?: (alert: AppAlert) => void;
  onMarkAlertRead?: (alertId: string) => void;
  onMarkAllAlertsRead?: () => void;
  onDismissAlert?: (alertId: string) => void;
  actionItems?: ActionItem[];
  schedule?: ScheduleItem[];
  allAttendees?: Attendee[];
  now?: Date;
}

export const TopAppBar: React.FC<TopAppBarProps> = ({
  searchQuery,
  onSearchChange,
  minutes,
  onSelectMinute,
  currentView,
  onNavigate,
  userProfile,
  organizations = [],
  currentOrganization,
  onSelectOrganization,
  onChangeUserRole,
  isAuthenticated = false,
  onOpenAuthModal,
  onSignOut,
  alerts,
  readAlertIds,
  onSelectAlert,
  onMarkAlertRead,
  onMarkAllAlertsRead,
  onDismissAlert,
  actionItems,
  schedule,
  allAttendees,
  now
}) => {
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showOrgSelector, setShowOrgSelector] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [internalReadIds, setInternalReadIds] = useState<Set<string>>(() => new Set());
  const [internalDismissedIds, setInternalDismissedIds] = useState<Set<string>>(() => new Set());
  const [alertFilter, setAlertFilter] = useState<'all' | AlertCategory>('all');

  const searchRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const orgRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setShowSearchDropdown(false);
      }
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setShowNotifications(false);
      }
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setShowProfileMenu(false);
      }
      if (orgRef.current && !orgRef.current.contains(event.target as Node)) {
        setShowOrgSelector(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredResults = searchQuery.trim()
    ? minutes.filter(
        (m) =>
          m.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
          m.directory.toLowerCase().includes(searchQuery.toLowerCase()) ||
          m.pointsTreated.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : [];

  const resolvedAlerts = useMemo<AppAlert[]>(() => {
    const base =
      alerts !== undefined
        ? alerts
        : actionItems !== undefined || schedule !== undefined
          ? classifyAlerts({
              actionItems: actionItems ?? [],
              minutes,
              schedule: schedule ?? [],
              allAttendees,
              now,
            })
          : [];
    if (onDismissAlert) return base;
    return base.filter((a) => !internalDismissedIds.has(a.id));
  }, [alerts, actionItems, minutes, schedule, allAttendees, now, onDismissAlert, internalDismissedIds]);

  const effectiveReadIds = readAlertIds ?? internalReadIds;
  const unreadAlerts = resolvedAlerts.filter((a) => !effectiveReadIds.has(a.id));
  const unreadCount = unreadAlerts.length;
  const hasCriticalUnread = unreadAlerts.some((a) => a.severity === 'critical');
  const hasWarningUnread = unreadAlerts.some((a) => a.severity === 'warning');

  const filteredAlerts = useMemo(
    () =>
      alertFilter === 'all'
        ? resolvedAlerts
        : resolvedAlerts.filter((a) => a.category === alertFilter),
    [resolvedAlerts, alertFilter]
  );

  const handleMarkRead = (alertId: string) => {
    if (onMarkAlertRead) {
      onMarkAlertRead(alertId);
    } else {
      setInternalReadIds((prev) => {
        const next = new Set(prev);
        next.add(alertId);
        return next;
      });
    }
  };

  const handleMarkAllRead = () => {
    if (onMarkAllAlertsRead) {
      onMarkAllAlertsRead();
    } else {
      setInternalReadIds((prev) => {
        const next = new Set(prev);
        for (const a of resolvedAlerts) next.add(a.id);
        return next;
      });
    }
  };

  const handleDismiss = (alertId: string) => {
    if (onDismissAlert) {
      onDismissAlert(alertId);
    } else {
      setInternalDismissedIds((prev) => {
        const next = new Set(prev);
        next.add(alertId);
        return next;
      });
    }
  };

  const handleAlertClick = (alert: AppAlert) => {
    handleMarkRead(alert.id);
    setShowNotifications(false);
    if (onSelectAlert) {
      onSelectAlert(alert);
      return;
    }
    const minuteId = alert.sourceMinuteId || (alert.targetType === 'minute' ? alert.targetId : '');
    const foundMinute = minuteId ? minutes.find((m) => m.id === minuteId) : undefined;
    if (foundMinute) {
      onSelectMinute(foundMinute);
    } else {
      onNavigate('dashboard');
    }
  };

  const activeOrg = currentOrganization || organizations[0];
  const userSystemRole = userProfile.systemRole || 'admin';

  const roleLabels: Record<UserRole, { label: string; badge: string; icon: string }> = {
    superadmin: { label: 'SuperAdmin', badge: 'bg-purple-100 text-purple-800 border-purple-200', icon: 'shield_person' },
    admin: { label: 'Administrador', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200', icon: 'verified_user' },
    editor: { label: 'Editor / Secretario', badge: 'bg-indigo-100 text-indigo-800 border-indigo-200', icon: 'edit' },
    reader: { label: 'Lector (Solo Lectura)', badge: 'bg-slate-100 text-slate-700 border-slate-200', icon: 'visibility' }
  };

  return (
    <header className="bg-white border-b border-slate-200 w-full h-16 shadow-xs flex justify-between items-center px-4 md:px-8 flex-shrink-0 z-30 sticky top-0">
      {/* Left: Organization / Establishment Selector Pill */}
      <div className="flex items-center gap-3">
        {/* Mobile Branding */}
        <div className="md:hidden flex items-center gap-1.5">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-black text-xs shadow-sm shadow-indigo-100">
            PC
          </div>
          <span className="font-extrabold text-sm tracking-tight text-slate-900">
            Pacta<span className="text-indigo-600">Cloud</span>
          </span>
        </div>

        {/* Multi-Tenant Organization Switcher */}
        {activeOrg && (
          <div ref={orgRef} className="relative">
            {userSystemRole === 'superadmin' ? (
              <button
                onClick={() => setShowOrgSelector(!showOrgSelector)}
                title="Cambiar de Establecimiento (Solo SuperAdmin de Plataforma)"
                className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:border-indigo-400 bg-slate-50 hover:bg-white transition-all cursor-pointer group"
              >
                <div
                  className="w-7 h-7 rounded-lg text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs overflow-hidden"
                  style={{ backgroundColor: activeOrg.primaryColor || '#4f46e5' }}
                >
                  {activeOrg.logoUrl?.trim() ? (
                    <img src={activeOrg.logoUrl} alt={activeOrg.name} className="w-full h-full object-cover" />
                  ) : (
                    <span className="material-symbols-outlined text-[17px]">domain</span>
                  )}
                </div>
                <div className="text-left hidden sm:block">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-900 group-hover:text-indigo-600 transition-colors truncate max-w-[170px]">
                      {activeOrg.name}
                    </span>
                    <span className="material-symbols-outlined text-[15px] text-slate-400 group-hover:text-indigo-600">
                      expand_more
                    </span>
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-slate-500 font-medium">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-purple-500" />
                    <span>Panel SuperAdmin</span>
                  </div>
                </div>
              </button>
            ) : (
              <div
                title={`Espacio Institucional: ${activeOrg.name}`}
                className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl border border-slate-200/90 bg-white/90 shadow-2xs"
              >
                <div
                  className="w-7 h-7 rounded-lg text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs overflow-hidden"
                  style={{ backgroundColor: activeOrg.primaryColor || '#4f46e5' }}
                >
                  {activeOrg.logoUrl?.trim() ? (
                    <img src={activeOrg.logoUrl} alt={activeOrg.name} className="w-full h-full object-cover" />
                  ) : (
                    <span className="material-symbols-outlined text-[17px]">domain</span>
                  )}
                </div>
                <div className="text-left hidden sm:block">
                  <span className="text-xs font-bold text-slate-900 truncate max-w-[170px] block">
                    {activeOrg.name}
                  </span>
                  <div className="flex items-center gap-1 text-[10px] text-slate-500 font-medium">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>Mi Establecimiento • ID: {activeOrg.code}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Organizations Dropdown - Exclusivo para SuperAdmin de Plataforma */}
            {showOrgSelector && userSystemRole === 'superadmin' && (
              <div className="absolute left-0 top-full mt-2 w-80 bg-white rounded-2xl shadow-2xl border border-slate-100 p-3 z-50 animate-in fade-in">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 mb-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">lock</span>
                    Aislamiento por Establecimiento
                  </span>
                  <span className="text-[10px] bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full font-bold">
                    Multi-Tenant RLS
                  </span>
                </div>

                <p className="text-[11px] text-slate-500 mb-2.5 leading-relaxed">
                  Cada establecimiento tiene sus propias actas, directorios, miembros y <strong>cuenta de Google Drive</strong> totalmente aisladas.
                </p>

                <div className="space-y-1.5">
                  {organizations.map((org) => {
                    const isSelected = org.id === activeOrg.id;
                    return (
                      <button
                        key={org.id}
                        type="button"
                        onClick={() => {
                          if (onSelectOrganization) onSelectOrganization(org);
                          setShowOrgSelector(false);
                        }}
                        className={`w-full text-left p-2.5 rounded-xl flex items-center justify-between transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-50/80 border border-indigo-200'
                            : 'hover:bg-slate-50 border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 overflow-hidden text-white"
                            style={{ backgroundColor: isSelected ? (org.primaryColor || '#4f46e5') : '#64748b' }}
                          >
                            {org.logoUrl?.trim() ? (
                              <img src={org.logoUrl} alt={org.name} className="w-full h-full object-cover" />
                            ) : (
                              <span className="material-symbols-outlined text-[18px]">domain</span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-xs font-bold text-slate-900 truncate">{org.name}</h4>
                            <p className="text-[10px] text-slate-400 truncate">
                              RUT: {org.taxId || 'N/A'} • Drive: {org.driveAccount || 'Configurado'}
                            </p>
                          </div>
                        </div>
                        {isSelected && (
                          <span className="material-symbols-outlined text-indigo-600 text-[18px] shrink-0">
                            check_circle
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Role Switcher for Testing Security */}
                {onChangeUserRole && (
                  <div className="mt-3 pt-2.5 border-t border-slate-100">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5 flex items-center justify-between">
                      <span>Probar Nivel de Permiso (Rol):</span>
                      <span className="text-indigo-600 font-bold">{userSystemRole}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(['admin', 'editor', 'reader'] as UserRole[]).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            onChangeUserRole(r);
                            setShowOrgSelector(false);
                          }}
                          className={`text-[10px] font-bold py-1 px-1.5 rounded-lg border transition-all cursor-pointer text-center capitalize ${
                            userSystemRole === r
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {r === 'admin' ? '🛡️ Admin' : r === 'editor' ? '✍️ Editor' : '👁️ Lector'}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* User Role Pill */}
        <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-slate-200/80 bg-slate-50/70 text-xs font-semibold text-slate-700">
          <span className="material-symbols-outlined text-[16px] text-indigo-600">
            {roleLabels[userSystemRole]?.icon || 'verified_user'}
          </span>
          <span className="text-[11px] font-bold">{roleLabels[userSystemRole]?.label || 'Usuario'}</span>
        </div>
      </div>

      {/* Global Search Bar */}
      <div ref={searchRef} className="hidden md:flex flex-1 max-w-lg mx-auto relative px-4">
        <span className="material-symbols-outlined absolute left-7 top-1/2 -translate-y-1/2 text-slate-400 text-[19px] pointer-events-none">
          search
        </span>
        <input
          id="global-search-input"
          type="text"
          value={searchQuery}
          onChange={(e) => {
            onSearchChange(e.target.value);
            setShowSearchDropdown(true);
          }}
          onFocus={() => setShowSearchDropdown(true)}
          placeholder={`Buscar en actas de ${activeOrg?.name || 'este establecimiento'}...`}
          className="w-full pl-10 pr-10 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-600 font-medium transition-all"
        />
        {searchQuery && (
          <button
            onClick={() => onSearchChange('')}
            aria-label="Borrar búsqueda"
            className="absolute right-7 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer p-1 rounded-md focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
          </button>
        )}

        {/* Live Search Results Dropdown */}
        {showSearchDropdown && searchQuery.trim().length > 0 && (
          <div className="absolute left-4 right-4 top-full mt-2 bg-white rounded-2xl shadow-xl border border-slate-100 p-2 z-50 max-h-80 overflow-y-auto">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-3 py-1.5 border-b border-slate-100">
              Actas de {activeOrg?.name} ({filteredResults.length})
            </div>
            {filteredResults.length > 0 ? (
              filteredResults.map((m) => (
                <div
                  key={m.id}
                  onClick={() => {
                    onSelectMinute(m);
                    setShowSearchDropdown(false);
                  }}
                  className="flex items-center justify-between p-2.5 rounded-xl hover:bg-slate-50 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="material-symbols-outlined text-indigo-600 text-[20px] shrink-0">
                      description
                    </span>
                    <div className="min-w-0">
                      <h4 className="text-xs font-semibold text-slate-800 truncate">{m.title}</h4>
                      <p className="text-[10px] text-slate-500 line-clamp-1">{m.directory} • {m.formattedDate}</p>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                      m.status === 'Approved' || m.status === 'Aprobada'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/50'
                        : 'bg-indigo-50 text-indigo-700 border border-indigo-200/50'
                    }`}
                  >
                    {m.status}
                  </span>
                </div>
              ))
            ) : (
              <div className="p-4 text-center text-xs text-slate-400">
                No se encontraron actas que coincidan con &quot;{searchQuery}&quot; en este establecimiento.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right Actions */}
      <div className="flex items-center gap-2 md:gap-3 ml-auto md:ml-0">
        {/* Quick View switcher */}
        <button
          onClick={() => onNavigate(currentView === 'library' ? 'dashboard' : 'library')}
          title="Alternar entre Tablero y Biblioteca"
          className="text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors p-2 rounded-xl active:scale-95 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[20px]">
            {currentView === 'library' ? 'dashboard' : 'folder'}
          </span>
        </button>

        {/* Notifications */}
        <div ref={notifRef} className="relative">
          <button
            type="button"
            onClick={() => setShowNotifications(!showNotifications)}
            id="btn-notifications"
            title="Alertas en Tiempo Real"
            aria-label={unreadCount > 0 ? `Ver notificaciones (${unreadCount} sin leer)` : 'Ver notificaciones'}
            className="text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors p-2 rounded-xl active:scale-95 relative cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">notifications</span>
            {unreadCount > 0 && (
              <span
                data-testid="notifications-badge"
                className={`absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 text-[10px] font-bold text-white rounded-full ring-2 ring-white flex items-center justify-center ${
                  hasCriticalUnread ? 'bg-rose-600' : hasWarningUnread ? 'bg-amber-500' : 'bg-indigo-600'
                }`}
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          {showNotifications && (
            <div className="absolute right-0 top-full mt-2 w-96 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-2xl border border-slate-100 p-3 z-50 animate-in fade-in space-y-2.5">
              <div className="flex justify-between items-center pb-2 border-b border-slate-100 gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900">Alertas en Tiempo Real</span>
                  <span className="text-[10px] text-indigo-700 font-bold bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
                    {unreadCount} sin leer
                  </span>
                </div>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline cursor-pointer shrink-0"
                  >
                    Marcar todas como leídas
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 flex-wrap">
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
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                      alertFilter === tab.id
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
                {filteredAlerts.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                    Sin alertas pendientes — Todo está al día
                  </div>
                ) : (
                  filteredAlerts.map((alert) => {
                    const isRead = effectiveReadIds.has(alert.id);
                    const severityStyle =
                      alert.severity === 'critical'
                        ? 'border-rose-200 bg-rose-50/60'
                        : alert.severity === 'warning'
                          ? 'border-amber-200 bg-amber-50/60'
                          : 'border-indigo-200 bg-indigo-50/50';
                    const iconName =
                      alert.severity === 'critical'
                        ? 'error'
                        : alert.severity === 'warning'
                          ? 'schedule'
                          : 'event';
                    const iconColor =
                      alert.severity === 'critical'
                        ? 'text-rose-600'
                        : alert.severity === 'warning'
                          ? 'text-amber-600'
                          : 'text-indigo-600';
                    const categoryLabel =
                      alert.category === 'overdue'
                        ? 'Vencida'
                        : alert.category === 'due_soon_48h'
                          ? 'Por vencer (48h)'
                          : 'Próxima sesión';

                    return (
                      <div
                        key={alert.id}
                        className={`p-2.5 rounded-xl border text-xs flex items-start justify-between gap-2 transition-opacity ${severityStyle} ${
                          isRead ? 'opacity-70' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleAlertClick(alert)}
                          className="flex items-start gap-2 text-left flex-1 min-w-0 cursor-pointer"
                        >
                          <span className={`material-symbols-outlined text-[18px] mt-0.5 shrink-0 ${iconColor}`} aria-hidden="true">
                            {iconName}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`text-[9px] font-bold uppercase tracking-wide ${iconColor}`}>
                                {categoryLabel}
                              </span>
                              {!isRead && (
                                <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 shrink-0" aria-label="No leída" />
                              )}
                            </div>
                            <p className="font-semibold text-slate-900 truncate">{alert.title}</p>
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-500 mt-0.5 flex-wrap">
                              <span>{formatAlertRelativeTime(alert.dueAt, alert.category, now)}</span>
                              {alert.subtitle && (
                                <>
                                  <span>•</span>
                                  <span className="truncate">{alert.subtitle}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {!isRead && (
                            <button
                              type="button"
                              onClick={() => handleMarkRead(alert.id)}
                              title="Marcar como leída"
                              aria-label={`Marcar alerta ${alert.title} como leída`}
                              className="p-1 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-white cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">done</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDismiss(alert.id)}
                            title="Descartar alerta"
                            aria-label={`Descartar alerta ${alert.title}`}
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-white cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">close</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Settings Shortcut */}
        <button
          onClick={() => onNavigate('settings')}
          title="Configuración del Establecimiento y Google Drive"
          aria-label="Ir a Configuración y Google Drive"
          className={`p-2 rounded-xl transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 ${
            currentView === 'settings'
              ? 'bg-indigo-50 text-indigo-600 font-bold'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]" aria-hidden="true">settings</span>
        </button>

        {/* Auth CTA if Not Authenticated */}
        {!isAuthenticated && onOpenAuthModal && (
          <button
            type="button"
            onClick={onOpenAuthModal}
            className="text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-3 py-1.5 rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5 transition-all"
          >
            <span className="material-symbols-outlined text-[16px]">lock_open</span>
            <span className="hidden sm:inline">Iniciar Sesión</span>
          </button>
        )}

        {/* User Profile Avatar with Menu */}
        <div ref={profileRef} className="relative">
          <button
            onClick={() => setShowProfileMenu(!showProfileMenu)}
            aria-label="Abrir menú de usuario"
            className="flex items-center gap-2 p-1 rounded-full hover:ring-2 hover:ring-indigo-100 transition-all cursor-pointer focus-visible:ring-2 focus-visible:ring-indigo-500 relative"
          >
            {userProfile.avatarUrl?.trim() ? (
              <img
                src={userProfile.avatarUrl}
                alt={userProfile.name}
                className="w-8 h-8 rounded-full object-cover border border-slate-200"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 font-bold text-xs flex items-center justify-center border border-indigo-200">
                {userProfile.name?.trim()?.charAt(0).toUpperCase() || 'U'}
              </div>
            )}
            {isAuthenticated && (
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-emerald-500 rounded-full border-2 border-white" title="Sesión Segura Activa"></span>
            )}
          </button>

          {showProfileMenu && (
            <div className="absolute right-0 top-full mt-2 w-64 bg-white rounded-2xl shadow-2xl border border-slate-100 p-3 z-50 animate-in fade-in space-y-3">
              <div className="border-b border-slate-100 pb-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-900">{userProfile.name}</h4>
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${isAuthenticated ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                    {isAuthenticated ? 'Cloud Auth' : 'Demo Local'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 truncate">{userProfile.email}</p>
                <div className="flex items-center gap-1.5 mt-1">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${roleLabels[userSystemRole]?.badge}`}>
                    {roleLabels[userSystemRole]?.label}
                  </span>
                  <span className="text-[10px] text-slate-400 truncate">
                    {activeOrg?.name || userProfile.organizationName || 'PactaCloud'}
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    onNavigate('settings');
                    setShowProfileMenu(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 font-medium cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px] text-slate-400">person</span>
                  <span>Mi Perfil y Establecimiento</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate('settings');
                    setShowProfileMenu(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 font-medium cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[17px] text-indigo-600">add_to_drive</span>
                  <span>Google Drive del Establecimiento</span>
                </button>

                {isAuthenticated ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowProfileMenu(false);
                      onSignOut?.();
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 rounded-lg flex items-center gap-2 font-bold cursor-pointer border-t border-slate-100 mt-1 pt-2"
                  >
                    <span className="material-symbols-outlined text-[17px]">logout</span>
                    <span>Cerrar Sesión</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShowProfileMenu(false);
                      onOpenAuthModal?.();
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-xs text-indigo-600 hover:bg-indigo-50 rounded-lg flex items-center gap-2 font-bold cursor-pointer border-t border-slate-100 mt-1 pt-2"
                  >
                    <span className="material-symbols-outlined text-[17px]">login</span>
                    <span>Iniciar Sesión en Supabase</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};

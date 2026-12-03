// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TopAppBar } from '../TopAppBar';
import { DashboardView } from '../DashboardView';
import { ActionItem, AppAlert, Attendee, MeetingMinute, Organization, ScheduleItem, UserProfile } from '../../types';

describe('R1 Alerts UI (TopAppBar & DashboardView)', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  const now = new Date(2026, 11, 2, 10, 0, 0, 0);

  const userProfile: UserProfile = {
    id: 'user-1',
    name: 'Camila Rojas',
    role: 'Secretaria General',
    systemRole: 'admin',
    email: 'camila@pactacloud.cl',
    avatarUrl: '',
    organizationId: 'org-1',
    organizationName: 'Fundación Horizonte',
  };

  const org: Organization = {
    id: 'org-1',
    name: 'Fundación Horizonte',
    code: 'FH',
    primaryColor: '#4f46e5',
  };

  const attendees: Attendee[] = [
    {
      id: 'att-1',
      name: 'Carlos Mendoza',
      email: 'carlos@pactacloud.cl',
      phone: '+56 9 1234 5678',
      avatarUrl: '',
      organizationId: 'org-1',
    },
  ];

  const minutes: MeetingMinute[] = [
    {
      id: 'min-101',
      title: 'Comité Ejecutivo Mensual',
      directory: 'Directorio',
      date: '2026-12-01',
      formattedDate: '1 dic 2026',
      time: '03:00 PM',
      status: 'Aprobada',
      pointsTreated: 'Revisión de presupuesto y metas',
      keyDecisions: [],
      actionItems: [],
      attendees,
      nextSessionDate: '2026-12-03',
      organizationId: 'org-1',
    },
  ];

  const actionItems: ActionItem[] = [
    {
      id: 'act-overdue',
      text: 'Presentar auditoría financiera',
      completed: false,
      dueDate: '2026-12-01',
      assignedTo: attendees[0],
      sourceMinuteId: 'min-101',
      sourceMinuteTitle: 'Comité Ejecutivo Mensual',
      organizationId: 'org-1',
    },
    {
      id: 'act-48h',
      text: 'Validar contrato de proveedores',
      completed: false,
      dueDate: '2026-12-03',
      assignedTo: attendees[0],
      sourceMinuteId: 'min-101',
      sourceMinuteTitle: 'Comité Ejecutivo Mensual',
      organizationId: 'org-1',
    },
  ];

  const schedule: ScheduleItem[] = [
    {
      id: 'sch-1',
      time: '04:00',
      ampm: 'PM',
      title: 'Sincronización Legal',
      participants: 'Camila, Carlos',
      platform: 'Google Meet',
      date: '2026-12-02',
      organizationId: 'org-1',
    },
  ];

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('renders live alerts in TopAppBar without hardcoded notifications and supports read/dismiss/navigate', () => {
    const onSelectMinute = vi.fn();
    const onNavigate = vi.fn();
    const onMarkAlertRead = vi.fn();
    const onMarkAllAlertsRead = vi.fn();
    const onDismissAlert = vi.fn();

    const alerts: AppAlert[] = [
      {
        id: 'task-act-overdue',
        category: 'overdue',
        severity: 'critical',
        title: 'Presentar auditoría financiera',
        subtitle: 'Comité Ejecutivo Mensual',
        dueAt: new Date(2026, 11, 1, 23, 59, 59, 999).toISOString(),
        targetType: 'task',
        targetId: 'act-overdue',
        sourceMinuteId: 'min-101',
        assignee: attendees[0],
      },
      {
        id: 'session-minute-min-101',
        category: 'upcoming_session',
        severity: 'info',
        title: 'Comité Ejecutivo Mensual',
        subtitle: 'Próxima sesión • Directorio',
        dueAt: new Date(2026, 11, 3, 15, 0, 0, 0).toISOString(),
        targetType: 'minute',
        targetId: 'min-101',
        sourceMinuteId: 'min-101',
      },
    ];

    render(
      <TopAppBar
        searchQuery=""
        onSearchChange={vi.fn()}
        minutes={minutes}
        onSelectMinute={onSelectMinute}
        currentView="dashboard"
        onNavigate={onNavigate}
        userProfile={userProfile}
        organizations={[org]}
        currentOrganization={org}
        alerts={alerts}
        readAlertIds={new Set()}
        onMarkAlertRead={onMarkAlertRead}
        onMarkAllAlertsRead={onMarkAllAlertsRead}
        onDismissAlert={onDismissAlert}
        now={now}
      />
    );

    expect(screen.getByTestId('notifications-badge')).toHaveTextContent('2');

    fireEvent.click(screen.getByRole('button', { name: /Ver notificaciones/i }));

    // Ensure old hardcoded notifications are gone
    expect(screen.queryByText(/Seguridad Multi-Tenant RLS activa y validada/i)).toBeNull();
    expect(screen.queryByText(/Elena Vance aprobó/i)).toBeNull();

    // Live alerts visible
    expect(screen.getByText('Presentar auditoría financiera')).toBeInTheDocument();
    expect(screen.getAllByText('Comité Ejecutivo Mensual').length).toBeGreaterThan(0);

    // Mark single read
    fireEvent.click(
      screen.getByRole('button', { name: 'Marcar alerta Presentar auditoría financiera como leída' })
    );
    expect(onMarkAlertRead).toHaveBeenCalledWith('task-act-overdue');

    // Mark all read
    fireEvent.click(screen.getByRole('button', { name: /Marcar todas como leídas/i }));
    expect(onMarkAllAlertsRead).toHaveBeenCalledTimes(1);

    // Dismiss
    fireEvent.click(
      screen.getByRole('button', { name: 'Descartar alerta Comité Ejecutivo Mensual' })
    );
    expect(onDismissAlert).toHaveBeenCalledWith('session-minute-min-101');

    // Click alert navigates to source minute
    fireEvent.click(screen.getByText('Presentar auditoría financiera'));
    expect(onSelectMinute).toHaveBeenCalledWith(minutes[0]);
  });

  it('renders empty state cleanly in TopAppBar when there are no alerts', () => {
    render(
      <TopAppBar
        searchQuery=""
        onSearchChange={vi.fn()}
        minutes={minutes}
        onSelectMinute={vi.fn()}
        currentView="dashboard"
        onNavigate={vi.fn()}
        userProfile={userProfile}
        organizations={[org]}
        currentOrganization={org}
        alerts={[]}
        now={now}
      />
    );

    expect(screen.queryByTestId('notifications-badge')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Ver notificaciones/i }));
    expect(screen.getByText(/Sin alertas pendientes/i)).toBeInTheDocument();
  });

  it('renders real-time alerts in DashboardView and updates when a task is completed', () => {
    const onToggleActionItem = vi.fn();
    const onSelectMinute = vi.fn();
    const onDismissAlert = vi.fn();

    const { rerender } = render(
      <DashboardView
        schedule={schedule}
        actionItems={actionItems}
        recentMinutes={minutes}
        allAttendees={attendees}
        onToggleActionItem={onToggleActionItem}
        onAddActionItem={vi.fn()}
        onSelectMinute={onSelectMinute}
        onOpenExport={vi.fn()}
        onNewMinute={vi.fn()}
        onNavigate={vi.fn()}
        userProfile={userProfile}
        now={now}
        onDismissAlert={onDismissAlert}
      />
    );

    const panel = screen.getByRole('region', { name: 'Alertas en Tiempo Real' });
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveTextContent('1 vencidas');
    expect(panel).toHaveTextContent('1 por vencer (48h)');
    expect(panel).toHaveTextContent('2 próximas sesiones');
    expect(screen.getAllByText('Presentar auditoría financiera').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Validar contrato de proveedores').length).toBeGreaterThan(0);

    // Complete overdue task from alerts panel
    const completeButtons = screen.getAllByRole('button', { name: /Completar/i });
    fireEvent.click(completeButtons[0]);
    expect(onToggleActionItem).toHaveBeenCalledWith('act-overdue');

    // Open source minute from alert card
    const openMinuteButtons = screen.getAllByRole('button', { name: /Abrir acta/i });
    fireEvent.click(openMinuteButtons[0]);
    expect(onSelectMinute).toHaveBeenCalledWith(minutes[0]);

    // Rerender with both tasks completed -> 0 overdue / 0 dueSoon
    rerender(
      <DashboardView
        schedule={[]}
        actionItems={actionItems.map((a) => ({ ...a, completed: true }))}
        recentMinutes={[{ ...minutes[0], nextSessionDate: undefined }]}
        allAttendees={attendees}
        onToggleActionItem={onToggleActionItem}
        onAddActionItem={vi.fn()}
        onSelectMinute={onSelectMinute}
        onOpenExport={vi.fn()}
        onNewMinute={vi.fn()}
        onNavigate={vi.fn()}
        userProfile={userProfile}
        now={now}
        onDismissAlert={onDismissAlert}
      />
    );

    expect(screen.getByText(/No hay alertas activas en esta categoría/i)).toBeInTheDocument();
  });

  it('opens TopAppBar user profile menu safely when organizations=[] and currentOrganization=undefined and skips whitespace logoUrl', () => {
    const { container, rerender } = render(
      <TopAppBar
        searchQuery=""
        onSearchChange={vi.fn()}
        minutes={minutes}
        onSelectMinute={vi.fn()}
        currentView="dashboard"
        onNavigate={vi.fn()}
        userProfile={userProfile}
        organizations={[]}
        currentOrganization={undefined}
        alerts={[]}
        now={now}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Abrir menú de usuario/i }));
    expect(screen.getByText('Fundación Horizonte')).toBeInTheDocument();

    // Also verifies PactaCloud fallback when organizationName is empty
    rerender(
      <TopAppBar
        searchQuery=""
        onSearchChange={vi.fn()}
        minutes={minutes}
        onSelectMinute={vi.fn()}
        currentView="dashboard"
        onNavigate={vi.fn()}
        userProfile={{ ...userProfile, organizationName: '' }}
        organizations={[]}
        currentOrganization={undefined}
        alerts={[]}
        now={now}
      />
    );
    expect(screen.getByText('PactaCloud')).toBeInTheDocument();

    // And whitespace logoUrl never renders <img> in selector or dropdown
    const whitespaceLogoOrg: Organization = {
      ...org,
      logoUrl: '   ',
    };
    rerender(
      <TopAppBar
        searchQuery=""
        onSearchChange={vi.fn()}
        minutes={minutes}
        onSelectMinute={vi.fn()}
        currentView="dashboard"
        onNavigate={vi.fn()}
        userProfile={{ ...userProfile, systemRole: 'superadmin', organizationName: '' }}
        organizations={[whitespaceLogoOrg]}
        currentOrganization={whitespaceLogoOrg}
        alerts={[]}
        now={now}
      />
    );

    expect(container.querySelectorAll('img')).toHaveLength(0);
    fireEvent.click(screen.getByTitle(/Cambiar de Establecimiento/i));
    expect(container.querySelectorAll('img')).toHaveLength(0);
  });

  it('renders DashboardView alert assignee without leading bullet when subtitle is absent and TopAppBar deduplicates duplicate session props', () => {
    const customAlerts: AppAlert[] = [
      {
        id: 'task-no-sub',
        category: 'overdue',
        severity: 'critical',
        title: 'Tarea sin subtítulo',
        dueAt: new Date(2026, 11, 1, 23, 59, 59, 999).toISOString(),
        targetType: 'task',
        targetId: 'act-overdue',
        assignee: attendees[0],
      },
    ];

    render(
      <DashboardView
        schedule={schedule}
        actionItems={actionItems}
        recentMinutes={minutes}
        allAttendees={attendees}
        onToggleActionItem={vi.fn()}
        onAddActionItem={vi.fn()}
        onSelectMinute={vi.fn()}
        onOpenExport={vi.fn()}
        onNewMinute={vi.fn()}
        onNavigate={vi.fn()}
        userProfile={userProfile}
        alerts={customAlerts}
        now={now}
      />
    );

    const subtitleEl = screen.getByText('Carlos Mendoza');
    expect(subtitleEl.textContent).toBe('Carlos Mendoza');

    // TopAppBar in standalone derived-alerts mode with duplicate minute & schedule IDs renders with zero duplicate-key console errors
    const dupMinutes: MeetingMinute[] = [
      minutes[0],
      { ...minutes[0], title: 'Comité Ejecutivo Mensual (duplicado)' },
    ];
    const dupSchedule: ScheduleItem[] = [
      schedule[0],
      { ...schedule[0], title: 'Sincronización Legal (duplicado)' },
    ];
    render(
      <TopAppBar
        searchQuery=""
        onSearchChange={vi.fn()}
        minutes={dupMinutes}
        onSelectMinute={vi.fn()}
        currentView="dashboard"
        onNavigate={vi.fn()}
        userProfile={userProfile}
        organizations={[org]}
        currentOrganization={org}
        actionItems={actionItems}
        schedule={dupSchedule}
        allAttendees={attendees}
        now={now}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Ver notificaciones/i }));
    expect(screen.getByTestId('notifications-badge')).toHaveTextContent('4');
  });
});

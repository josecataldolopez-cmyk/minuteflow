// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import {
  formatLocalDate,
  addLocalDays,
  makeOrganization,
  makeUserProfile,
  makeAttendee,
  makeActionItem,
  makeMinute,
  makeScheduleItem,
  seedAppLocalStorage,
  installDomSpies
} from './fixtures/mockFactory.mjs';

vi.mock('@/src/services/supabaseClient', () => ({
  isSupabaseConfigured: () => false,
  getSupabase: () => null,
  testSupabaseConnection: async () => ({ success: false, message: 'Demo mode' })
}));

describe('Tier 1 — UI & DOM Integration (R1–R4)', () => {
  let domSpies;

  beforeEach(() => {
    vi.clearAllMocks();
    domSpies = installDomSpies();
  });

  afterEach(() => {
    domSpies.restore();
    vi.unstubAllGlobals();
  });

  it('T1-R1-04: TopAppBar notification bell displays unread count, opens live alerts dropdown, and marks read', async () => {
    const today = new Date();
    const yesterday = formatLocalDate(addLocalDays(today, -1));
    const tomorrow = formatLocalDate(addLocalDays(today, 1));

    const org = makeOrganization();
    const attendee = makeAttendee();
    seedAppLocalStorage({
      organizations: [org],
      currentOrgId: org.id,
      userProfile: makeUserProfile({ organizationId: org.id, organizationName: org.name }),
      allAttendees: [attendee],
      minutes: [makeMinute({ organizationId: org.id, attendees: [attendee], nextSessionDate: undefined })],
      actionItems: [
        makeActionItem({
          id: 'act-bell-1',
          text: 'Entregar balance vencido',
          completed: false,
          dueDate: yesterday,
          assignedTo: attendee,
          organizationId: org.id
        }),
        makeActionItem({
          id: 'act-bell-2',
          text: 'Revisar minuta urgente',
          completed: false,
          dueDate: tomorrow,
          assignedTo: attendee,
          organizationId: org.id
        })
      ],
      directories: [{ id: 'dir-1', name: 'General', count: 1, organizationId: org.id }]
    });

    const { default: App } = await import('@/src/App');
    render(<App />);

    const bellBtn = await screen.findByRole('button', { name: /notificaciones/i });
    expect(bellBtn).toHaveAttribute('id', 'btn-notifications');
    expect(bellBtn.textContent).toMatch(/2/);

    fireEvent.click(bellBtn);

    const notifContainer = bellBtn.parentElement;
    const dropdownAlerts = await within(notifContainer).findAllByText(/Entregar balance vencido/i);
    expect(dropdownAlerts.length).toBeGreaterThan(0);
    expect(within(notifContainer).getAllByText(/Revisar minuta urgente/i).length).toBeGreaterThan(0);

    const markAllBtn = within(notifContainer).queryAllByRole('button', { name: /marcar.*le[ií]d/i })[0];
    if (markAllBtn) {
      fireEvent.click(markAllBtn);
    } else {
      const perItemMark = within(notifContainer).queryAllByRole('button', { name: /le[ií]d/i })[0];
      fireEvent.click(perItemMark || dropdownAlerts[0]);
    }

    await waitFor(() => {
      expect(bellBtn).toBeInTheDocument();
      expect(bellBtn.textContent || '').not.toContain('2');
    });
    domSpies.assertNoConsoleErrors();
  });

  it('T1-R1-05: DashboardView renders real-time alerts panel across all 3 categories and updates on completion', async () => {
    const today = new Date();
    const yesterday = formatLocalDate(addLocalDays(today, -1));
    const tomorrow = formatLocalDate(addLocalDays(today, 1));
    const inTwoDays = formatLocalDate(addLocalDays(today, 2));

    const org = makeOrganization();
    const attendee = makeAttendee();
    seedAppLocalStorage({
      organizations: [org],
      currentOrgId: org.id,
      userProfile: makeUserProfile({ organizationId: org.id, organizationName: org.name }),
      allAttendees: [attendee],
      minutes: [
        makeMinute({
          id: 'min-dash-1',
          title: 'Directorio Extraordinario',
          nextSessionDate: inTwoDays,
          organizationId: org.id,
          attendees: [attendee]
        })
      ],
      actionItems: [
        makeActionItem({
          id: 'act-dash-over',
          text: 'Tarea crítica atrasada',
          completed: false,
          dueDate: yesterday,
          assignedTo: attendee,
          organizationId: org.id
        }),
        makeActionItem({
          id: 'act-dash-soon',
          text: 'Tarea por vencer pronto',
          completed: false,
          dueDate: tomorrow,
          assignedTo: attendee,
          organizationId: org.id
        })
      ],
      directories: [{ id: 'dir-1', name: 'General', count: 1, organizationId: org.id }]
    });

    const { default: App } = await import('@/src/App');
    render(<App />);

    expect(await screen.findByText(/Alertas en Tiempo Real|Alertas Activas|Centro de Alertas/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Tarea crítica atrasada/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Tarea por vencer pronto/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Directorio Extraordinario/i).length).toBeGreaterThan(0);

    const overdueCheckbox = screen.getByLabelText(/Marcar tarea Tarea crítica atrasada como completada/i);
    fireEvent.click(overdueCheckbox);

    await waitFor(() => {
      const bellBtn = document.getElementById('btn-notifications');
      expect(bellBtn).not.toBeNull();
      expect(bellBtn.textContent || '').not.toContain('3');
    });
    domSpies.assertNoConsoleErrors();
  });

  it('T1-R2-05: ExportShareModal Email channel sends via /api/notify (200) and falls back to mailto: on 503', async () => {
    const { ExportShareModal } = await import('@/src/components/ExportShareModal');
    const org = makeOrganization();
    const minute = makeMinute({
      title: 'Acta Comité Q4',
      organizationId: org.id,
      attendees: [
        makeAttendee({ id: 'a1', name: 'Ana Silva', email: 'ana@redq.cl' }),
        makeAttendee({ id: 'a2', name: 'Luis Mora', email: 'luis@redq.cl' })
      ]
    });

    const fetch200 = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, provider: 'resend', messageId: 're_ui_1', recipientsCount: 2 })
    });
    vi.stubGlobal('fetch', fetch200);

    const onExportSuccess = vi.fn();
    const onClose = vi.fn();

    const { unmount } = render(
      <ExportShareModal
        minute={minute}
        isOpen={true}
        onClose={onClose}
        onExportSuccess={onExportSuccess}
        currentOrganization={org}
        directories={[]}
      />
    );

    fireEvent.click(screen.getByText(/Correo Institucional/i));
    fireEvent.click(screen.getByRole('button', { name: /Enviar Notificación/i }));

    await waitFor(() => {
      expect(fetch200).toHaveBeenCalledTimes(1);
    });
    const [url200, init200] = fetch200.mock.calls[0];
    expect(String(url200)).toContain('/api/notify');
    const body200 = JSON.parse(init200.body);
    expect(body200.to).toEqual(expect.arrayContaining(['ana@redq.cl', 'luis@redq.cl']));

    unmount();

    // Now test 503 -> mailto: fallback in a clean modal instance
    const fetch503 = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ ok: false, configured: false, fallback: 'mailto', error: 'Sin credenciales' })
    });
    vi.stubGlobal('fetch', fetch503);

    render(
      <ExportShareModal
        minute={minute}
        isOpen={true}
        onClose={onClose}
        onExportSuccess={onExportSuccess}
        currentOrganization={org}
        directories={[]}
      />
    );

    fireEvent.click(screen.getByText(/Correo Institucional/i));
    fireEvent.click(screen.getByRole('button', { name: /Enviar Notificación/i }));

    await waitFor(() => {
      expect(fetch503).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      const mailtoAnchor = document.querySelector('a[href^="mailto:"]');
      const capturedMailtos = domSpies.getMailtoUrls();
      if (capturedMailtos.length === 0 && mailtoAnchor) {
        fireEvent.click(mailtoAnchor);
      }
      const allMailtos = [
        ...domSpies.getMailtoUrls(),
        ...(mailtoAnchor ? [mailtoAnchor.getAttribute('href') || ''] : [])
      ];
      expect(allMailtos.length).toBeGreaterThan(0);
      expect(allMailtos[0]).toContain('ana@redq.cl');
      expect(allMailtos[0]).toContain(encodeURIComponent('Acta Comité Q4'));
      expect(allMailtos[0]).not.toMatch(/\+/);
    });

    domSpies.assertNoConsoleErrors();
  });

  it('T1-R3-04: ExportShareModal WhatsApp channel opens real wa.me URL with encoded minute details', async () => {
    const { ExportShareModal } = await import('@/src/components/ExportShareModal');
    const org = makeOrganization();
    const minute = makeMinute({
      title: 'Comité Operativo',
      organizationId: org.id,
      attendees: [makeAttendee({ phone: '+56 9 8765 4321' })],
      actionItems: [
        makeActionItem({
          text: 'Publicar protocolo interno',
          dueDate: '2026-12-10',
          assignedTo: makeAttendee({ name: 'Elena Vance', phone: '+56 9 8765 4321' })
        })
      ]
    });

    render(
      <ExportShareModal
        minute={minute}
        isOpen={true}
        onClose={vi.fn()}
        onExportSuccess={vi.fn()}
        currentOrganization={org}
        directories={[]}
      />
    );

    fireEvent.click(screen.getByText(/WhatsApp Business/i));
    fireEvent.click(screen.getByRole('button', { name: /Enviar Notificación/i }));

    await waitFor(() => {
      const waUrls = domSpies.getWhatsAppUrls();
      expect(waUrls.length).toBeGreaterThan(0);
      const parsed = new URL(waUrls[0]);
      expect(parsed.origin).toBe('https://wa.me');
      const text = parsed.searchParams.get('text') || '';
      expect(text).toContain('Comité Operativo');
      expect(text).toContain('Publicar protocolo interno');
    });

    domSpies.assertNoConsoleErrors();
  });

  it('T1-R3-05: DirectoryManagementTab and ContactPickerModal persist Attendee phone on create and edit', async () => {
    const { DirectoryManagementTab } = await import('@/src/components/settings/DirectoryManagementTab');
    const { ContactPickerModal } = await import('@/src/components/ContactPickerModal');

    const onCreateContact = vi.fn();
    const onUpdateContact = vi.fn();
    const initialContact = makeAttendee({ id: 'att-dir-1', name: 'Carlos Ruiz', email: 'carlos@redq.cl', phone: '' });

    const { unmount } = render(
      <DirectoryManagementTab
        allAttendees={[initialContact]}
        onCreateContact={onCreateContact}
        onUpdateContact={onUpdateContact}
        onDeleteContact={vi.fn()}
        onShowToast={vi.fn()}
        orgName="REDQ"
      />
    );

    // Create new member with phone
    fireEvent.click(screen.getByRole('button', { name: /Agregar Miembro/i }));
    const addSubmitBtn = screen.getByRole('button', { name: /Guardar Miembro/i });
    const addForm = addSubmitBtn.closest('form');
    expect(addForm).not.toBeNull();
    fireEvent.change(within(addForm).getByPlaceholderText(/Nombre y Apellidos/i), { target: { value: 'Sofía Méndez' } });
    fireEvent.change(within(addForm).getByPlaceholderText(/correo@institucion\.cl/i), { target: { value: 'sofia@redq.cl' } });
    const phoneInput = within(addForm).getByPlaceholderText(/tel[eé]fono|whatsapp|celular|\+56/i);
    fireEvent.change(phoneInput, { target: { value: '+56 9 5555 4444' } });
    fireEvent.click(addSubmitBtn);

    expect(onCreateContact).toHaveBeenCalledTimes(1);
    expect(onCreateContact.mock.calls[0][0]).toMatchObject({
      name: 'Sofía Méndez',
      email: 'sofia@redq.cl',
      phone: '+56 9 5555 4444'
    });

    // Edit existing member phone
    fireEvent.click(screen.getByRole('button', { name: /Editar Carlos Ruiz/i }));
    let editDialog = screen.getByText(/Editar Datos del Integrante/i).parentElement;
    while (editDialog && !editDialog.querySelector('form')) {
      editDialog = editDialog.parentElement;
    }
    const editPhoneInput = within(editDialog).getByPlaceholderText(/tel[eé]fono|whatsapp|celular|\+56/i);
    fireEvent.change(editPhoneInput, { target: { value: '+56 9 2222 3333' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: /Guardar Cambios/i }));

    expect(onUpdateContact).toHaveBeenCalledTimes(1);
    expect(onUpdateContact.mock.calls[0][0].phone).toBe('+56 9 2222 3333');

    unmount();

    // Also verify ContactPickerModal create form supports phone
    const onPickerCreate = vi.fn();
    render(
      <ContactPickerModal
        isOpen={true}
        onClose={vi.fn()}
        currentAttendees={[]}
        allContacts={[initialContact]}
        onToggleAttendee={vi.fn()}
        onCreateContact={onPickerCreate}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /\+ Nuevo Asistente/i }));
    const createBtn = screen.getByRole('button', { name: /Guardar e Incluir en el Acta/i });
    const createForm = createBtn.closest('form');
    expect(createForm).not.toBeNull();
    const pickerName = within(createForm).getByPlaceholderText(/Lic\.\s*Carlos\s*Mendoza/i);
    fireEvent.change(pickerName, { target: { value: 'Pedro Gómez' } });
    const pickerPhone = within(createForm).getByPlaceholderText(/tel[eé]fono|whatsapp|celular|\+56/i);
    fireEvent.change(pickerPhone, { target: { value: '+56 9 4444 1111' } });
    fireEvent.click(createBtn);

    expect(onPickerCreate).toHaveBeenCalledTimes(1);
    expect(onPickerCreate.mock.calls[0][0].phone).toBe('+56 9 4444 1111');

    domSpies.assertNoConsoleErrors();
  });

  it('T1-R4-05: ExportShareModal opens Google Calendar URL and downloads RFC 5545 .ics Blob', async () => {
    const { ExportShareModal } = await import('@/src/components/ExportShareModal');
    const org = makeOrganization();
    const minute = makeMinute({
      title: 'Sesión Anual',
      nextSessionDate: '2026-12-18',
      time: '03:00 PM',
      location: 'Auditorio Central',
      attendees: [makeAttendee({ email: 'elena.v@redq.cl' })]
    });

    render(
      <ExportShareModal
        minute={minute}
        isOpen={true}
        onClose={vi.fn()}
        onExportSuccess={vi.fn()}
        currentOrganization={org}
        directories={[]}
      />
    );

    fireEvent.click(screen.getByText(/Google Calendar & iCal/i));
    fireEvent.click(screen.getByRole('button', { name: /Abrir y Agendar en Google Calendar/i }));

    const calendarUrls = domSpies.getCalendarUrls();
    expect(calendarUrls).toHaveLength(1);
    const parsedCal = new URL(calendarUrls[0]);
    expect(parsedCal.searchParams.get('dates')).toBe('20261218T150000/20261218T160000');

    fireEvent.click(screen.getByRole('button', { name: /Descargar archivo \.ics/i }));

    const icsFiles = await domSpies.getDownloadedIcsTexts();
    expect(icsFiles).toHaveLength(1);
    expect(icsFiles[0].type).toContain('text/calendar');
    expect(icsFiles[0].filename).toMatch(/\.ics$/);
    expect(icsFiles[0].text).toContain('BEGIN:VCALENDAR');
    expect(icsFiles[0].text).toContain('DTSTART:20261218T150000');
    expect(icsFiles[0].text).toContain('END:VCALENDAR');

    domSpies.assertNoConsoleErrors();
  });
});

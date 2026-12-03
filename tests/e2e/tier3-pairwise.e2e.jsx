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
  seedAppLocalStorage,
  installDomSpies
} from './fixtures/mockFactory.mjs';

vi.mock('@/src/services/supabaseClient', () => ({
  isSupabaseConfigured: () => false,
  getSupabase: () => null,
  testSupabaseConnection: async () => ({ success: false, message: 'Demo mode' })
}));

function findActionButtonNearText(textRegex, btnRegex) {
  const matches = screen.getAllByText(textRegex);
  for (const el of matches) {
    let container = el.parentElement;
    for (let depth = 0; depth < 6 && container; depth += 1) {
      const btn = within(container).queryAllByRole('button', { name: btnRegex })[0] || null;
      if (btn) return btn;
      const titledButtons = container.querySelectorAll('button[title], button[aria-label]');
      for (const candidate of titledButtons) {
        const label = `${candidate.getAttribute('title') || ''} ${candidate.getAttribute('aria-label') || ''}`;
        if (btnRegex.test(label)) return candidate;
      }
      container = container.parentElement;
    }
  }
  return screen.queryByRole('button', { name: btnRegex });
}

describe('Tier 3 — Cross-Feature Pairwise Combinations (R1–R4)', () => {
  let domSpies;

  beforeEach(() => {
    vi.clearAllMocks();
    domSpies = installDomSpies();
  });

  afterEach(() => {
    domSpies.restore();
    vi.unstubAllGlobals();
  });

  it('T3-01 (R1 <-> R2): Overdue alert in Dashboard triggers /api/notify and falls back to mailto: on 503', async () => {
    const yesterday = formatLocalDate(addLocalDays(new Date(), -1));
    const org = makeOrganization();
    const attendee = makeAttendee({ id: 'att-p1', name: 'Elena Vance', email: 'elena.v@redq.cl' });

    seedAppLocalStorage({
      organizations: [org],
      currentOrgId: org.id,
      userProfile: makeUserProfile({ organizationId: org.id, organizationName: org.name }),
      allAttendees: [attendee],
      minutes: [],
      actionItems: [
        makeActionItem({
          id: 'act-pair-1',
          text: 'Regularizar contrato vencido',
          completed: false,
          dueDate: yesterday,
          assignedTo: attendee,
          organizationId: org.id
        })
      ],
      directories: [{ id: 'dir-1', name: 'General', count: 0, organizationId: org.id }]
    });

    const fetch503 = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ ok: false, configured: false, fallback: 'mailto', error: 'Sin servidor SMTP' })
    });
    vi.stubGlobal('fetch', fetch503);

    const { default: App } = await import('@/src/App');
    render(<App />);

    expect((await screen.findAllByText(/Regularizar contrato vencido/i)).length).toBeGreaterThan(0);

    const emailBtn = findActionButtonNearText(/Regularizar contrato vencido/i, /correo|email|enviar.*aviso/i);
    expect(emailBtn).not.toBeNull();
    fireEvent.click(emailBtn);

    await waitFor(() => {
      expect(fetch503).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      const mailtoAnchor = document.querySelector('a[href^="mailto:"]');
      if (domSpies.getMailtoUrls().length === 0 && mailtoAnchor) {
        fireEvent.click(mailtoAnchor);
      }
      const mailtos = [
        ...domSpies.getMailtoUrls(),
        ...(mailtoAnchor ? [mailtoAnchor.getAttribute('href') || ''] : [])
      ];
      expect(mailtos.length).toBeGreaterThan(0);
      expect(mailtos[0]).toContain('elena.v@redq.cl');
      expect(decodeURIComponent(mailtos[0])).toContain('Regularizar contrato vencido');
    });

    domSpies.assertNoConsoleErrors();
  });

  it('T3-02 (R1 <-> R3): Due-soon (<=48h) alert triggers WhatsApp quick alert with normalized phone', async () => {
    const tomorrow = formatLocalDate(addLocalDays(new Date(), 1));
    const org = makeOrganization();
    const attendee = makeAttendee({ id: 'att-p2', name: 'Miguel Torres', phone: '+56 9 8765-4321' });

    seedAppLocalStorage({
      organizations: [org],
      currentOrgId: org.id,
      userProfile: makeUserProfile({ organizationId: org.id, organizationName: org.name }),
      allAttendees: [attendee],
      minutes: [],
      actionItems: [
        makeActionItem({
          id: 'act-pair-2',
          text: 'Revisar arquitectura cloud',
          completed: false,
          dueDate: tomorrow,
          assignedTo: attendee,
          organizationId: org.id
        })
      ],
      directories: [{ id: 'dir-1', name: 'General', count: 0, organizationId: org.id }]
    });

    const { default: App } = await import('@/src/App');
    render(<App />);

    expect((await screen.findAllByText(/Revisar arquitectura cloud/i)).length).toBeGreaterThan(0);

    const waBtn = findActionButtonNearText(/Revisar arquitectura cloud/i, /whatsapp/i);
    expect(waBtn).not.toBeNull();
    fireEvent.click(waBtn);

    await waitFor(() => {
      const waUrls = domSpies.getWhatsAppUrls();
      expect(waUrls.length).toBeGreaterThan(0);
      const parsed = new URL(waUrls[0]);
      expect(parsed.pathname).toBe('/56987654321');
      expect(parsed.searchParams.get('text')).toContain('Revisar arquitectura cloud');
    });

    domSpies.assertNoConsoleErrors();
  });

  it('T3-03 (R1 <-> R4): Upcoming session alert triggers Google Calendar URL & .ics matching session metadata', async () => {
    const inTwoDays = formatLocalDate(addLocalDays(new Date(), 2));
    const org = makeOrganization();
    const attendee = makeAttendee({ id: 'att-p3', email: 'jose.cataldo@redq.cl' });

    seedAppLocalStorage({
      organizations: [org],
      currentOrgId: org.id,
      userProfile: makeUserProfile({ organizationId: org.id, organizationName: org.name }),
      allAttendees: [attendee],
      minutes: [
        makeMinute({
          id: 'min-pair-3',
          title: 'Directorio Estratégico Q4',
          nextSessionDate: inTwoDays,
          time: '04:00 PM',
          location: 'Sala Ejecutiva Norte',
          attendees: [attendee],
          organizationId: org.id
        })
      ],
      actionItems: [],
      directories: [{ id: 'dir-1', name: 'General', count: 1, organizationId: org.id }]
    });

    const { default: App } = await import('@/src/App');
    render(<App />);

    expect((await screen.findAllByText(/Directorio Estratégico Q4/i)).length).toBeGreaterThan(0);

    const gcalBtn = findActionButtonNearText(/Directorio Estratégico Q4/i, /google calendar|agendar/i);
    expect(gcalBtn).not.toBeNull();
    fireEvent.click(gcalBtn);

    const calUrls = domSpies.getCalendarUrls();
    expect(calUrls.length).toBeGreaterThan(0);
    const parsedCal = new URL(calUrls[0]);
    const compactDate = inTwoDays.replace(/-/g, '');
    expect(parsedCal.searchParams.get('dates')).toBe(`${compactDate}T160000/${compactDate}T170000`);
    expect(parsedCal.searchParams.get('location')).toBe('Sala Ejecutiva Norte');

    const icsBtn = findActionButtonNearText(/Directorio Estratégico Q4/i, /\.ics|ical/i);
    expect(icsBtn).not.toBeNull();
    fireEvent.click(icsBtn);
    const icsFiles = await domSpies.getDownloadedIcsTexts();
    expect(icsFiles.length).toBeGreaterThan(0);
    expect(icsFiles[0].text).toContain(`DTSTART:${compactDate}T160000`);
    expect(icsFiles[0].text).toContain('LOCATION:Sala Ejecutiva Norte');

    domSpies.assertNoConsoleErrors();
  });

  it('T3-04 (R2 <-> R3): ExportShareModal distributes same minute via Email (200) and WhatsApp', async () => {
    const { ExportShareModal } = await import('@/src/components/ExportShareModal');
    const org = makeOrganization();
    const minute = makeMinute({
      title: 'Comité de Seguridad',
      attendees: [
        makeAttendee({ id: 'a1', name: 'Elena Vance', email: 'elena.v@redq.cl', phone: '+56 9 1111 2222' }),
        makeAttendee({ id: 'a2', name: 'David Chen', email: 'david.c@redq.cl', phone: '+56 9 3333 4444' })
      ],
      actionItems: [
        makeActionItem({ text: 'Activar MFA obligatorio', dueDate: '2026-12-10' })
      ]
    });

    const fetch200 = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, provider: 'resend', messageId: 're_pair_4', recipientsCount: 2 })
    });
    vi.stubGlobal('fetch', fetch200);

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

    // Send Email
    fireEvent.click(screen.getByText(/Correo Institucional/i));
    fireEvent.click(screen.getByRole('button', { name: /Enviar Notificación/i }));
    await waitFor(() => expect(fetch200).toHaveBeenCalledTimes(1));
    const emailPayload = JSON.parse(fetch200.mock.calls[0][1].body);
    expect(emailPayload.to).toEqual(expect.arrayContaining(['elena.v@redq.cl', 'david.c@redq.cl']));
    expect(emailPayload.text).toContain('Activar MFA obligatorio');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Enviar Notificación/i })).toBeEnabled();
    });

    // Send WhatsApp
    fireEvent.click(screen.getByText(/WhatsApp Business/i));
    fireEvent.click(screen.getByRole('button', { name: /Enviar Notificación/i }));
    await waitFor(() => {
      const waUrls = domSpies.getWhatsAppUrls();
      expect(waUrls.length).toBeGreaterThan(0);
      const text = new URL(waUrls[0]).searchParams.get('text') || '';
      expect(text).toContain('Comité de Seguridad');
      expect(text).toContain('Activar MFA obligatorio');
    });

    domSpies.assertNoConsoleErrors();
  });

  it('T3-05 (R2 <-> R4): Minute convocation Email and .ics/Google Calendar share identical attendees & session date', async () => {
    const { ExportShareModal } = await import('@/src/components/ExportShareModal');
    const org = makeOrganization();
    const minute = makeMinute({
      title: 'Convocatoria Anual',
      nextSessionDate: '2026-12-20',
      time: '09:30 AM',
      location: 'Sala Directorio',
      attendees: [
        makeAttendee({ id: 'a1', email: 'jose.cataldo@redq.cl' }),
        makeAttendee({ id: 'a2', email: 'raquel.s@redq.cl' })
      ]
    });

    const fetch200 = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, provider: 'smtp', recipientsCount: 2 })
    });
    vi.stubGlobal('fetch', fetch200);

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

    // Email convocation
    fireEvent.click(screen.getByText(/Correo Institucional/i));
    fireEvent.click(screen.getByRole('button', { name: /Enviar Notificación/i }));
    await waitFor(() => expect(fetch200).toHaveBeenCalledTimes(1));
    const emailPayload = JSON.parse(fetch200.mock.calls[0][1].body);
    expect(emailPayload.to).toEqual(expect.arrayContaining(['jose.cataldo@redq.cl', 'raquel.s@redq.cl']));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Enviar Notificación/i })).toBeEnabled();
    });

    // Calendar .ics + URL
    fireEvent.click(screen.getByText(/Google Calendar & iCal/i));
    fireEvent.click(screen.getByRole('button', { name: /Abrir y Agendar en Google Calendar/i }));
    fireEvent.click(screen.getByRole('button', { name: /Descargar archivo \.ics/i }));

    const calUrls = domSpies.getCalendarUrls();
    expect(calUrls).toHaveLength(1);
    const addParam = new URL(calUrls[0]).searchParams.get('add') || '';
    expect(addParam).toContain('jose.cataldo@redq.cl');
    expect(addParam).toContain('raquel.s@redq.cl');

    const icsFiles = await domSpies.getDownloadedIcsTexts();
    expect(icsFiles).toHaveLength(1);
    expect(icsFiles[0].text).toContain('mailto:jose.cataldo@redq.cl');
    expect(icsFiles[0].text).toContain('mailto:raquel.s@redq.cl');
    expect(icsFiles[0].text).toContain('DTSTART:20261220T093000');

    domSpies.assertNoConsoleErrors();
  });

  it('T3-06 (R3 <-> R4): DashboardCalendar triggers task WhatsApp alert and task .ics download with DUE', async () => {
    const todayStr = formatLocalDate(new Date());
    const { DashboardCalendar } = await import('@/src/components/DashboardCalendar');
    const attendee = makeAttendee({ name: 'Miguel Torres', phone: '+56 9 2233 4455', email: 'miguel.t@redq.cl' });
    const task = makeActionItem({
      id: 'act-cal-pair',
      text: 'Auditar logs de acceso',
      dueDate: todayStr,
      assignedTo: attendee
    });

    render(
      <DashboardCalendar
        actionItems={[task]}
        schedule={[]}
        minutes={[]}
        allAttendees={[attendee]}
        onToggleActionItem={vi.fn()}
        onAddActionItem={vi.fn()}
        onSelectMinute={vi.fn()}
        onNewMinute={vi.fn()}
      />
    );

    expect((await screen.findAllByText(/Auditar logs de acceso/i)).length).toBeGreaterThan(0);

    const waBtn = findActionButtonNearText(/Auditar logs de acceso/i, /whatsapp/i);
    expect(waBtn).not.toBeNull();
    fireEvent.click(waBtn);

    const waUrls = domSpies.getWhatsAppUrls();
    expect(waUrls.length).toBeGreaterThan(0);
    expect(new URL(waUrls[0]).pathname).toBe('/56922334455');

    const icsBtn = findActionButtonNearText(/Auditar logs de acceso/i, /\.ics|ical/i);
    expect(icsBtn).not.toBeNull();
    fireEvent.click(icsBtn);

    const icsFiles = await domSpies.getDownloadedIcsTexts();
    expect(icsFiles.length).toBeGreaterThan(0);
    const compactToday = todayStr.replace(/-/g, '');
    expect(icsFiles[0].text).toMatch(new RegExp(`DUE[:;].*${compactToday}`));

    domSpies.assertNoConsoleErrors();
  });
});

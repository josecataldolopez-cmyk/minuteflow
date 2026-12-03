// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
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

describe('Tier 2 — UI Boundary & Multi-Tenant Isolation Tests', () => {
  let domSpies;

  beforeEach(() => {
    vi.clearAllMocks();
    domSpies = installDomSpies();
  });

  afterEach(() => {
    vi.useRealTimers();
    domSpies.restore();
    vi.unstubAllGlobals();
  });

  it('T2-R1-04: live periodic clock tick transitions a task from due_soon_48h to overdue in the DOM', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Set clock 30s before end of local day 2026-12-02
    const initialNow = new Date(2026, 11, 2, 23, 59, 30, 0);
    vi.setSystemTime(initialNow);

    const org = makeOrganization();
    const attendee = makeAttendee();
    seedAppLocalStorage({
      organizations: [org],
      currentOrgId: org.id,
      userProfile: makeUserProfile({ organizationId: org.id, organizationName: org.name }),
      allAttendees: [attendee],
      minutes: [],
      actionItems: [
        makeActionItem({
          id: 'act-tick-1',
          text: 'Cierre de acta medianoche',
          completed: false,
          dueDate: '2026-12-02',
          assignedTo: attendee,
          organizationId: org.id
        })
      ],
      directories: [{ id: 'dir-1', name: 'General', count: 0, organizationId: org.id }]
    });

    const { default: App } = await import('@/src/App');
    render(<App />);

    // Initially due_soon_48h (not overdue yet)
    expect((await screen.findAllByText(/Cierre de acta medianoche/i)).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/^Vencida$/i)).toHaveLength(0);

    // Advance clock past midnight and past 60s tick interval
    await act(async () => {
      await vi.advanceTimersByTimeAsync(65_000);
    });

    await waitFor(() => {
      expect(screen.getAllByText(/^Vencida$/i).length).toBeGreaterThan(0);
    });

    domSpies.assertNoConsoleErrors();
  });

  it('T2-R1-05: multi-tenant org switch clears previous org alerts from TopAppBar and DashboardView', async () => {
    const yesterday = formatLocalDate(addLocalDays(new Date(), -1));

    const orgRedq = makeOrganization({ id: 'org-redq', name: 'REDQ Consultores y Tecnología', code: 'REDQ-CORP' });
    const orgColegio = makeOrganization({ id: 'org-colegio', name: 'Colegio San Ignacio El Bosque', code: 'CSANIGNACIO' });
    const attRedq = makeAttendee({ id: 'att-r1', organizationId: orgRedq.id });
    const attColegio = makeAttendee({ id: 'att-c1', name: 'Padre Gonzalo', email: 'rectoria@sanignacio.cl', organizationId: orgColegio.id });

    seedAppLocalStorage({
      organizations: [orgRedq, orgColegio],
      currentOrgId: orgRedq.id,
      userProfile: makeUserProfile({
        systemRole: 'superadmin',
        organizationId: orgRedq.id,
        organizationName: orgRedq.name
      }),
      allAttendees: [attRedq, attColegio],
      minutes: [makeMinute({ id: 'min-r1', organizationId: orgRedq.id, attendees: [attRedq], nextSessionDate: undefined })],
      actionItems: [
        makeActionItem({
          id: 'act-redq-secret',
          text: 'Auditoría confidencial REDQ',
          completed: false,
          dueDate: yesterday,
          assignedTo: attRedq,
          organizationId: orgRedq.id
        })
      ],
      directories: [
        { id: 'dir-r1', name: 'General REDQ', count: 1, organizationId: orgRedq.id },
        { id: 'dir-c1', name: 'Rectoría', count: 0, organizationId: orgColegio.id }
      ]
    });

    const { default: App } = await import('@/src/App');
    render(<App />);

    expect((await screen.findAllByText(/Auditoría confidencial REDQ/i)).length).toBeGreaterThan(0);
    const bellBtn = document.getElementById('btn-notifications');
    expect(bellBtn?.textContent).toMatch(/1/);

    // Switch organization to Colegio San Ignacio
    const switcherBtn = screen.getByTitle(/Cambiar de Establecimiento/i);
    fireEvent.click(switcherBtn);
    const { within } = await import('@testing-library/react');
    fireEvent.click(await within(switcherBtn.parentElement).findByText(/Colegio San Ignacio El Bosque/i));

    await waitFor(() => {
      expect(screen.queryAllByText(/Auditoría confidencial REDQ/i)).toHaveLength(0);
      const updatedBell = document.getElementById('btn-notifications');
      expect(updatedBell).not.toBeNull();
      expect(updatedBell.textContent || '').not.toContain('1');
    });

    domSpies.assertNoConsoleErrors();
  });
});

import { vi } from 'vitest';

/**
 * Formats a Date into local calendar YYYY-MM-DD (never UTC ISO slice, avoiding timezone drift).
 * @param {Date} date
 * @returns {string}
 */
export function formatLocalDate(date) {
  const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Returns a new Date offset by whole days in local calendar time.
 * @param {Date} base
 * @param {number} days
 * @returns {Date}
 */
export function addLocalDays(base, days) {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, base.getHours(), base.getMinutes(), base.getSeconds(), base.getMilliseconds());
}

/**
 * Factory for Organization objects.
 * @param {Record<string, any>} overrides
 */
export function makeOrganization(overrides = {}) {
  return {
    id: 'org-redq',
    name: 'REDQ Consultores y Tecnología',
    code: 'REDQ-CORP',
    taxId: '76.890.123-K',
    domain: 'redq.cl',
    driveAccount: 'jose.cataldo@redq.cl',
    plan: 'Enterprise Multi-Tenant',
    primaryColor: '#4f46e5',
    ...overrides
  };
}

/**
 * Factory for UserProfile objects.
 * @param {Record<string, any>} overrides
 */
export function makeUserProfile(overrides = {}) {
  return {
    id: 'user-primary',
    name: 'José Cataldo',
    role: 'Administrador Corporativo',
    systemRole: 'admin',
    email: 'jose.cataldo@redq.cl',
    department: 'Dirección General de Operaciones',
    avatarUrl: 'https://example.com/avatar-jose.png',
    organizationId: 'org-redq',
    organizationName: 'REDQ Consultores y Tecnología',
    ...overrides
  };
}

/**
 * Factory for Attendee objects (including phone).
 * @param {Record<string, any>} overrides
 */
export function makeAttendee(overrides = {}) {
  return {
    id: 'att-1',
    name: 'Elena Vance',
    role: 'Directora de Transformación Digital',
    email: 'elena.v@redq.cl',
    phone: '+56 9 8765 4321',
    avatarUrl: 'https://example.com/avatar-elena.png',
    organizationId: 'org-redq',
    ...overrides
  };
}

/**
 * Factory for ActionItem objects.
 * @param {Record<string, any>} overrides
 */
export function makeActionItem(overrides = {}) {
  return {
    id: 'act-1',
    text: 'Revisar contratos de proveedores',
    completed: false,
    dueDate: '2026-12-03',
    priority: 'High',
    sourceMinuteTitle: 'Comité Ejecutivo Q4',
    sourceMinuteId: 'min-1',
    assignedTo: makeAttendee(),
    organizationId: 'org-redq',
    ...overrides
  };
}

/**
 * Factory for MeetingMinute objects.
 * @param {Record<string, any>} overrides
 */
export function makeMinute(overrides = {}) {
  return {
    id: 'min-1',
    title: 'Comité de Auditoría y Gobernanza',
    directory: 'Comité de Ciberseguridad',
    date: '2026-12-02',
    formattedDate: '02 de diciembre, 2026',
    time: '10:00 AM',
    status: 'Aprobada',
    location: 'Sala de Directorio REDQ',
    objectives: 'Revisar cumplimiento de compromisos críticos y agenda ejecutiva.',
    pointsTreated: '• Revisión de alertas y seguimiento de compromisos.',
    keyDecisions: ['Aprobado el plan de seguimiento continuo.'],
    actionItems: [],
    attendees: [makeAttendee()],
    nextSessionDate: '2026-12-09',
    syncCalendar: false,
    organizationId: 'org-redq',
    ...overrides
  };
}

/**
 * Factory for ScheduleItem objects.
 * @param {Record<string, any>} overrides
 */
export function makeScheduleItem(overrides = {}) {
  return {
    id: 'sch-1',
    time: '01:30',
    ampm: 'PM',
    title: 'Sincronización de Arquitectura Cloud',
    participants: 'Miguel Torres, Elena Vance',
    platform: 'Sala de Conferencias 1',
    date: '2026-12-03',
    organizationId: 'org-redq',
    ...overrides
  };
}

/**
 * Creates a mock Node/Vercel serverless HTTP request object.
 * @param {{ method?: string; headers?: Record<string, string>; body?: any; ip?: string }} opts
 */
export function createMockReq(opts = {}) {
  const normalizedHeaders = {};
  for (const [k, v] of Object.entries(opts.headers || {})) {
    normalizedHeaders[k.toLowerCase()] = v;
  }
  return {
    method: opts.method || 'POST',
    headers: normalizedHeaders,
    body: opts.body,
    socket: { remoteAddress: opts.ip || '127.0.0.1' }
  };
}

/**
 * Creates a mock Node/Vercel serverless HTTP response object capturing status, headers, and JSON body.
 */
export function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    ended: false,
    setHeader(name, value) {
      res.headers[name.toLowerCase()] = value;
      return res;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      res.body = payload;
      res.ended = true;
      return res;
    },
    send(payload) {
      res.body = payload;
      res.ended = true;
      return res;
    },
    end(payload) {
      if (payload !== undefined) res.body = payload;
      res.ended = true;
      return res;
    }
  };
  return res;
}

/**
 * Reads text content from a Blob reliably across Node and jsdom.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
export async function readBlobText(blob) {
  if (!blob) return '';
  if (typeof blob.text === 'function') {
    return blob.text();
  }
  if (typeof Response !== 'undefined') {
    return new Response(blob).text();
  }
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Blob read failed'));
    reader.readAsText(blob);
  });
}

/**
 * Installs in-memory localStorage on globalThis and window (if present).
 */
export function installMemoryLocalStorage() {
  const store = new Map();
  const mockStorage = {
    getItem: (key) => (store.has(String(key)) ? store.get(String(key)) : null),
    setItem: (key, value) => {
      store.set(String(key), String(value));
    },
    removeItem: (key) => {
      store.delete(String(key));
    },
    clear: () => {
      store.clear();
    },
    key: (index) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    }
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true
  });
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true
    });
  }
  return { store, mockStorage };
}

/**
 * Seeds PactaCloud localStorage keys before mounting <App /> in Demo/offline mode.
 * @param {{
 *   organizations?: any[];
 *   currentOrgId?: string;
 *   userProfile?: any;
 *   minutes?: any[];
 *   actionItems?: any[];
 *   allAttendees?: any[];
 *   directories?: any[];
 * }} data
 */
export function seedAppLocalStorage(data = {}) {
  const { mockStorage } = installMemoryLocalStorage();
  mockStorage.setItem('minuteflow_version', 'v2_multitenant_redq_2026');
  if (data.organizations) {
    mockStorage.setItem('minuteflow_organizations', JSON.stringify(data.organizations));
  }
  if (data.currentOrgId) {
    mockStorage.setItem('minuteflow_current_org_id', data.currentOrgId);
  }
  if (data.userProfile) {
    mockStorage.setItem('minuteflow_user_profile', JSON.stringify(data.userProfile));
  }
  if (data.minutes) {
    mockStorage.setItem('minuteflow_minutes', JSON.stringify(data.minutes));
  }
  if (data.actionItems) {
    mockStorage.setItem('minuteflow_action_items', JSON.stringify(data.actionItems));
  }
  if (data.allAttendees) {
    mockStorage.setItem('minuteflow_attendees', JSON.stringify(data.allAttendees));
  }
  if (data.directories) {
    mockStorage.setItem('minuteflow_directories', JSON.stringify(data.directories));
  }
  return mockStorage;
}

/**
 * Installs browser spies for window.open, Blob/URL.createObjectURL, anchor clicks
 * (catching <a download> and mailto: without jsdom navigation errors), clipboard, and console.error.
 */
export function installDomSpies() {
  const openedUrls = [];
  const downloads = [];
  const anchorClicks = [];
  const consoleErrors = [];
  let blobCounter = 0;

  const originalOpen = window.open;
  const openSpy = vi.fn((url, target, features) => {
    openedUrls.push({ url: String(url || ''), target, features });
    return { closed: false, focus: vi.fn(), close: vi.fn() };
  });
  Object.defineProperty(window, 'open', {
    value: openSpy,
    configurable: true,
    writable: true
  });

  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const createObjectURLSpy = vi.fn((blob) => {
    blobCounter += 1;
    const objectUrl = `blob:pactacloud-test-${blobCounter}`;
    downloads.push({ blob, objectUrl, filename: null });
    return objectUrl;
  });
  const revokeObjectURLSpy = vi.fn();
  URL.createObjectURL = createObjectURLSpy;
  URL.revokeObjectURL = revokeObjectURLSpy;

  const originalAnchorClick = HTMLAnchorElement.prototype.click;
  const anchorClickSpy = vi.fn(function () {
    const href = this.getAttribute('href') || this.href || '';
    const download = this.getAttribute('download') || '';
    anchorClicks.push({ href, download });
    if (href.startsWith('blob:')) {
      const matched = downloads.find((d) => d.objectUrl === href);
      if (matched) matched.filename = download;
    }
  });
  HTMLAnchorElement.prototype.click = anchorClickSpy;

  if (!navigator.clipboard) {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true
    });
  } else {
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  }

  if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }

  const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...args) => {
    consoleErrors.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
  });

  return {
    openedUrls,
    downloads,
    anchorClicks,
    consoleErrors,
    openSpy,
    createObjectURLSpy,
    revokeObjectURLSpy,
    anchorClickSpy,
    consoleErrorSpy,
    getMailtoUrls() {
      const fromOpen = openedUrls.map((o) => o.url).filter((u) => u.startsWith('mailto:'));
      const fromAnchors = anchorClicks.map((a) => a.href).filter((u) => u.startsWith('mailto:'));
      return [...fromOpen, ...fromAnchors];
    },
    getWhatsAppUrls() {
      const fromOpen = openedUrls.map((o) => o.url).filter((u) => u.startsWith('https://wa.me'));
      const fromAnchors = anchorClicks.map((a) => a.href).filter((u) => u.startsWith('https://wa.me'));
      return [...fromOpen, ...fromAnchors];
    },
    getCalendarUrls() {
      const fromOpen = openedUrls.map((o) => o.url).filter((u) => u.includes('calendar.google.com/calendar/render'));
      const fromAnchors = anchorClicks.map((a) => a.href).filter((u) => u.includes('calendar.google.com/calendar/render'));
      return [...fromOpen, ...fromAnchors];
    },
    async getDownloadedIcsTexts() {
      const results = [];
      for (const d of downloads) {
        results.push({
          filename: d.filename,
          type: d.blob?.type || '',
          text: await readBlobText(d.blob)
        });
      }
      return results;
    },
    assertNoConsoleErrors() {
      if (consoleErrors.length > 0) {
        throw new Error(`Expected zero console.error calls, got ${consoleErrors.length}:\n${consoleErrors.join('\n')}`);
      }
    },
    restore() {
      Object.defineProperty(window, 'open', { value: originalOpen, configurable: true, writable: true });
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      HTMLAnchorElement.prototype.click = originalAnchorClick;
      consoleErrorSpy.mockRestore();
    }
  };
}

import { DEFAULT_APP_EDITION } from '../config/appEdition';

export type AppAuthScope = 'owner' | 'car_business';

export interface CarSeedMetadata {
  fileName: string;
  publishedAt: string;
  txCount: number;
  payeeCount: number;
  categoryCount: number;
  byteLength: number;
}

export interface AppAuthStatus {
  configured: boolean;
  envManaged: boolean;
  hasSeed?: boolean;
  seedMeta?: CarSeedMetadata | null;
}

export interface AuthSessionSnapshot {
  unlocked: boolean;
  envManaged: boolean;
  scope: AppAuthScope;
}

export interface StoredCarExtractSummary {
  id: string;
  createdAt: string;
  label: string;
  importedAt: string | null;
  summary: {
    newCount: number;
    modifiedCount: number;
    unchangedCount: number;
    totalCount: number;
  };
  payload: Record<string, unknown>;
}

export function isStandaloneCarEditionDefault(): boolean {
  return (
    DEFAULT_APP_EDITION === 'car_business' ||
    import.meta.env.VITE_APP_EDITION === 'car_business'
  );
}

export function isCarBusinessAppMode(): boolean {
  if (isStandaloneCarEditionDefault()) return true;
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  return (
    path === '/car-business' ||
    path.startsWith('/car-business/') ||
    params.get('app') === 'car-business' ||
    params.get('mode') === 'car-business'
  );
}

export function getActiveAppScope(): AppAuthScope {
  return isCarBusinessAppMode() ? 'car_business' : 'owner';
}

export const EDITION_CHANGE_EVENT = 'meridian-edition-change';

export function navigateAppEdition(edition: AppAuthScope): void {
  if (typeof window === 'undefined' || isStandaloneCarEditionDefault()) return;
  const targetPath = edition === 'car_business' ? '/car-business' : '/';
  if (window.location.pathname !== targetPath || window.location.search) {
    window.history.pushState({}, '', targetPath);
  }
  window.dispatchEvent(new Event(EDITION_CHANGE_EVENT));
}

const SESSION_STORAGE_TOKEN_KEY = 'meridian_ledger_session_token_v1';
const AUTH_BROADCAST_CHANNEL_NAME = 'meridian_ledger_auth_channel_v1';

type AuthBroadcastMessage =
  | { type: 'REQUEST_SESSION' }
  | { type: 'SESSION_SYNC'; token: string }
  | { type: 'SESSION_LOCKED' };

function readStoredSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.sessionStorage.getItem(SESSION_STORAGE_TOKEN_KEY);
    return val && val.includes('.') ? val : null;
  } catch {
    return null;
  }
}

function writeStoredSessionToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.sessionStorage.setItem(SESSION_STORAGE_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(SESSION_STORAGE_TOKEN_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

// Single unified session token held in JS memory + browser sessionStorage so page refreshes
// and same-session tabs stay unlocked while closing the browser or clicking Lock clears the session.
let inMemoryToken: string | null = readStoredSessionToken();
let inMemoryEnvManaged = false;

type SessionListener = (snap: AuthSessionSnapshot) => void;
const listeners = new Set<SessionListener>();

function notifyListeners(scope: AppAuthScope = getActiveAppScope()): void {
  const snap = getAuthSessionSnapshot(scope);
  for (const listener of listeners) {
    listener(snap);
  }
}

const authChannel: BroadcastChannel | null =
  typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function'
    ? new window.BroadcastChannel(AUTH_BROADCAST_CHANNEL_NAME)
    : null;

if (authChannel) {
  authChannel.onmessage = (event: MessageEvent<AuthBroadcastMessage>) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'REQUEST_SESSION') {
      if (inMemoryToken) {
        authChannel.postMessage({ type: 'SESSION_SYNC', token: inMemoryToken } satisfies AuthBroadcastMessage);
      }
    } else if (msg.type === 'SESSION_SYNC') {
      if (typeof msg.token === 'string' && msg.token.includes('.') && inMemoryToken !== msg.token) {
        inMemoryToken = msg.token;
        writeStoredSessionToken(msg.token);
        notifyListeners(getActiveAppScope());
      }
    } else if (msg.type === 'SESSION_LOCKED') {
      if (inMemoryToken !== null) {
        inMemoryToken = null;
        writeStoredSessionToken(null);
        notifyListeners(getActiveAppScope());
      }
    }
  };
  if (!inMemoryToken) {
    try {
      authChannel.postMessage({ type: 'REQUEST_SESSION' } satisfies AuthBroadcastMessage);
    } catch {
      // Ignore broadcast channel errors
    }
  }
}

function setSessionToken(token: string | null, broadcast = true): void {
  inMemoryToken = token;
  writeStoredSessionToken(token);
  if (broadcast && authChannel) {
    try {
      authChannel.postMessage(
        token
          ? ({ type: 'SESSION_SYNC', token } satisfies AuthBroadcastMessage)
          : ({ type: 'SESSION_LOCKED' } satisfies AuthBroadcastMessage)
      );
    } catch {
      // Ignore broadcast channel errors
    }
  }
}

export function subscribeAuthSession(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAuthSessionSnapshot(scope: AppAuthScope = getActiveAppScope()): AuthSessionSnapshot {
  return {
    unlocked: inMemoryToken !== null,
    envManaged: inMemoryEnvManaged,
    scope,
  };
}

export async function validateStoredSession(scope: AppAuthScope = getActiveAppScope()): Promise<boolean> {
  if (!inMemoryToken) return false;
  try {
    const res = await authFetch('/api/auth/verify', { cache: 'no-store' }, scope);
    if (!res.ok) return false;
    const data = (await res.json().catch(() => ({}))) as { valid?: boolean; envManaged?: boolean };
    if (data.valid) {
      inMemoryEnvManaged = Boolean(data.envManaged);
      notifyListeners(scope);
      return true;
    }
    return false;
  } catch {
    // Keep current session on transient network error
    return inMemoryToken !== null;
  }
}

export async function getAuthStatus(_scope: AppAuthScope = getActiveAppScope()): Promise<AppAuthStatus> {
  const res = await fetch('/api/auth/status', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error('Unable to reach Meridian Ledger security service.');
  }
  const data = (await res.json()) as Partial<AppAuthStatus>;
  inMemoryEnvManaged = Boolean(data.envManaged);
  return {
    configured: Boolean(data.configured),
    envManaged: Boolean(data.envManaged),
    hasSeed: data.hasSeed,
    seedMeta: data.seedMeta ?? null,
  };
}

export async function setupInitialPassword(
  password: string,
  scope: AppAuthScope = getActiveAppScope()
): Promise<AuthSessionSnapshot> {
  const res = await fetch('/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    token?: string;
    envManaged?: boolean;
    error?: string;
  };
  if (!res.ok || !json.token) {
    throw new Error(json.error || 'Failed to save password.');
  }
  setSessionToken(json.token);
  inMemoryEnvManaged = Boolean(json.envManaged);
  notifyListeners(scope);
  return getAuthSessionSnapshot(scope);
}

export async function unlockWithPassword(
  password: string,
  scope: AppAuthScope = getActiveAppScope()
): Promise<AuthSessionSnapshot> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    token?: string;
    envManaged?: boolean;
    error?: string;
  };
  if (!res.ok || !json.token) {
    throw new Error(json.error || 'Incorrect password.');
  }
  setSessionToken(json.token);
  inMemoryEnvManaged = Boolean(json.envManaged);
  notifyListeners(scope);
  return getAuthSessionSnapshot(scope);
}

export async function changeLedgerPassword(
  currentPassword: string,
  newPassword: string,
  scope: AppAuthScope = getActiveAppScope()
): Promise<void> {
  const res = await authFetch(
    '/api/auth/change-password',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    },
    scope
  );
  const json = (await res.json().catch(() => ({}))) as {
    token?: string;
    error?: string;
  };
  if (!res.ok || !json.token) {
    throw new Error(json.error || 'Failed to change password.');
  }
  setSessionToken(json.token);
  notifyListeners(scope);
}

export function lockSession(scope: AppAuthScope = getActiveAppScope()): void {
  setSessionToken(null);
  notifyListeners(scope);
}

export async function authFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  _scope: AppAuthScope = getActiveAppScope()
): Promise<Response> {
  const headers = new Headers(init?.headers ?? undefined);
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const response = await fetch(input, {
    ...init,
    headers,
  });
  if (response.status === 401 && inMemoryToken !== null) {
    setSessionToken(null);
    notifyListeners(getActiveAppScope());
  }
  return response;
}

export async function publishCarBusinessSeedToServer(input: {
  dbBase64: string;
  fileName: string;
  txCount: number;
  payeeCount: number;
  categoryCount: number;
}): Promise<CarSeedMetadata> {
  const res = await authFetch(
    '/api/car-business/publish-seed',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    'owner'
  );
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    meta?: CarSeedMetadata;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.meta) {
    throw new Error(json.error || 'Failed to publish Car Business copy.');
  }
  return json.meta;
}

export async function fetchCarBusinessSeedFromServer(): Promise<{
  dbBase64: string;
  meta: CarSeedMetadata;
}> {
  const res = await authFetch('/api/car-business/seed-db', { cache: 'no-store' }, 'car_business');
  const json = (await res.json().catch(() => ({}))) as {
    dbBase64?: string;
    meta?: CarSeedMetadata;
    error?: string;
  };
  if (!res.ok || !json.dbBase64 || !json.meta) {
    throw new Error(json.error || 'No shared Car Business database found on server yet.');
  }
  return { dbBase64: json.dbBase64, meta: json.meta };
}

export async function submitCarBusinessExtractToServer(
  label: string,
  payload: Record<string, unknown>
): Promise<{ id: string; createdAt: string; label: string }> {
  const res = await authFetch(
    '/api/car-business/extracts',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label, payload }),
    },
    'car_business'
  );
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    extract?: { id: string; createdAt: string; label: string };
    error?: string;
  };
  if (!res.ok || !json.ok || !json.extract) {
    throw new Error(json.error || 'Failed to send Car Business extract to main ledger.');
  }
  return json.extract;
}

export async function fetchCarBusinessExtractsFromServer(): Promise<StoredCarExtractSummary[]> {
  const res = await authFetch('/api/car-business/extracts', { cache: 'no-store' }, 'owner');
  const json = (await res.json().catch(() => ({}))) as {
    extracts?: StoredCarExtractSummary[];
    error?: string;
  };
  if (!res.ok || !Array.isArray(json.extracts)) {
    throw new Error(json.error || 'Failed to load extracts from server.');
  }
  return json.extracts;
}

export async function markCarBusinessExtractImported(extractId: string): Promise<void> {
  const res = await authFetch(
    `/api/car-business/extracts/${encodeURIComponent(extractId)}/mark-imported`,
    { method: 'POST' },
    'owner'
  );
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || 'Failed to mark extract as imported.');
  }
}

export async function deleteCarBusinessExtract(extractId: string): Promise<void> {
  const res = await authFetch(
    `/api/car-business/extracts/${encodeURIComponent(extractId)}`,
    { method: 'DELETE' },
    'owner'
  );
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || 'Failed to delete extract.');
  }
}

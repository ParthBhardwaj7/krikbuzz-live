import { useSyncExternalStore } from 'react';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? '';
export const wsUrl = (path: string) => `${(BASE || location.origin).replace(/^http/, 'ws')}${path}`;

export interface User { id: string; name: string; email: string; role: 'fan' | 'admin' }
interface Session { token: string; user: User }

/** A tiny store: enough for the session and toasts without another library. */
export function store<T>(initial: T) {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => { value = next; subs.forEach((f) => f()); },
    use: () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => value, () => initial),
  };
}

export const session = store<Session | null>(null);
export const toast = store<{ id: number; text: string; tone: 'info' | 'good' | 'bad' } | null>(null);
export const authSheet = store<null | 'signup' | 'login' | 'reset' | 'code'>(null);
export const accountSheet = store(false);
const saved = <T,>(key: string, none: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? none; } catch { return none; } };
const keep = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };
/** Fans this phone does not want to hear from. Nobody else is told. */
export const muted = store<string[]>([]);
export function toggleMute(id: string | null) { const next = id ? [...muted.get().filter((x) => x !== id), id].slice(-200) : []; muted.set(next); keep('kb:muted', next); }
/** Tells phones on one wifi apart, so each guest has their own allowance of questions. It says nothing about the person. */
let guestId = '';
function guest() { if (!guestId) { guestId = saved('kb:guest', '') || Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''); keep('kb:guest', guestId); } return guestId; }

export function say(text: string, tone: 'info' | 'good' | 'bad' = 'info') {
  const id = Date.now();
  toast.set({ id, text, tone });
  setTimeout(() => { if (toast.get()?.id === id) toast.set(null); }, 4000);
}
export function setSession(s: Session | null) {
  session.set(s);
  try { if (s) localStorage.setItem('kb:session', JSON.stringify(s)); else localStorage.removeItem('kb:session'); } catch { /* private mode */ }
}
export function restoreSession() {
  muted.set(saved<string[]>('kb:muted', []));
  try {
    const s = JSON.parse(localStorage.getItem('kb:session') ?? 'null') as Session | null;
    if (!s) return;
    const claims = JSON.parse(atob(s.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (claims.exp * 1000 > Date.now()) session.set(s); else setSession(null);
  } catch { setSession(null); }
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfter?: number) { super(message); }
}
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const s = session.get();
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'content-type': body instanceof Blob ? body.type : 'application/json' }), ...(s ? { authorization: `Bearer ${s.token}` } : body === undefined ? {} : { 'x-guest': guest() }) },
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw new ApiError(0, 'NETWORK', 'Can’t reach the match. Check your connection.'); }
  const data = await res.json().catch(() => null);
  if (res.ok) return data as T;
  if (res.status === 401 && s && !path.startsWith('/auth')) setSession(null);
  throw new ApiError(res.status, data?.error?.code ?? 'ERROR', data?.error?.message ?? 'Something went wrong. Try again.', data?.error?.retryAfter);
}

'use client';
import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { Bell, BellRing, Moon, Sun, UserRound, X } from 'lucide-react';
import { AccountSheet, RecoveryCode } from './account';
import { accountSheet, api, ApiError, authSheet, restoreSession, say, session, setSession, toast, User } from '@/lib/api';

export function Mark() {
  return (
    <a href="/" className="sign flex min-h-11 items-center gap-2 text-2xl tracking-wide" aria-label="Krikbuzz Live, home">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden><circle cx="16" cy="16" r="15" fill="#c43a2b" /><path d="M10 3.2c5 7.6 5 18 0 25.6M22 3.2c-5 7.6-5 18 0 25.6" fill="none" stroke="#f3ead6" strokeWidth="2" strokeDasharray="2.4 2" /></svg>
      <span>Krikbuzz <span className="text-lamp">Live</span></span>
    </a>
  );
}
function ThemeButton() {
  const [day, setDay] = useState(false);
  useEffect(() => setDay(document.documentElement.dataset.theme === 'day'), []);
  const flip = () => { const next = !day; setDay(next); if (next) document.documentElement.dataset.theme = 'day'; else delete document.documentElement.dataset.theme; try { localStorage.setItem('kb:theme', next ? 'day' : 'night'); } catch { /* fine */ } };
  return <button className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-board-2" onClick={flip} aria-label={day ? 'Switch to night match colours' : 'Switch to day match colours'}>{day ? <Moon size={20} aria-hidden /> : <Sun size={20} aria-hidden />}</button>;
}
/** Asks for permission only when the fan taps the bell. */
function AlertsButton() {
  const s = session.use();
  const [state, setState] = useState<'hidden' | 'off' | 'on' | 'busy' | 'ios'>('hidden');
  const key = useRef<string | null>(null);
  useEffect(() => {
    // iPhones allow web alerts only for a site added to the Home Screen, so say that instead of hiding the bell.
    if (/iPhone|iPad/.test(navigator.userAgent) && !('PushManager' in window)) { setState('ios'); return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    void api<{ publicKey: string | null }>('/push/key').then(async (r) => {
      if (!r.publicKey) return;
      key.current = r.publicKey;
      const reg = await navigator.serviceWorker.getRegistration();
      setState((await reg?.pushManager.getSubscription()) ? 'on' : 'off');
    }, () => undefined);
  }, []);
  if (state === 'hidden') return null;
  const toggle = async () => {
    if (state === 'ios') { say('For wicket alerts on iPhone: tap Share, then Add to Home Screen, and open Krikbuzz from there.'); return; }
    if (!s) { authSheet.set('signup'); return; }
    const was = state;
    setState('busy');
    try {
      const reg = await navigator.serviceWorker.ready;
      const old = await reg.pushManager.getSubscription();
      if (was === 'on' && old) { await api('/push/unsubscribe', { endpoint: old.endpoint }); await old.unsubscribe(); setState('off'); say('Wicket alerts are off.'); return; }
      if ((await Notification.requestPermission()) !== 'granted') { say('Allow notifications in your browser to get wicket alerts.', 'bad'); setState('off'); return; }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key.current! });
      const j = sub.toJSON();
      await api('/push/subscribe', { endpoint: j.endpoint, keys: j.keys });
      setState('on'); say('Wicket alerts are on, at most one a minute.', 'good');
    } catch (e) { setState(was); say(e instanceof ApiError ? e.message : 'This browser could not turn on alerts.', 'bad'); }
  };
  return <button className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-board-2" onClick={toggle} disabled={state === 'busy'} aria-pressed={state === 'on'} aria-label="Wicket alerts">{state === 'on' ? <BellRing size={20} className="text-lamp" aria-hidden /> : <Bell size={20} aria-hidden />}</button>;
}

export function Header({ children }: { children?: ReactNode }) {
  const s = session.use();
  return (
    <header className="mx-auto flex min-h-14 w-full max-w-[1400px] flex-wrap items-center gap-1 px-4 lg:min-h-16 lg:px-6">
      <Mark />
      <div className="ml-4 hidden flex-1 items-center gap-5 sm:flex">{children}</div>
      <div className="ml-auto flex flex-wrap items-center">
        <AlertsButton /><ThemeButton />
        {s ? <button className="ml-1 flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-md px-2 font-semibold hover:bg-board-2" onClick={() => accountSheet.set(true)} aria-label={`Your account, ${s.user.name}`}><UserRound size={20} aria-hidden /><span className="hidden max-w-32 truncate sm:inline" aria-hidden>{s.user.name}</span></button>
          : <button className="btn btn-line ml-1 !px-3.5" onClick={() => authSheet.set('login')}>Log in</button>}
      </div>
    </header>
  );
}

function AuthSheet() {
  const mode = authSheet.use();
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (mode && !ref.current?.open) ref.current?.showModal(); if (!mode) ref.current?.close(); setError(null); }, [mode]);
  const [code, setCode] = useState('');
  const signup = mode === 'signup', reset = mode === 'reset', fresh = signup || reset;
  // Keeps the words on screen while the sheet closes.
  const title = { signup: 'Join the stands', login: 'Welcome back', reset: 'Forgot your password?', code: 'Your recovery code' }[mode ?? 'login'];
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    const body = { email: String(f.get('email')), password: String(f.get('password')), ...(signup ? { name: String(f.get('name')).trim() } : {}), ...(reset ? { code: String(f.get('code')).trim() } : {}) };
    const bad = signup && !body.name ? ['name', 'Tell us what to call you.'] : !/^\S+@\S+\.\S+$/.test(body.email) ? ['email', 'Enter an email like name@example.com.'] : reset && body.code!.replace(/[^a-z0-9]/gi, '').length !== 16 ? ['code', 'The code has 16 letters and numbers.'] : body.password.length < (fresh ? 8 : 1) ? ['password', fresh ? 'Use at least 8 characters.' : 'Enter your password.'] : null;
    if (bad) { setError({ field: bad[0], text: bad[1] }); (form.elements.namedItem(bad[0]) as HTMLInputElement).focus(); return; }
    setBusy(true);
    try { const r = await api<{ token: string; user: User }>(`/auth/${mode}`, body); setSession(r); say(`You’re in, ${r.user.name}.`, 'good');
      // A new password uses up the old code, so both paths end with a new one.
      const c = fresh ? await api<{ recoveryCode: string }>('/auth/recovery-code', { password: body.password }).catch(() => null) : null;
      if (c) { setCode(c.recoveryCode); authSheet.set('code'); } else authSheet.set(null);
    } catch (err) { setError({ text: (err as ApiError).message }); }
    setBusy(false);
  };
  const field = (name: string, label: string, props: object) => (
    <div><label htmlFor={`auth-${name}`} className="mb-1.5 block font-semibold">{label}</label><input id={`auth-${name}`} name={name} className="field" aria-invalid={error?.field === name} aria-describedby={error?.field === name ? 'auth-error' : undefined} {...props} /></div>
  );
  return (
    <dialog ref={ref} className="sheet" onClose={() => authSheet.set(null)} onClick={(e) => { if (e.target === ref.current) authSheet.set(null); }} aria-labelledby="auth-title">
      <div className="flex items-start justify-between"><h2 id="auth-title" className="sign text-3xl">{title}</h2><button className="grid size-11 -mt-1 -mr-2 place-items-center rounded-md hover:bg-board-2" onClick={() => authSheet.set(null)} aria-label="Close"><X size={20} aria-hidden /></button></div>
      {mode === 'code' ? <RecoveryCode code={code} done={() => authSheet.set(null)} /> : <>
      <p className="mt-1 text-muted">{reset ? 'Use the recovery code you saved, and choose a new password.' : signup ? 'An account lets you call overs and chat. The match stays open behind this.' : 'Log in to call overs and chat.'}</p>
      <form key={mode} className="mt-5 grid gap-4" onSubmit={submit} noValidate>
        {signup && field('name', 'Name', { maxLength: 40, autoComplete: 'nickname' })}
        {field('email', 'Email', { type: 'email', autoComplete: 'email' })}
        {reset && field('code', 'Recovery code', { autoComplete: 'off', autoCapitalize: 'characters', placeholder: 'XXXX-XXXX-XXXX-XXXX' })}
        {field('password', reset ? 'New password' : 'Password', { type: 'password', autoComplete: fresh ? 'new-password' : 'current-password' })}
        <p id="auth-error" className="min-h-5 text-sm font-semibold text-cherry" aria-live="polite">{error?.text}</p>
        <button className="btn btn-lamp" disabled={busy}>{busy ? 'One moment' : signup ? 'Create account' : reset ? 'Set new password' : 'Log in'}</button>
      </form>
      <button className="mt-3 min-h-11 w-full font-semibold underline underline-offset-4" onClick={() => authSheet.set(signup || reset ? 'login' : 'signup')}>{signup || reset ? 'I have an account' : 'Create an account'}</button>
      {mode === 'login' && <button className="min-h-11 w-full text-muted underline underline-offset-4" onClick={() => authSheet.set('reset')}>Forgot your password?</button>}
      </>}
    </dialog>
  );
}
function Toast() {
  const t = toast.use();
  return <div className="pointer-events-none fixed inset-x-4 top-3 z-50 flex justify-center lg:top-auto lg:bottom-8" aria-live="polite">{t && <p key={t.id} className="feed-row rounded-lg border-2 bg-board px-5 py-3 font-semibold shadow-2xl" style={{ borderColor: t.tone === 'good' ? 'var(--good)' : t.tone === 'bad' ? 'var(--cherry)' : 'var(--line)' }}>{t.text}</p>}</div>;
}
export function Shell({ children }: { children: ReactNode }) {
  useEffect(() => {
    restoreSession();
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
  return <>{children}<AuthSheet /><AccountSheet /><Toast /></>;
}

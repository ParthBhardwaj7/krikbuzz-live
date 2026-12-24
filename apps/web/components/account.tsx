'use client';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Check, Copy, LogOut, X } from 'lucide-react';
import { accountSheet, api, ApiError, say, session, setSession, User } from '@/lib/api';

/** Shown once. The server keeps only a scrambled copy, so nobody can read it back later. */
export function RecoveryCode({ code, done }: { code: string; done: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(code); setCopied(true); } catch { say('Select the code and copy it by hand.', 'bad'); } };
  return (
    <div className="mt-4 grid gap-4">
      <p>This code is the only way back in if you forget your password. Save it somewhere safe. We can’t show it again.</p>
      <p className="nums select-all rounded-md border-2 border-dashed border-lamp px-3 py-4 text-center text-xl font-bold tracking-wider break-words" data-recovery>{code}</p>
      <div className="grid grid-cols-2 gap-2"><button type="button" className="btn btn-line" onClick={copy}>{copied ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />} {copied ? 'Copied' : 'Copy'}</button><button type="button" className="btn btn-lamp" onClick={done}>I’ve saved it</button></div>
    </div>
  );
}

export function AccountSheet() {
  const open = accountSheet.use();
  const s = session.use();
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<{ form: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const close = () => accountSheet.set(false);
  useEffect(() => { if (open && !ref.current?.open) ref.current?.showModal(); if (!open) { ref.current?.close(); setCode(null); setError(null); } }, [open]);
  useEffect(() => { if (!s) close(); }, [s]);

  const submit = (form: string, work: (v: (k: string) => string) => Promise<void>) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget, data = new FormData(el);
    setBusy(true); setError(null);
    try { await work((k) => String(data.get(k) ?? '').trim()); el.reset(); } catch (err) { setError({ form, text: (err as ApiError).message }); }
    setBusy(false);
  };
  const problem = (form: string) => error?.form === form && <p className="text-sm font-semibold text-cherry" role="alert">{error.text}</p>;
  const input = (id: string, label: string, props: object) => <div><label htmlFor={`acc-${id}`} className="mb-1 block text-sm font-semibold">{label}</label><input id={`acc-${id}`} className="field" required {...props} /></div>;
  const part = 'border-t-2 border-line py-3 [&>summary]:min-h-11 [&>summary]:content-center [&>summary]:font-bold';
  return (
    <dialog ref={ref} className="sheet max-h-[92dvh] overflow-y-auto" onClose={close} onClick={(e) => { if (e.target === ref.current) close(); }} aria-labelledby="acc-title">
      <div className="flex items-start justify-between"><h2 id="acc-title" className="sign text-3xl">{code ? 'Your recovery code' : 'Your account'}</h2><button className="grid size-11 -mt-1 -mr-2 place-items-center rounded-md hover:bg-board-2" onClick={close} aria-label="Close"><X size={20} aria-hidden /></button></div>
      {code ? <RecoveryCode code={code} done={close} /> : s && (
        <>
          <p className="mt-1 mb-4 truncate text-muted">{s.user.name}, {s.user.email}</p>
          <details className={part}><summary>Change name</summary>
            <form key={s.user.name} className="mt-3 grid gap-3" onSubmit={submit('name', async (v) => { setSession(await api<{ token: string; user: User }>('/auth/name', { name: v('name') })); say('Name changed.', 'good'); })}>
              {input('name', 'Name', { name: 'name', maxLength: 40, defaultValue: s.user.name, autoComplete: 'nickname' })}{problem('name')}
              <button className="btn btn-lamp" disabled={busy}>Save name</button>
            </form>
          </details>
          <details className={part}><summary>Get a recovery code</summary>
            <form className="mt-3 grid gap-3" onSubmit={submit('code', async (v) => setCode((await api<{ recoveryCode: string }>('/auth/recovery-code', { password: v('password') })).recoveryCode))}>
              <p className="text-sm text-muted">It gets you back in if you forget your password. A new one replaces the last.</p>
              {input('code-pass', 'Your password', { name: 'password', type: 'password', autoComplete: 'current-password' })}{problem('code')}
              <button className="btn btn-lamp" disabled={busy}>Show my code</button>
            </form>
          </details>
          {s.user.role !== 'admin' && <details className={part}><summary>Change password</summary>
            <form className="mt-3 grid gap-3" onSubmit={submit('password', async (v) => { setSession(await api<{ token: string; user: User }>('/auth/password', { current: v('current'), password: v('password') })); say('Password changed. Other devices are logged out.', 'good'); })}>
              {input('current', 'Password now', { name: 'current', type: 'password', autoComplete: 'current-password' })}
              {input('new', 'New password', { name: 'password', type: 'password', minLength: 8, autoComplete: 'new-password' })}{problem('password')}
              <button className="btn btn-lamp" disabled={busy}>Save password</button>
            </form>
          </details>}
          {s.user.role !== 'admin' && <details className={part}><summary>Delete account</summary>
            <form className="mt-3 grid gap-3" onSubmit={submit('delete', async (v) => { await api('/auth/delete', { password: v('password') }); setSession(null); say('Your account and everything in it are gone.'); })}>
              <p className="text-sm text-muted">This removes your calls, points and messages for good.</p>
              {input('del-pass', 'Your password', { name: 'password', type: 'password', autoComplete: 'current-password' })}{problem('delete')}
              <button className="btn border-2 border-cherry text-cherry" disabled={busy}>Delete my account</button>
            </form>
          </details>}
          <div className="grid grid-cols-2 gap-2 border-t-2 border-line pt-4">
            <button className="btn btn-line" onClick={() => { void api('/auth/logout', {}).catch(() => undefined); setSession(null); say('You’re logged out.'); }}><LogOut size={18} aria-hidden /> Log out</button>
            <button className="btn btn-line" disabled={busy} onClick={async () => { try { await api('/auth/logout-all', {}); setSession(null); say('Logged out on every device.'); } catch (e) { say((e as ApiError).message, 'bad'); } }}>Log out everywhere</button>
          </div>
        </>
      )}
    </dialog>
  );
}

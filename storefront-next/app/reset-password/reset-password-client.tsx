'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

export default function ResetPasswordClient({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setNotice('');
    if (!token) { setNotice('This reset link is missing its token. Request a new password reset email.'); return; }
    if (password.length < 8) { setNotice('Your password must be at least 8 characters.'); return; }
    if (password !== confirm) { setNotice('The passwords do not match.'); return; }
    setBusy(true);
    try {
      const response = await apiFetch('/reset-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to reset your password.');
      setComplete(true); setNotice(data.message || 'Your password has been reset.');
      window.history.replaceState({}, document.title, '/reset-password');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Unable to reset your password.'); }
    finally { setBusy(false); }
  }

  return <main className="account-auth-page"><section className="auth-card">
    <Link className="brand" href="/"><span className="brand-mark">H</span><span>hiro<span className="brand-light">store</span><small>YOUR GAME. YOUR WORLD.</small></span></Link>
    <div className="section-kicker">ACCOUNT SECURITY</div>
    <h1>{complete ? 'Password updated.' : 'Create a new password.'}</h1>
    <p className="muted">{complete ? 'Your password has been changed. Sign in with your new password.' : 'Choose a new password for your HIRO STORE account. Reset links expire after 30 minutes and can only be used once.'}</p>
    {!complete && <form className="auth-form" onSubmit={submit}>
      <label className="form-field">New password<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /></label>
      <label className="form-field">Confirm new password<input type="password" required minLength={8} autoComplete="new-password" value={confirm} onChange={event => setConfirm(event.target.value)} /></label>
      {notice && <p className="form-notice" role="status">{notice}</p>}
      <button className="primary-btn" disabled={busy || !token}>{busy ? 'Updating…' : 'Reset password ↗'}</button>
    </form>}
    {complete && <p className="form-notice" role="status">{notice}</p>}
    {!token && !complete && <p className="form-notice" role="alert">The link is incomplete. Request another reset link from the sign-in page.</p>}
    <Link className="quiet-btn" href="/account">Back to sign in ↗</Link>
  </section></main>;
}

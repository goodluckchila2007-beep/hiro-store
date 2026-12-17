'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

export default function VerifyEmailClient({ token }: { token: string }) {
  const [status, setStatus] = useState<'checking'|'success'|'error'>('checking');
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let active = true;
    if (!token) { setStatus('error'); setNotice('This verification link is missing its token. Request a new email below.'); return; }
    apiFetch('/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.message || 'This verification link is invalid or expired.');
        if (active) { setStatus('success'); setNotice(data.message || 'Your email is verified. You can now sign in.'); window.history.replaceState({}, document.title, '/verify-email'); }
      })
      .catch(error => { if (active) { setStatus('error'); setNotice(error instanceof Error ? error.message : 'Unable to verify this email.'); } });
    return () => { active = false; };
  }, [token]);

  async function resend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSending(true); setNotice('');
    try {
      const response = await apiFetch('/resend-verification', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to request another verification email.');
      setNotice(data.message || 'If that account needs verification, a new email has been sent.');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Unable to resend verification email.'); }
    finally { setSending(false); }
  }

  return <main className="account-auth-page"><section className="auth-card">
    <Link className="brand" href="/"><span className="brand-mark">H</span><span>hiro<span className="brand-light">store</span><small>YOUR GAME. YOUR WORLD.</small></span></Link>
    <div className="section-kicker">ACCOUNT SECURITY</div>
    <h1>{status === 'checking' ? 'Verifying your email…' : status === 'success' ? 'Email verified.' : 'Verification needs attention.'}</h1>
    <p className="muted" role="status">{notice}</p>
    {status === 'error' && <form className="auth-form" onSubmit={resend}>
      <label className="form-field">Account email<input type="email" required autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" /></label>
      <button className="primary-btn" disabled={sending}>{sending ? 'Sending…' : 'Resend verification email'}</button>
    </form>}
    <Link className="quiet-btn" href="/account">Continue to sign in ↗</Link>
  </section></main>;
}

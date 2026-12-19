'use client';

import '../admin-theme.css';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/toast-provider';

export default function AdminLoginPage() {
  const { toast } = useToast();
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      const response = await apiFetch('/api/admin/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Administrator sign-in failed.');
      setPassword('');
      toast({ title: 'Admin sign-in successful', description: 'Welcome to HIRO STORE operations.', kind: 'success' });
      router.replace('/admin');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to sign in.';
      setNotice(message);
      toast({ title: 'Admin sign-in failed', description: message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="hiro-admin-login-page">
      <section className="hiro-admin-login-card">
        <Link href="/" className="hiro-admin-login-brand"><span>H</span><b>HIRO STORE</b></Link>
        <p className="hiro-admin-kicker">PRIVATE OPERATIONS ACCESS</p>
        <h1>Admin sign in.</h1>
        <p className="hiro-admin-login-copy">Use the administrator credentials configured by the server owner. Customer accounts cannot access this sign-in.</p>
        <form onSubmit={submit}>
          <label>Admin username<input autoComplete="username" required minLength={3} maxLength={64} value={username} onChange={event => setUsername(event.target.value)} /></label>
          <label>Password
            <div style={{ position: 'relative' }}>
              <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} style={{ paddingRight: '52px', width: '100%' }} />
              <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} style={{
                position: 'absolute',
                right: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '36px',
                height: '36px',
                padding: 0,
                border: 0,
                borderRadius: '8px',
                background: 'transparent',
                color: '#64748b',
                cursor: 'pointer'
              }}>
                {showPassword ? (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 3l18 18" />
                  <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
                  <path d="M9.9 5.2A11.3 11.3 0 0 1 12 5c5.2 0 9 4.6 10 7-.4 1-1.3 2.3-2.7 3.5" />
                  <path d="M6.2 6.2C3.9 7.6 2.5 9.6 2 12c1 2.4 4.8 7 10 7 1.1 0 2.1-.2 3-.5" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
              </button>
            </div>
          </label>
          {notice && <p className="hiro-admin-login-error" role="alert">{notice}</p>}
          <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Enter admin dashboard'} <span>↗</span></button>
        </form>
        <p className="hiro-admin-login-foot">Administrator credentials are verified on the server and are never stored in the browser.</p>
        <Link href="/" className="hiro-admin-login-back">← Back to HIRO STORE</Link>
      </section>
    </main>
  );
}

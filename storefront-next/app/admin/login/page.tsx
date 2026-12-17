'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';

export default function AdminLoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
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
      router.replace('/admin');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to sign in.');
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
          <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label>
          {notice && <p className="hiro-admin-login-error" role="alert">{notice}</p>}
          <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Enter admin dashboard'} <span>↗</span></button>
        </form>
        <p className="hiro-admin-login-foot">Administrator credentials are verified on the server and are never stored in the browser.</p>
        <Link href="/" className="hiro-admin-login-back">← Back to HIRO STORE</Link>
      </section>
    </main>
  );
}

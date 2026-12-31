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
  const [challengeToken, setChallengeToken] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [requiresTwoFactor, setRequiresTwoFactor] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      if (!requiresTwoFactor) {
        const response = await apiFetch('/api/admin/login', {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.message || 'Administrator sign-in failed.');
        if (!data.requiresTwoFactor || !data.challengeToken) throw new Error('The server did not start the administrator verification challenge.');
        setChallengeToken(data.challengeToken);
        setRequiresTwoFactor(true);
        setPassword('');
        toast({ title: 'Check your admin email', description: 'A six-digit sign-in code has been sent through SpaceMail.', kind: 'success' });
        return;
      }
      const response = await apiFetch('/api/admin/verify-2fa', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeToken, code: verificationCode })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Email verification failed.');
      setVerificationCode('');
      toast({ title: 'Admin sign-in successful', description: 'Email verification complete. Welcome to HIRO STORE operations.', kind: 'success' });
      router.replace('/admin');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to sign in.';
      setNotice(message);
      toast({ title: requiresTwoFactor ? 'Verification failed' : 'Admin sign-in failed', description: message, kind: 'error' });
    } finally { setBusy(false); }
  }

  function restartSignIn() {
    setRequiresTwoFactor(false);
    setChallengeToken('');
    setVerificationCode('');
    setPassword('');
    setNotice('');
  }

  return (
    <main className="hiro-admin-login-page">
      <section className="hiro-admin-login-card">
        <Link href="/" className="hiro-admin-login-brand"><span>H</span><b>HIRO STORE</b></Link>
        <p className="hiro-admin-kicker">PRIVATE OPERATIONS ACCESS</p>
        <h1>{requiresTwoFactor ? 'Verify it’s you.' : 'Admin sign in.'}</h1>
        <p className="hiro-admin-login-copy">{requiresTwoFactor ? 'Enter the six-digit code sent to the administrator email address. It expires in 10 minutes.' : 'Use the administrator credentials configured by the server owner. Customer accounts cannot access this sign-in.'}</p>
        <form onSubmit={submit}>
          {!requiresTwoFactor && <label>Admin username<input autoComplete="username" required minLength={3} maxLength={64} value={username} onChange={event => setUsername(event.target.value)} /></label>}
          {!requiresTwoFactor ? (
            <label>Password
              <div style={{ position: 'relative' }}>
                <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} style={{ paddingRight: '52px', width: '100%' }} />
                <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', width: '36px', height: '36px', border: 0, background: 'transparent', color: '#64748b', cursor: 'pointer' }}>
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>
          ) : (
            <label>Email verification code<input inputMode="numeric" autoComplete="one-time-code" required minLength={6} maxLength={6} value={verificationCode} onChange={event => setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
          )}
          {notice && <p className="hiro-admin-login-error" role="alert">{notice}</p>}
          <button type="submit" disabled={busy}>{busy ? 'Please wait…' : requiresTwoFactor ? 'Verify and enter dashboard' : 'Continue to email verification'} <span>↗</span></button>
          {requiresTwoFactor && <button type="button" onClick={restartSignIn} disabled={busy} className="hiro-admin-login-back" style={{ marginTop: 12 }}>← Start again</button>}
        </form>
        <p className="hiro-admin-login-foot">Administrator credentials are verified on the server and are never stored in the browser.</p>
        <Link href="/" className="hiro-admin-login-back">← Back to HIRO STORE</Link>
      </section>
    </main>
  );
}

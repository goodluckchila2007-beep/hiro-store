'use client';

import Link from 'next/link';
import { launchCategories } from '@/lib/catalogue';
import { API_BASE, apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/toast-provider';
import { FormEvent, useEffect, useState } from 'react';

const API = API_BASE;
type User = { id: number; name: string; email: string; phone?: string; avatar?: string; createdAt?: string };
type Order = { orderId: string; status: string; orderTotal: number; subtotalNgn?: number; discountNgn?: number; couponCode?: string | null; coinsRedeemed?: number; coinsEarned?: number; createdAt: string; items: { title: string; price: number; qty: number; fulfillmentStatus: string; categoryId?: string; playerFields?: Record<string, string> }[] };
type SavedAccount = { id: number; categoryId: string; label: string; fields: Record<string, string>; updatedAt: string };
type WishlistItem = { id: number; categoryId: string; offerId: string; title: string; retailPriceNgn: number; available: number };
type ActiveSession = { id: number; user_agent: string; created_at: string; last_seen_at: string; is_current: number };
type SellerListing = { id: number; publicRef: string; title: string; game: string; askingPriceNgn: number; status: string; reviewReason?: string | null };
type SellerTransaction = { id: number; publicRef: string; listingTitle: string; game: string; salePriceNgn: number; sellerPayoutNgn: number; status: string; participantRole: string; payoutStatus?: string };
type WalletTransaction = { id: number; event_type: string; bucket: string; amount_ngn: number; reference?: string | null; description: string; created_at: string };
type IdentityStatus = { verified: boolean; identityType: 'BVN' | 'NIN' | null; legalName: string | null; verifiedAt: string | null };
type Wallet = { coins: { balance: number; enabled: boolean; transactions: { amount: number; kind: string; description: string; createdAt: string }[] }; coupons: { active: { code: string; discountType: string; discountValue: number; minOrderNgn: number; endsAt?: string }[]; history: { code: string; discountNgn: number; status: string; createdAt: string }[] } };

export default function AccountPage() {
  const { toast } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>([]);
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [newAccount, setNewAccount] = useState({ categoryId: 'mobile_legends_global', label: '', fields: {} as Record<string, string> });
  const [profileEdit, setProfileEdit] = useState(false);
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot' | 'resend'>('login');
  const [tab, setTab] = useState('Overview');
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [showFirstPurchaseReward, setShowFirstPurchaseReward] = useState(false);
  const [identityStatus, setIdentityStatus] = useState<IdentityStatus>({ verified: false, identityType: null, legalName: null, verifiedAt: null });
  const [kycEnabled, setKycEnabled] = useState(false);
  const [walletSummary, setWalletSummary] = useState({ availableNgn: 0, escrowLockedNgn: 0 });
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [walletFilter, setWalletFilter] = useState('');
  const [walletFrom, setWalletFrom] = useState('');
  const [walletTo, setWalletTo] = useState('');
  const [sellerListings, setSellerListings] = useState<SellerListing[]>([]);
  const [sellerTransactions, setSellerTransactions] = useState<SellerTransaction[]>([]);
  const [buyerTransactions, setBuyerTransactions] = useState<SellerTransaction[]>([]);
  const [revealedCredentials, setRevealedCredentials] = useState<Record<number, Record<string, string>>>({});
  const [lockerBusyId, setLockerBusyId] = useState<number | null>(null);
  const [disputeReasons, setDisputeReasons] = useState<Record<number, string>>({});
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [activeSessions, setActiveSessions] = useState<ActiveSession[]>([]);
  const [twoFactorChallenge, setTwoFactorChallenge] = useState<string | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [twoFactorSetupToken, setTwoFactorSetupToken] = useState<string | null>(null);
  const [twoFactorSetupCode, setTwoFactorSetupCode] = useState('');
  const [disableTwoFactorPassword, setDisableTwoFactorPassword] = useState('');

  async function startTwoFactorSetup() {
    try {
      const response = await apiFetch('/api/security/2fa/setup', { method: 'POST', credentials: 'include' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to send a setup code.');
      setTwoFactorSetupToken(data.challengeToken); setTwoFactorSetupCode('');
      toast({ title: 'Security code sent', description: data.message || 'Check your email.', kind: 'success' });
    } catch (error) { toast({ title: 'Could not start 2FA setup', description: error instanceof Error ? error.message : 'Please try again.', kind: 'error' }); }
  }

  async function confirmTwoFactorSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const response = await apiFetch('/api/security/2fa/enable', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challengeToken: twoFactorSetupToken, code: twoFactorSetupCode }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to enable two-factor authentication.');
      setTwoFactorEnabled(true); setTwoFactorSetupToken(null); setTwoFactorSetupCode('');
      toast({ title: 'Two-factor authentication enabled', description: data.message, kind: 'success' });
    } catch (error) { toast({ title: 'Code not accepted', description: error instanceof Error ? error.message : 'Please try again.', kind: 'error' }); }
  }

  async function disableTwoFactor() {
    try {
      const response = await apiFetch('/api/security/2fa/disable', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: disableTwoFactorPassword }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to disable two-factor authentication.');
      setTwoFactorEnabled(false); setDisableTwoFactorPassword('');
      toast({ title: 'Two-factor authentication disabled', description: data.message, kind: 'success' });
    } catch (error) { toast({ title: 'Could not disable 2FA', description: error instanceof Error ? error.message : 'Please try again.', kind: 'error' }); }
  }

  async function revokeCustomerSession(sessionId: number) {
    try {
      const response = await apiFetch('/api/security/sessions/' + sessionId + '/revoke', { method: 'POST', credentials: 'include' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to sign out that device.');
      setActiveSessions(current => current.filter(item => item.id !== sessionId));
      toast({ title: 'Device signed out', description: data.message || 'Session revoked.', kind: 'success' });
    } catch (error) {
      toast({ title: 'Could not revoke session', description: error instanceof Error ? error.message : 'Please try again.', kind: 'error' });
    }
  }

  async function revealPurchasedAccount(transactionId: number) {
    setLockerBusyId(transactionId);
    try {
      const response = await apiFetch('/api/game-account-transactions/' + transactionId + '/vault/reveal', { method: 'POST', credentials: 'include' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to open the account locker.');
      setRevealedCredentials(current => ({ ...current, [transactionId]: data.credentials || {} }));
      toast({ title: 'Secure locker opened', description: 'Change the account password and recovery details after confirming control.', kind: 'success' });
    } catch (error) {
      toast({ title: 'Locker unavailable', description: error instanceof Error ? error.message : 'Please contact support.', kind: 'error' });
    } finally { setLockerBusyId(null); }
  }

  async function submitBuyerTransactionAction(transactionId: number, action: 'buyer-confirm' | 'dispute') {
    setLockerBusyId(transactionId);
    try {
      const reason = disputeReasons[transactionId] || '';
      const response = await apiFetch('/api/game-account-transactions/' + transactionId + '/' + action, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: action === 'dispute' ? JSON.stringify({ reason }) : JSON.stringify({})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to update this transaction.');
      toast({ title: action === 'dispute' ? 'Dispute opened' : 'Receipt confirmed', description: data.message || 'Transaction updated.', kind: 'success' });
      await loadAccount();
    } catch (error) {
      toast({ title: 'Action not completed', description: error instanceof Error ? error.message : 'Please try again.', kind: 'error' });
    } finally { setLockerBusyId(null); }
  }

  async function loadWalletHistory() {
    const params = new URLSearchParams();
    if (walletFilter) params.set('type', walletFilter);
    if (walletFrom) params.set('from', walletFrom);
    if (walletTo) params.set('to', walletTo);
    const response = await apiFetch('/api/wallet/transactions?' + params.toString(), { credentials: 'include' });
    if (response.ok) { const data = await response.json(); setWalletTransactions(Array.isArray(data.transactions) ? data.transactions : []); }
  }

  async function loadAccount() {
    const response = await fetch(`${API}/me`, { credentials: 'include' });
    if (!response.ok) { setUser(null); return; }
    const data = await response.json();
    setUser(data.user || null);
    const securityResponse = await apiFetch('/api/security/status', { credentials: 'include' });
    if (securityResponse.ok) { const securityData = await securityResponse.json(); setTwoFactorEnabled(Boolean(securityData.twoFactorEnabled)); }
    const sessionsResponse = await apiFetch('/api/security/sessions', { credentials: 'include' });
    if (sessionsResponse.ok) { const sessionData = await sessionsResponse.json(); setActiveSessions(Array.isArray(sessionData.sessions) ? sessionData.sessions : []); }
    const identityResponse = await apiFetch('/api/identity/status', { credentials: 'include' });
    if (identityResponse.ok) { const identityData = await identityResponse.json(); setIdentityStatus(identityData.identity || { verified: false, identityType: null, legalName: null, verifiedAt: null }); setKycEnabled(Boolean(identityData.kycEnabled)); }
    if (data.user) setForm(current => ({ ...current, name: data.user.name || '', email: data.user.email || '', phone: data.user.phone || '' }));
    const orderResponse = await fetch(`${API}/orders`, { credentials: 'include' });
    if (orderResponse.ok) { const orderData = await orderResponse.json(); setOrders(Array.isArray(orderData.orders) ? orderData.orders : []); }
    const walletResponse = await fetch(`${API}/api/account/rewards`, { credentials: 'include' });
    if (walletResponse.ok) {
      const walletData = await walletResponse.json();
      setWallet(walletData);
      const hasWelcomeBonus = Array.isArray(walletData?.coins?.transactions) && walletData.coins.transactions.some((transaction: any) => transaction.kind === 'first_purchase_bonus' && Number(transaction.amount) === 5);
      if (hasWelcomeBonus && !sessionStorage.getItem('hiro-first-purchase-bonus-seen')) setShowFirstPurchaseReward(true);
    }
    const walletSummaryResponse = await apiFetch('/api/wallet/summary', { credentials: 'include' });
    if (walletSummaryResponse.ok) { const walletData = await walletSummaryResponse.json(); setWalletSummary(walletData.wallet || { availableNgn: 0, escrowLockedNgn: 0 }); }
    await loadWalletHistory();
    const sellerListingsResponse = await apiFetch('/api/account/game-account-listings', { credentials: 'include' });
    if (sellerListingsResponse.ok) { const sellerData = await sellerListingsResponse.json(); setSellerListings(Array.isArray(sellerData.listings) ? sellerData.listings : []); }
    const sellerTransactionsResponse = await apiFetch('/api/game-account-transactions', { credentials: 'include' });
    if (sellerTransactionsResponse.ok) { const sellerData = await sellerTransactionsResponse.json(); const allTransactions = Array.isArray(sellerData.transactions) ? sellerData.transactions : []; setSellerTransactions(allTransactions.filter((item: SellerTransaction) => item.participantRole === 'seller')); setBuyerTransactions(allTransactions.filter((item: SellerTransaction) => item.participantRole === 'buyer')); }
    const accountResponse = await apiFetch('/api/account/game-accounts', { credentials: 'include' });
    if (accountResponse.ok) { const accountData = await accountResponse.json(); setSavedAccounts(Array.isArray(accountData.accounts) ? accountData.accounts : []); }
    const wishlistResponse = await fetch(`${API}/api/account/wishlist`, { credentials: 'include' });
    if (wishlistResponse.ok) { const wishlistData = await wishlistResponse.json(); setWishlist(Array.isArray(wishlistData.items) ? wishlistData.items : []); }
  }

  useEffect(() => { loadAccount().catch(() => undefined); }, []);

  useEffect(() => {
    const requestedTab = new URLSearchParams(window.location.search).get('tab');
    if (requestedTab === 'My orders') setTab('My orders');
  }, []);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice('');
    try {
      const response = await apiFetch(`/${mode === 'login' ? 'login' : 'signup'}`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(form)
      });
      const data = await response.json();
      if (!response.ok || !data.success) { if (data.requiresVerification) setMode('resend'); throw new Error(data.message || 'Unable to continue.'); }
      if (data.requiresTwoFactor) { setTwoFactorChallenge(data.challengeToken); setNotice(data.message || 'Enter your email code to finish signing in.'); return; }
      setNotice(data.message || 'Success.');
      toast({ title: mode === 'login' ? 'Welcome back' : 'Account created', description: data.message || 'You are all set.', kind: 'success' });
      if (mode === 'signup' && data.requiresVerification) setMode('resend');
      if (mode === 'login') { await loadAccount(); const next = new URLSearchParams(window.location.search).get('next'); if (next === 'checkout') window.location.href = '/?checkout=1'; else if (next === 'admin') window.location.href = '/admin'; else if (next === 'support') window.location.href = '/support'; }
    } catch (error) { const message = error instanceof Error ? error.message : 'Unable to continue.'; setNotice(message); toast({ title: 'Could not continue', description: message, kind: 'error' }); }
    finally { setBusy(false); }
  }


  async function submitTwoFactorLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice('');
    try {
      const response = await apiFetch('/api/security/2fa/verify-login', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challengeToken: twoFactorChallenge, code: twoFactorCode }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'The sign-in code could not be verified.');
      setTwoFactorChallenge(null); setTwoFactorCode(''); setNotice(data.message || 'Signed in successfully.');
      await loadAccount();
      const next = new URLSearchParams(window.location.search).get('next');
      if (next === 'checkout') window.location.href = '/?checkout=1'; else if (next === 'admin') window.location.href = '/admin'; else if (next === 'support') window.location.href = '/support';
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The sign-in code could not be verified.';
      setNotice(message); toast({ title: 'Two-factor verification failed', description: message, kind: 'error' });
    } finally { setBusy(false); }
  }

  async function submitResendVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice('');
    try {
      const response = await apiFetch('/resend-verification', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ email: form.email }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to resend verification email.');
      setNotice(data.message || 'If that account needs verification, a new email has been sent.');
      toast({ title: 'Verification email requested', description: data.message || 'Check your inbox.', kind: 'success' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to resend verification email.';
      setNotice(message); toast({ title: 'Could not resend email', description: message, kind: 'error' });
    } finally { setBusy(false); }
  }

  async function submitForgotPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    try {
      const response = await apiFetch('/forgot-password', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email: form.email })
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to request a reset link.');
      setNotice(data.message || 'If an account exists with that email, a reset link has been sent.');
      toast({ title: 'Password reset requested', description: 'If the account exists, a reset link will be sent.', kind: 'success' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to request a reset link.';
      setNotice(message); toast({ title: 'Could not request reset', description: message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function saveGameAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setNotice('');
    const response = await apiFetch('/api/account/game-accounts', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(newAccount) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) { const message = data.message || 'Could not save game account.'; setNotice(message); toast({ title: 'Could not save game account', description: message, kind: 'error' }); return; }
    setNewAccount({ categoryId: 'mobile_legends_global', label: '', fields: {} });
    await loadAccount(); setNotice('Game account saved.'); toast({ title: 'Game account saved', description: 'Your details are ready for your next top-up.', kind: 'success' });
  }

  async function deleteGameAccount(id: number) {
    const response = await apiFetch(`/api/account/game-accounts/${id}`, { method: 'DELETE', credentials: 'include' });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.success) { setSavedAccounts(accounts => accounts.filter(account => account.id !== id)); toast({ title: 'Saved account removed', kind: 'success' }); }
    else { const message = data.message || 'Could not delete saved account.'; setNotice(message); toast({ title: 'Could not remove account', description: message, kind: 'error' }); }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const response = await apiFetch('/me', { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: form.name, phone: form.phone }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) { const message = data.message || 'Could not update profile.'; setNotice(message); toast({ title: 'Could not update profile', description: message, kind: 'error' }); return; }
    setUser(data.user); setProfileEdit(false); setNotice('Profile updated.'); toast({ title: 'Profile updated', kind: 'success' });
  }

  async function logout() {
    const response = await apiFetch('/logout', { method: 'POST', credentials: 'include' });
    if (!response.ok) { toast({ title: 'Could not sign out', description: 'Please try again.', kind: 'error' }); return; }
    setUser(null); setOrders([]); setNotice('You have been signed out.'); toast({ title: 'Signed out', description: 'See you next time.', kind: 'success' });
  }

  const tabs = ['Overview', 'My orders', 'Wallet & Funding', 'Account Locker', 'Seller Panel', 'Game accounts', 'Wishlist', 'Hiro Coins', 'My coupons', 'Profile', 'Support'];
  const filteredOrders = orders.filter(order => (!orderStatusFilter || order.status.toLowerCase() === orderStatusFilter) && (!orderSearch || order.orderId.toLowerCase().includes(orderSearch.toLowerCase()) || order.items.some(item => item.title.toLowerCase().includes(orderSearch.toLowerCase()))));
  if (!user) return <main className="account-auth-page"><Link className="brand" href="/"><span className="brand-mark">H</span><span>hiro<span className="brand-light">store</span><small>YOUR GAME. YOUR WORLD.</small></span></Link><section className="auth-card"><div className="section-kicker">YOUR PLAYER HQ</div><h1>{twoFactorChallenge ? 'Verify your sign-in.' : mode === 'login' ? 'Welcome back.' : mode === 'signup' ? 'Join the Hiro world.' : mode === 'resend' ? 'Verify your email.' : 'Reset your password.'}</h1><p>{twoFactorChallenge ? 'Enter the six-digit code sent to your verified email. The code expires in 10 minutes.' : mode === 'forgot' ? 'Enter your account email and we will send you a secure password reset link.' : mode === 'resend' ? 'Your account needs email verification before you can sign in. We can send a fresh verification link.' : 'Sign in to manage orders, game accounts and rewards.'}</p>{twoFactorChallenge ? <form onSubmit={submitTwoFactorLogin}><label className="form-field">Six-digit email code<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={twoFactorCode} onChange={e => setTwoFactorCode(e.target.value.split('').filter((char) => char >= '0' && char <= '9').join('').slice(0, 6))} /></label>{notice && <p className="form-notice" role="status">{notice}</p>}<button className="primary-btn checkout-submit" disabled={busy}>{busy ? 'Please wait…' : 'Verify code'} <span>↗</span></button></form> : <form onSubmit={mode === 'forgot' ? submitForgotPassword : mode === 'resend' ? submitResendVerification : submitAuth}>{mode === 'signup' && <label className="form-field">Full name<input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>}<label className="form-field">Email<input type="email" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></label>{mode === 'signup' && <label className="form-field">Phone<input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>}{mode !== 'forgot' && mode !== 'resend' && <label className="form-field">Password<div style={{ position: 'relative' }}>
            <input type={showPassword ? 'text' : 'password'} minLength={8} required value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} style={{ paddingRight: '52px', width: '100%' }} />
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
          </div></label>}{mode === 'login' && <button type="button" className="auth-switch" style={{margin:'4px 0 18px'}} onClick={() => { setMode('forgot'); setNotice(''); }}>Forgot password?</button>}{notice && <p className="form-notice" role="status">{notice}</p>}<button className="primary-btn checkout-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'} <span>↗</span></button></form>}{twoFactorChallenge ? <button className="auth-switch" onClick={() => { setTwoFactorChallenge(null); setTwoFactorCode(''); setNotice(''); }}>← Back to sign in</button> : mode === 'forgot' || mode === 'resend' ? <button className="auth-switch" onClick={() => { setMode('login'); setNotice(''); }}>← Back to sign in</button> : <button className="auth-switch" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setNotice(''); }}>{mode === 'login' ? 'New to Hiro? Create an account' : 'Already have an account? Sign in'}</button>}<Link className="back-link" href="/">← Back to store</Link></section></main>;

  return <main className="account-page"><header className="account-header"><Link className="brand" href="/"><span className="brand-mark">H</span><span>hiro<span className="brand-light">store</span><small>YOUR GAME. YOUR WORLD.</small></span></Link><Link className="quiet-btn" href="/">Continue shopping ↗</Link></header><div className="account-layout"><aside className="account-sidebar"><div className="account-user"><div className="avatar-circle">{user.name?.slice(0, 1).toUpperCase() || 'H'}</div><div><b>{user.name}</b><small>{user.email}</small></div></div><nav>{tabs.map(item => <button key={item} className={tab === item ? 'active' : ''} onClick={() => setTab(item)}>{item}<span>→</span></button>)}</nav><button className="logout-btn" onClick={logout}>Sign out ↗</button></aside><section className="account-content"><div className="section-kicker">HIRO PLAYER HQ / ACCOUNT</div><h1>{tab === 'Overview' ? `Good to see you, ${user.name.split(' ')[0]}.` : tab}</h1>{tab === 'Overview' && <><p className="account-lead">Your orders, game details and member benefits in one place.</p><div className="account-stat-grid"><article><small>ORDERS PLACED</small><b>{orders.length}</b><span>All-time orders</span></article><article><small>HIRO COINS</small><b>{wallet?.coins?.balance?.toLocaleString('en-NG') ?? '0'}</b><span>{wallet?.coins?.enabled ? 'Available rewards balance' : 'Rewards awaiting activation'}</span></article><article><small>ACCOUNT STATUS</small><b className="status-good">Active</b><span>Member since {user.createdAt ? new Date(user.createdAt).toLocaleDateString() : '—'}</span></article></div><div className="account-panel"><div className="panel-heading"><h2>Recent orders</h2><button onClick={() => setTab('My orders')}>View all ↗</button></div>{orders.slice(0, 4).length ? orders.slice(0, 4).map(order => <div className="order-row" key={order.orderId}><div><b>{order.orderId}</b><small>{new Date(order.createdAt).toLocaleString()}</small></div><div><b>₦{Number(order.orderTotal).toLocaleString('en-NG')}</b><small>{order.status}{order.discountNgn ? ` · Saved ₦${Number(order.discountNgn).toLocaleString('en-NG')}` : ''}</small></div></div>) : <p className="muted">Your orders will appear here after your first purchase.</p>}</div></>}
    {tab === 'My orders' && <div className="account-panel"><div className="panel-heading"><h2>Top-up and order history</h2><span className="muted">{filteredOrders.length} of {orders.length}</span></div><div className="wallet-history-filters"><label>Search<input value={orderSearch} onChange={event => setOrderSearch(event.target.value)} placeholder="Order reference or product" /></label><label>Status<select value={orderStatusFilter} onChange={event => setOrderStatusFilter(event.target.value)}><option value="">All statuses</option>{Array.from(new Set(orders.map(order => order.status.toLowerCase()))).sort().map(status => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></label><div><button onClick={() => { setOrderSearch(''); setOrderStatusFilter(''); }}>Clear filters</button></div></div>{filteredOrders.length ? filteredOrders.map(order => <article className="account-order-card" key={order.orderId}><div className="order-row"><div><b>{order.orderId}</b><small>{new Date(order.createdAt).toLocaleString()}</small></div><div><b>₦{Number(order.orderTotal).toLocaleString('en-NG')}</b><small>{order.status}</small></div></div>{order.items.map((item, index) => <div className="account-order-item" key={`${order.orderId}-${index}`}><div><b>{item.title}</b><small>{launchCategories.find(category => category.id === item.categoryId)?.name || item.categoryId || 'Digital item'} · Qty {item.qty}</small>{item.playerFields && <small>{Object.entries(item.playerFields).map(([key, value]) => `${key.replaceAll('_', ' ')}: ${value}`).join(' · ')}</small>}</div><span>{item.fulfillmentStatus}</span></div>)}{(order.discountNgn || order.coinsRedeemed || order.coinsEarned) ? <div className="order-reward-summary">{order.couponCode && <span>Coupon: {order.couponCode}</span>}{order.discountNgn ? <span>Discount: ₦{Number(order.discountNgn).toLocaleString('en-NG')}</span> : null}{order.coinsRedeemed ? <span>Coins used: {order.coinsRedeemed}</span> : null}{order.coinsEarned ? <span>Coins earned: {order.coinsEarned}</span> : null}</div> : null}</article>) : <p className="muted">No orders yet. <Link href="/">Explore the store.</Link></p>}</div>}
    {tab === 'Profile' && <><div className="account-panel profile-details"><div className="panel-heading"><h2>Personal information</h2><button onClick={() => setProfileEdit(value => !value)}>{profileEdit ? 'Cancel' : 'Edit profile'}</button></div>{profileEdit ? <form onSubmit={saveProfile}><label className="form-field">Full name<input required value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label><label className="form-field">Email<input disabled value={user.email} /></label><label className="form-field">Phone number<input value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} /></label><button className="primary-btn">Save profile</button></form> : <><div><small>FULL NAME</small><b>{user.name}</b></div><div><small>EMAIL ADDRESS</small><b>{user.email}</b></div><div><small>PHONE NUMBER</small><b>{user.phone || 'Not added yet'}</b></div></>}</div><div className="account-panel identity-security-panel"><div className="panel-heading"><h2>Identity & payout security</h2><span className={identityStatus.verified ? 'status-good' : 'muted'}>{identityStatus.verified ? 'Verified' : 'Not verified'}</span></div><p className="muted">A dedicated Monnify deposit account will require one verified identity: either BVN or NIN. One identity can belong to only one HIRO STORE customer account. We do not ask for your BVN/NIN just because you open this page.</p>{identityStatus.verified ? <div><small>VERIFIED LEGAL NAME</small><b>{identityStatus.legalName}</b><small>{identityStatus.identityType} verified {identityStatus.verifiedAt ? new Date(identityStatus.verifiedAt).toLocaleDateString() : ''}</small></div> : <><div className="identity-policy-links"><Link href="/kyc-data-notice">Read HIRO STORE KYC & data notice ↗</Link><a href="https://www.monnify.com/privacy" target="_blank" rel="noreferrer">Read Monnify privacy policy ↗</a></div><div className="identity-status-note"><b>{kycEnabled ? 'Identity verification is being prepared.' : 'Identity verification is not available yet.'}</b><span>{kycEnabled ? 'You will be asked to review the disclosure and actively consent before any BVN/NIN is sent for verification.' : 'Monnify KYC is currently locked while HIRO STORE uses sandbox mode. No BVN/NIN is being collected or sent. We will enable the flow only after production KYC and the data notice are ready.'}</span></div></>}</div><div className="account-panel customer-session-panel"><div className="panel-heading"><h2>Active sessions</h2><span className="muted">{activeSessions.length} device(s)</span></div><p className="muted">Review devices signed in to your HIRO STORE account. You can sign out any other device here.</p>{activeSessions.length ? activeSessions.map(item => <div className="order-row" key={item.id}><div><b>{item.user_agent || 'Unknown browser'}</b><small>Last active: {new Date(item.last_seen_at).toLocaleString()}</small><small>Signed in: {new Date(item.created_at).toLocaleString()}</small></div><div>{item.is_current ? <span className="status-good">This device</span> : <button onClick={() => revokeCustomerSession(item.id)}>Sign out</button>}</div></div>) : <p className="muted">No active session details are available yet. Sign in again to register this device.</p>}</div><div className="account-panel customer-two-factor-panel"><div className="panel-heading"><h2>Two-factor authentication</h2><span className={twoFactorEnabled ? 'status-good' : 'muted'}>{twoFactorEnabled ? 'Enabled' : 'Disabled'}</span></div><p className="muted">Add a one-time email code after your password at sign-in. Codes expire after 10 minutes and can be used once.</p>{twoFactorEnabled ? <div className="two-factor-disable"><label className="form-field">Current password<input type="password" value={disableTwoFactorPassword} onChange={event => setDisableTwoFactorPassword(event.target.value)} /></label><button disabled={!disableTwoFactorPassword} onClick={disableTwoFactor}>Disable email 2FA</button></div> : twoFactorSetupToken ? <form onSubmit={confirmTwoFactorSetup} className="two-factor-setup"><label className="form-field">Six-digit setup code<input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={twoFactorSetupCode} onChange={event => setTwoFactorSetupCode(event.target.value.split('').filter((char) => char >= '0' && char <= '9').join('').slice(0, 6))} /></label><button className="primary-btn">Confirm and enable 2FA</button></form> : <button className="primary-btn" onClick={startTwoFactorSetup}>Enable email 2FA</button>}</div></>}
    {tab === 'Game accounts' && <div className="account-panel"><h2>Saved game accounts</h2><p className="muted">Keep player IDs and region details ready for your next top-up. These details are private to your account.</p>{savedAccounts.map(account => <div className="saved-account-row" key={account.id}><div><b>{account.label}</b><small>{launchCategories.find(category => category.id === account.categoryId)?.name || account.categoryId}</small><small>{Object.entries(account.fields).map(([key, value]) => `${key.replaceAll('_', ' ')}: ${value}`).join(' · ')}</small></div><button onClick={() => deleteGameAccount(account.id)}>Remove</button></div>)}<form className="saved-account-form" onSubmit={saveGameAccount}><h3>Add a game account</h3><label className="form-field">Game / region<select value={newAccount.categoryId} onChange={event => setNewAccount({ categoryId: event.target.value, label: newAccount.label, fields: {} })}>{launchCategories.filter(category => category.fields.length > 0).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label className="form-field">Account nickname<input required value={newAccount.label} onChange={event => setNewAccount({ ...newAccount, label: event.target.value })} placeholder="e.g. Main account" /></label>{launchCategories.find(category => category.id === newAccount.categoryId)?.fields.map(field => <label className="form-field" key={field.key}>{field.label}{field.type === 'select' ? <select required={field.required} value={newAccount.fields[field.key] || ''} onChange={event => setNewAccount({ ...newAccount, fields: { ...newAccount.fields, [field.key]: event.target.value } })}><option value="">Choose {field.label}</option>{field.options?.map(option => <option key={option}>{option}</option>)}</select> : <input required={field.required} value={newAccount.fields[field.key] || ''} onChange={event => setNewAccount({ ...newAccount, fields: { ...newAccount.fields, [field.key]: event.target.value } })} />}</label>)}<button className="primary-btn">Save game account ↗</button></form></div>}
    {tab === 'Support' && <div className="account-panel"><h2>Need a hand?</h2><p className="muted">Contact the HIRO STORE customer support team about orders, account access or a problem with your purchase. Your conversation is handled by our support team in the admin inbox.</p><Link className="primary-btn" href="/support">Open customer support ↗</Link></div>}
    {tab === 'Wishlist' && <div className="account-panel"><h2>Your saved offers</h2>{wishlist.length ? wishlist.map(item => <div className="order-row" key={item.id}><div><b>{item.title || item.offerId}</b><small>{launchCategories.find(category => category.id === item.categoryId)?.name || item.categoryId}</small></div><div><b>{item.retailPriceNgn > 0 ? `₦${item.retailPriceNgn.toLocaleString('en-NG')}` : 'Not priced'}</b><button className="wishlist-remove" onClick={async () => { const response = await apiFetch(`/api/account/wishlist/${item.id}`, { method: 'DELETE', credentials: 'include' }); if (response.ok) { setWishlist(items => items.filter(saved => saved.id !== item.id)); toast({ title: 'Removed from wishlist', description: item.title || item.offerId, kind: 'success' }); } else toast({ title: 'Could not remove wishlist item', description: 'Please try again.', kind: 'error' }); }}>Remove</button></div></div>) : <p className="muted">Save offers from the storefront and they will appear here.</p>}<Link className="text-link" href="/">Explore offers ↗</Link></div>}
    {tab === 'Account Locker' && <div className="account-panel"><div className="panel-heading"><h2>Purchased account locker</h2><span className="muted">{buyerTransactions.length} purchase(s)</span></div><p className="muted">Your purchased credentials unlock only after HIRO STORE verifies payment and the seller marks handover complete. Open a dispute if anything is wrong; do not confirm receipt until you have tested account access.</p>{buyerTransactions.length ? buyerTransactions.map(item => <article className="buyer-locker-card" key={item.id}><div className="panel-heading"><div><b>{item.listingTitle}</b><small>{item.publicRef} · {item.status.replaceAll('_', ' ')}</small></div><strong>₦{Number(item.salePriceNgn).toLocaleString('en-NG')}</strong><Link href={'/account/escrow/'+item.id}>Open escrow room ↗</Link></div>{['seller_handover_complete','buyer_confirmed','final_approved','payout_pending','payout_released'].includes(item.status) ? <button className="primary-btn" disabled={lockerBusyId === item.id} onClick={() => revealPurchasedAccount(item.id)}>{lockerBusyId === item.id ? 'Opening secure locker…' : 'Open credentials'}</button> : <p className="muted">Waiting for verified payment and seller handover.</p>}{revealedCredentials[item.id] && <div className="locker-credentials">{Object.entries(revealedCredentials[item.id]).filter(([, value]) => Boolean(value)).map(([key, value]) => <div key={key}><small>{key.replaceAll(/([A-Z])/g, ' $1').toUpperCase()}</small><code>{value}</code></div>)}</div>}{item.status === 'seller_handover_complete' && <button className="primary-btn" disabled={lockerBusyId === item.id} onClick={() => submitBuyerTransactionAction(item.id, 'buyer-confirm')}>Confirm receipt and account control</button>}{['funds_confirmed','seller_handover_complete','buyer_confirmed','final_approved','payout_pending'].includes(item.status) && <div className="locker-dispute"><label>Report a problem<textarea rows={2} value={disputeReasons[item.id] || ''} onChange={event => setDisputeReasons(current => ({ ...current, [item.id]: event.target.value }))} placeholder="Describe the issue (at least 10 characters)." /></label><button disabled={lockerBusyId === item.id || (disputeReasons[item.id] || '').trim().length < 10} onClick={() => submitBuyerTransactionAction(item.id, 'dispute')}>Open dispute</button></div>}<small className="muted">Warranty countdown will appear once the marketplace warranty duration is configured and published.</small></article>) : <p className="muted">Purchased game accounts and their secure handover details will appear here.</p>}</div>}
    {tab === 'Seller Panel' && <><div className="account-stat-grid wallet-stat-grid"><article><small>MY LISTINGS</small><b>{sellerListings.length}</b><span>All listing statuses</span></article><article><small>ACTIVE ESCROWS</small><b>{sellerTransactions.filter(item => !['payout_released','refunded','cancelled'].includes(item.status)).length}</b><span>Buyer payments and handovers in progress</span></article><article><small>PAID OUT</small><b>{sellerTransactions.filter(item => item.payoutStatus === 'paid').length}</b><span>Completed seller payouts</span></article></div><div className="account-panel"><div className="panel-heading"><h2>Listing manager</h2><Link href="/sell-account">Create a listing ↗</Link></div>{sellerListings.length ? sellerListings.map(item => <div className="order-row" key={item.id}><div><b>{item.title}</b><small>{item.publicRef} · {item.game}</small><small>{item.reviewReason || 'Listing status: ' + item.status.replaceAll('_', ' ')}</small></div><strong>₦{Number(item.askingPriceNgn).toLocaleString('en-NG')}</strong></div>) : <p className="muted">You have not submitted a game account listing yet. <Link href="/sell-account">Start selling ↗</Link></p>}</div><div className="account-panel"><h2>Escrow & payout tracker</h2>{sellerTransactions.length ? sellerTransactions.map(item => <div className="order-row" key={item.id}><div><b>{item.listingTitle}</b><small>{item.publicRef} · {item.status.replaceAll('_', ' ')}</small><small>Payout: {(item.payoutStatus || 'pending').replaceAll('_', ' ')}</small></div><div><b>₦{Number(item.sellerPayoutNgn).toLocaleString('en-NG')}</b><small>After 10% HIRO STORE fee</small><Link href={'/account/escrow/'+item.id}>Open escrow room ↗</Link></div></div>) : <p className="muted">Your buyer escrow transactions and payout updates will appear here. Seller payouts remain held until handover, buyer confirmation, identity-name matching and admin approval are complete.</p>}</div></>}
    {tab === 'Wallet & Funding' && <><div className="account-stat-grid wallet-stat-grid"><article><small>AVAILABLE BALANCE</small><b>₦{walletSummary.availableNgn.toLocaleString('en-NG')}</b><span>Ready to use in eligible wallet flows</span></article><article><small>LOCKED IN ESCROW</small><b>₦{walletSummary.escrowLockedNgn.toLocaleString('en-NG')}</b><span>Held while marketplace transactions are in progress</span></article></div><div className="account-panel"><div className="panel-heading"><h2>Dedicated deposit account</h2><span className="muted">Not active</span></div><p className="muted">Your dedicated Monnify account will appear here after identity verification is enabled in production. HIRO STORE will ask for your consent before requesting BVN or NIN. No real identity data is sent to the current sandbox integration.</p><Link href="/kyc-data-notice">Read the KYC and data notice ↗</Link></div><div className="account-panel"><div className="panel-heading"><h2>Wallet activity</h2><button onClick={() => loadWalletHistory().catch(() => undefined)}>Apply filters</button></div><div className="wallet-history-filters"><label>Type<select value={walletFilter} onChange={event => setWalletFilter(event.target.value)}><option value="">All activity</option><option value="deposit">Deposits</option><option value="escrow_lock">Escrow locked</option><option value="escrow_release">Escrow released</option><option value="escrow_refund">Escrow refunds</option><option value="purchase_debit">Purchases</option><option value="refund_credit">Refunds</option><option value="seller_payout">Seller payouts</option></select></label><label>From<input type="date" value={walletFrom} onChange={event => setWalletFrom(event.target.value)} /></label><label>To<input type="date" value={walletTo} onChange={event => setWalletTo(event.target.value)} /></label></div>{walletTransactions.length ? walletTransactions.map(item => <div className="order-row" key={item.id}><div><b>{item.description}</b><small>{item.event_type.replaceAll('_', ' ')} · {new Date(item.created_at).toLocaleString()}</small>{item.reference ? <small>Reference: {item.reference}</small> : null}</div><strong className={item.amount_ngn < 0 ? 'status-danger' : 'status-good'}>{item.amount_ngn < 0 ? '−' : '+'}₦{Math.abs(item.amount_ngn).toLocaleString('en-NG')}</strong></div>) : <p className="muted">No wallet activity matches these filters yet.</p>}</div></>}
    {tab === 'Hiro Coins' && <div className="account-panel"><h2>Your rewards wallet</h2><div className="coin-balance"><small>AVAILABLE HIRO COINS</small><b>{wallet?.coins?.balance?.toLocaleString('en-NG') ?? '0'}</b><span>{wallet?.coins?.enabled ? 'Your coins can be used at checkout when redemption is configured.' : 'Your welcome coins remain in your wallet. Redemption will be available once Hiro Coins are enabled.'}</span></div><h3>Coin activity</h3>{wallet?.coins?.transactions?.length ? wallet.coins.transactions.map((transaction, index) => <div className="order-row" key={`${transaction.createdAt}-${index}`}><div><b>{transaction.description}</b><small>{new Date(transaction.createdAt).toLocaleString()}</small></div><strong className={transaction.amount > 0 ? 'coin-positive' : 'coin-negative'}>{transaction.amount > 0 ? '+' : ''}{transaction.amount}</strong></div>) : <p className="muted">No coin transactions yet.</p>}</div>}
    {tab === 'My coupons' && <div className="account-panel"><h2>Available coupons</h2>{wallet?.coupons?.active?.length ? wallet.coupons.active.map(coupon => <div className="order-row" key={coupon.code}><div><b>{coupon.code}</b><small>{coupon.discountType === 'percent' ? `${coupon.discountValue}% off` : `₦${coupon.discountValue.toLocaleString('en-NG')} off`} · Minimum spend ₦{coupon.minOrderNgn.toLocaleString('en-NG')}</small></div><span>{coupon.endsAt ? `Ends ${new Date(coupon.endsAt).toLocaleDateString()}` : 'No expiry shown'}</span></div>) : <p className="muted">No active coupons at the moment.</p>}<h3>Coupon history</h3>{wallet?.coupons?.history?.length ? wallet.coupons.history.map((coupon, index) => <div className="order-row" key={`${coupon.code}-${index}`}><div><b>{coupon.code}</b><small>₦{coupon.discountNgn.toLocaleString('en-NG')} discount</small></div><span>{coupon.status}</span></div>) : <p className="muted">Your redeemed coupons will appear here.</p>}</div>}
    </section></div>{showFirstPurchaseReward && <div className="hiro-reward-backdrop" role="presentation"><section className="hiro-reward-modal" role="dialog" aria-modal="true" aria-labelledby="hiro-reward-title"><button type="button" className="hiro-support-close" aria-label="Close reward notice" onClick={() => { sessionStorage.setItem('hiro-first-purchase-bonus-seen', '1'); setShowFirstPurchaseReward(false); }}>×</button><div className="section-kicker">FIRST PURCHASE THANK YOU</div><h2 id="hiro-reward-title">You earned 5 Hiro Coins.</h2><p>Your one-time first completed purchase bonus has been added to your wallet: <strong>5 HC = ₦5</strong>.</p><p className="muted">This welcome bonus is for your first completed purchase and is not connected to leaving a review.</p><a className="text-link" href="https://www.trustpilot.com/review/hirostore.site" target="_blank" rel="noopener noreferrer">Share an honest review on Trustpilot ↗</a><button type="button" className="primary-btn" onClick={() => { sessionStorage.setItem('hiro-first-purchase-bonus-seen', '1'); setShowFirstPurchaseReward(false); }}>Continue</button></section></div>}</main>;
}

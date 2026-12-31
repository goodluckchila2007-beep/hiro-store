'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

type Message = { sender_role: string; sender_name: string; message: string; created_at: string };
type Conversation = { id: number; orderId?: string | null; status: string; createdAt: string };

export default function CustomerSupportPage() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [message, setMessage] = useState('');
  const [orderId, setOrderId] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const loadConversation = useCallback(async () => {
    try {
      const response = await apiFetch('/api/support/conversation', { credentials: 'include' });
      if (response.status === 401 || response.status === 403) { setAuthenticated(false); return; }
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to load support.');
      setAuthenticated(true);
      setConversation(data.conversation || null);
      setMessages(Array.isArray(data.messages) ? data.messages : []);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to load support.');
    }
  }, []);

  useEffect(() => {
    const requestedOrder = new URLSearchParams(window.location.search).get('orderId');
    if (requestedOrder) {
      setOrderId(requestedOrder.slice(0, 80));
      setMessage('Please help me with order ' + requestedOrder.slice(0, 80) + '.');
    }
  }, []);

  useEffect(() => { loadConversation(); }, [loadConversation]);

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clean = message.trim();
    if (!clean) return;
    setBusy(true); setNotice('');
    try {
      const response = await apiFetch('/api/support/conversation', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: clean, orderId: orderId.trim() || undefined })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to send your message.');
      setMessage(''); setNotice('Your message has been sent to customer support.');
      await loadConversation();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to send your message.');
    } finally { setBusy(false); }
  }

  return <main className="account-auth-page">
    <header className="account-page-header"><Link className="brand" href="/"><span className="brand-mark">H</span><span>hiro<span className="brand-light">store</span><small>YOUR GAME. YOUR WORLD.</small></span></Link><Link className="quiet-btn" href="/account">My account ↗</Link></header>
    <section className="auth-card" style={{ width: 'min(760px, 100%)' }}>
      <div className="section-kicker">HIRO PLAYER CARE</div>
      <h1>How can we help?</h1>
      <p className="muted">Send our customer support team a message about your account, order, payment or game top-up. Our team will reply in this conversation.</p>
      {authenticated === false ? <div className="account-panel"><p>Please sign in to contact support and view your conversation history.</p><Link className="primary-btn" href="/account?next=support">Sign in to get support ↗</Link></div> :
      authenticated === null ? <p className="muted">Checking your account…</p> :
      <>
        <div className="account-panel" style={{ margin: '22px 0' }}>
          <div className="panel-heading"><h2>Your support conversation</h2><span className="status-pill">{conversation?.status || 'New request'}</span></div>
          {conversation && <p className="muted">Conversation #{conversation.id}{conversation.orderId ? ' · Order ' + conversation.orderId : ''}</p>}
          <div aria-live="polite" style={{ display: 'grid', gap: 12, maxHeight: 360, overflowY: 'auto', padding: '12px 0' }}>
            {messages.length ? messages.map((item, index) => <article key={item.created_at + '-' + index} style={{ padding: 14, borderRadius: 12, background: item.sender_role === 'customer' ? 'var(--surface, #f3f5f8)' : 'var(--surface-2, #e8eef8)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 6 }}><b>{item.sender_role === 'customer' ? 'You' : 'HIRO Support'}</b><small>{item.created_at ? new Date(item.created_at).toLocaleString() : ''}</small></div>
              <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{item.message}</p>
            </article>) : <p className="muted">No messages yet. Send us a message and our team will pick it up.</p>}
          </div>
          <button type="button" className="quiet-btn" onClick={loadConversation}>Refresh conversation ↻</button>
        </div>
        <form onSubmit={sendMessage} className="auth-form">
          <label className="form-field">Order reference (optional)<input value={orderId} onChange={event => setOrderId(event.target.value)} placeholder="Your HIRO order reference" /></label>
          <label className="form-field">Your message<textarea required maxLength={3000} rows={5} value={message} onChange={event => setMessage(event.target.value)} placeholder="Tell us what you need help with…" /></label>
          <small className="muted">{message.length}/3000 characters</small>
          {notice && <p className="form-notice" role="status">{notice}</p>}
          <button className="primary-btn" type="submit" disabled={busy || !message.trim()}>{busy ? 'Sending…' : 'Send to customer support ↗'}</button>
        </form>
      </>}
      {notice && authenticated !== true && <p className="form-notice" role="status">{notice}</p>}
      <p className="muted" style={{ marginTop: 18 }}>Support conversations are private to your account and are handled by the HIRO STORE support team.</p>
    </section>
  </main>;
}

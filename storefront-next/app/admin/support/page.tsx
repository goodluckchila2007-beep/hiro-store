'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { API_BASE, apiFetch } from '@/lib/api-client';

type Conversation = {
  id: number;
  userId: number;
  orderId: string | null;
  status: 'Open' | 'Resolved';
  refundStatus: string;
  customerName: string;
  customerEmail: string;
  lastMessage: string;
  createdAt: string;
  updatedAt: string;
};
type Message = {
  sender_role: 'customer' | 'admin';
  sender_name: string;
  message: string;
  created_at: string;
};

const API = API_BASE;

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function AdminSupportPage() {
  const [checking, setChecking] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [adminName, setAdminName] = useState('');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [filter, setFilter] = useState<'Open' | 'Resolved' | 'All'>('Open');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');

  const loadConversations = useCallback(async () => {
    setLoadingList(true);
    try {
      const response = await fetch(`${API}/api/admin/support/conversations`, { credentials: 'include', headers: { Accept: 'application/json' } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to load support inbox.');
      const rows = Array.isArray(data.conversations) ? data.conversations as Conversation[] : [];
      setConversations(rows);
      setSelectedId(current => current && rows.some(row => row.id === current) ? current : (rows.find(row => row.status === 'Open')?.id ?? rows[0]?.id ?? null));
      setNotice('');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to load support inbox.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API}/api/admin/session`, { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.authenticated || data.user?.role !== 'admin') throw new Error('Admin sign-in is required.');
        if (!cancelled) {
          setAuthorized(true);
          setAdminName(data.user.name || data.user.email || 'Administrator');
        }
      })
      .catch(() => { if (!cancelled) setAuthorized(false); })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (authorized) loadConversations();
  }, [authorized, loadConversations]);

  useEffect(() => {
    if (!authorized) return;
    const timer = window.setInterval(() => { loadConversations(); }, 30000);
    return () => window.clearInterval(timer);
  }, [authorized, loadConversations]);

  useEffect(() => {
    if (!authorized || !selectedId) { setMessages([]); return; }
    let cancelled = false;
    setLoadingMessages(true);
    fetch(`${API}/api/admin/support/conversations/${selectedId}/messages`, { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.message || 'Unable to load conversation messages.');
        if (!cancelled) setMessages(Array.isArray(data.messages) ? data.messages : []);
      })
      .catch(error => { if (!cancelled) setNotice(error instanceof Error ? error.message : 'Unable to load messages.'); })
      .finally(() => { if (!cancelled) setLoadingMessages(false); });
    return () => { cancelled = true; };
  }, [authorized, selectedId]);

  useEffect(() => {
    if (!authorized || !selectedId) return;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`${API}/api/admin/support/conversations/${selectedId}/messages`, { credentials: 'include', headers: { Accept: 'application/json' } });
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.success) setMessages(Array.isArray(data.messages) ? data.messages : []);
      } catch { /* keep the last loaded messages visible during a temporary network issue */ }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [authorized, selectedId]);

  const visibleConversations = useMemo(
    () => conversations.filter(row => filter === 'All' || row.status === filter),
    [conversations, filter]
  );
  const selected = conversations.find(row => row.id === selectedId) || null;
  const openCount = conversations.filter(row => row.status === 'Open').length;

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !draft.trim() || sending) return;
    setSending(true);
    setNotice('');
    try {
      const response = await apiFetch(`/api/admin/support/conversations/${selectedId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: draft.trim() })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to send reply.');
      setDraft('');
      const messagesResponse = await fetch(`${API}/api/admin/support/conversations/${selectedId}/messages`, { credentials: 'include' });
      const messagesData = await messagesResponse.json().catch(() => ({}));
      if (messagesResponse.ok && messagesData.success) setMessages(Array.isArray(messagesData.messages) ? messagesData.messages : []);
      await loadConversations();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to send reply.');
    } finally {
      setSending(false);
    }
  }

  async function updateStatus(status: 'Open' | 'Resolved') {
    if (!selectedId) return;
    setNotice('');
    try {
      const response = await apiFetch(`/api/admin/support/conversations/${selectedId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to update conversation.');
      await loadConversations();
      setNotice(status === 'Resolved' ? 'Conversation marked as resolved.' : 'Conversation reopened.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to update conversation.');
    }
  }

  if (checking) return <main className="admin-support-auth"><p>Checking administrator access…</p></main>;
  if (!authorized) return <main className="admin-support-auth"><section><span className="admin-support-mark">H</span><p className="admin-support-eyebrow">HIRO STORE · SUPPORT DESK</p><h1>Administrator sign-in required</h1><p>Sign in with an administrator account, then return to the support inbox.</p><Link href="/account" className="admin-support-primary">Go to sign in ↗</Link><Link href="/" className="admin-support-back">Back to storefront</Link></section></main>;

  return <main className="admin-support-page">
    <header className="admin-support-header">
      <div className="admin-support-brand"><span className="admin-support-mark">H</span><div><b>HIRO STORE</b><small>SUPPORT OPERATIONS</small></div></div>
      <div className="admin-support-header-right"><span>Signed in as {adminName}</span><Link href="/admin">Dashboard</Link><Link href="/">View storefront ↗</Link></div>
    </header>
    <section className="admin-support-titlebar"><div><p className="admin-support-eyebrow">CUSTOMER CARE / INBOX</p><h1>Support inbox</h1><p>Reply to customer questions, follow order issues and close resolved conversations.</p></div><div className="admin-support-open-count"><b>{openCount}</b><span>OPEN CONVERSATIONS</span></div></section>
    {notice && <p className="admin-support-notice" role="status">{notice}</p>}
    <section className="admin-support-workspace">
      <aside className="admin-support-queue">
        <div className="admin-support-queue-top"><b>Conversations</b><button type="button" onClick={loadConversations} disabled={loadingList}>{loadingList ? 'Refreshing…' : '↻ Refresh'}</button></div>
        <div className="admin-support-filters">{(['Open', 'Resolved', 'All'] as const).map(value => <button type="button" key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{value}</button>)}</div>
        <div className="admin-support-list">
          {visibleConversations.map(row => <button type="button" key={row.id} className={selectedId === row.id ? 'admin-support-thread selected' : 'admin-support-thread'} onClick={() => setSelectedId(row.id)}>
            <span className="admin-support-thread-line"><b>{row.customerName || row.customerEmail || `Customer #${row.userId}`}</b><i className={row.status === 'Open' ? 'open' : 'resolved'}>{row.status}</i></span>
            <small>{row.customerEmail}</small>
            {row.orderId && <small>Order {row.orderId}</small>}
            <span className="admin-support-preview">{row.lastMessage || 'No messages yet'}</span>
            <time>{formatDate(row.updatedAt)}</time>
          </button>)}
          {!loadingList && visibleConversations.length === 0 && <p className="admin-support-empty">No {filter.toLowerCase()} conversations.</p>}
        </div>
      </aside>
      <section className="admin-support-detail">
        {!selected ? <div className="admin-support-empty-detail"><span>✉</span><h2>Select a conversation</h2><p>Choose a customer thread from the inbox to read and reply.</p></div> : <>
          <header className="admin-support-detail-head"><div><p className="admin-support-eyebrow">CONVERSATION #{selected.id}</p><h2>{selected.customerName || selected.customerEmail}</h2><p>{selected.customerEmail}{selected.orderId ? ` · Order ${selected.orderId}` : ' · General enquiry'}</p></div><div className="admin-support-detail-actions"><span className={selected.status === 'Open' ? 'open' : 'resolved'}>{selected.status}</span>{selected.status === 'Open' ? <button type="button" onClick={() => updateStatus('Resolved')}>Resolve</button> : <button type="button" onClick={() => updateStatus('Open')}>Reopen</button>}</div></header>
          <div className="admin-support-messages" aria-live="polite">
            {loadingMessages ? <p className="admin-support-empty">Loading conversation…</p> : messages.map((message,index) => <article key={`${message.created_at}-${index}`} className={message.sender_role === 'admin' ? 'admin-support-message from-admin' : 'admin-support-message from-customer'}><div><b>{message.sender_role === 'admin' ? 'Hiro Store Support' : message.sender_name}</b><time>{formatDate(message.created_at)}</time></div><p>{message.message}</p></article>)}
            {!loadingMessages && messages.length === 0 && <p className="admin-support-empty">This conversation has no messages.</p>}
          </div>
          <form className="admin-support-reply" onSubmit={sendReply}><label htmlFor="admin-support-reply">Your reply</label><textarea id="admin-support-reply" value={draft} onChange={event => setDraft(event.target.value)} maxLength={3000} rows={4} placeholder="Write a helpful reply…" /><div><small>{draft.length}/3000 characters · Replies reopen resolved conversations.</small><button type="submit" disabled={sending || !draft.trim()}>{sending ? 'Sending…' : 'Send reply ↗'}</button></div></form>
        </>}
      </section>
    </section>
    <footer className="admin-support-footer">Customer messages are private. Only authorised administrators can access this inbox.</footer>
  </main>;
}

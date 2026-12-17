'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

type Listing = { id: number; publicRef: string; game: string; title: string; description: string; askingPriceNgn: number; createdAt: string };
const money = (n: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(n);
function whatsappEnquiry(listing: Listing) {
  const message = 'Hello HIRO STORE, I am interested in game account ' + listing.publicRef + ' (' + listing.title + ') listed at ' + money(listing.askingPriceNgn) + '. Please share the next steps.';
  return 'https://wa.me/2347057484714?text=' + encodeURIComponent(message);
}

export default function GameAccountsPage() {
  const [listings, setListings] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [openEnquiry, setOpenEnquiry] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    apiFetch('/api/game-account-listings', { credentials: 'include' })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.message || 'Unable to load listings.');
        setListings(data.listings || []);
      })
      .catch(error => setNotice(error instanceof Error ? error.message : 'Unable to load listings.'))
      .finally(() => setLoading(false));
  }, []);

  async function sendEnquiry(event: FormEvent<HTMLFormElement>, listing: Listing) {
    event.preventDefault();
    setSending(true); setNotice('');
    try {
      const response = await apiFetch('/api/game-account-listings/' + listing.id + '/enquiries', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        if (response.status === 401 || response.status === 403) throw new Error('Sign in with a verified email address to send an enquiry.');
        throw new Error(data.message || 'Unable to send your enquiry.');
      }
      setMessage(''); setOpenEnquiry(null);
      setNotice('Your enquiry for ' + listing.publicRef + ' has been sent to the HIRO STORE team.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to send your enquiry.');
    } finally { setSending(false); }
  }

  return <main className="hiro-market-page">
    <header><Link href="/" className="hiro-market-brand">HIRO STORE</Link><nav><Link href="/sell-account">Sell an account</Link><Link href="/account">My account</Link></nav></header>
    <section className="hiro-market-hero"><p className="hiro-market-kicker">PLAYER-TO-PLAYER MARKETPLACE</p><h1>Game accounts.</h1><p>Browse listings reviewed by the HIRO STORE team. Send a private enquiry or contact our team on WhatsApp.</p></section>
    <section className="hiro-market-cards">
      {loading ? <p>Loading approved listings…</p> : listings.length ? listings.map(listing => <article key={listing.id}>
        <span>{listing.game}</span><h2>{listing.title}</h2><p>{listing.description}</p><strong>{money(listing.askingPriceNgn)}</strong><small>{listing.publicRef}</small>
        <button type="button" className="hiro-market-primary" onClick={() => { setOpenEnquiry(openEnquiry === listing.id ? null : listing.id); setNotice(''); setMessage(''); }}>Send private enquiry</button>
        <a href={whatsappEnquiry(listing)} target="_blank" rel="noreferrer">Enquire on WhatsApp ↗</a>
        {openEnquiry === listing.id && <form className="hiro-market-form" onSubmit={event => sendEnquiry(event, listing)}>
          <label>Your enquiry<textarea required minLength={5} maxLength={2000} rows={4} value={message} onChange={event => setMessage(event.target.value)} placeholder="Ask a question about this listing…" /></label>
          <small>Sign in with a verified email address to send. Your contact details are not shown publicly.</small>
          <button className="hiro-market-primary" disabled={sending || message.trim().length < 5}>{sending ? 'Sending…' : 'Submit enquiry'}</button>
          <Link href="/account">Sign in / create account ↗</Link>
        </form>}
      </article>) : <div className="hiro-market-empty">No approved game-account listings are available yet.</div>}
    </section>
    {notice && <p className="hiro-market-notice" role="status">{notice}</p>}
  </main>;
}

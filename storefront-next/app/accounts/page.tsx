'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { API_BASE, apiFetch } from '@/lib/api-client';

type Listing = { id: number; publicRef: string; game: string; title: string; description: string; askingPriceNgn: number; skinCount?: number; highestRank?: string; accountRegion?: string; photos?: {id:number;mimeType:string}[]; createdAt: string };
const money = (n: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(n);

export default function GameAccountsPage() {
  const [listings, setListings] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [maintenanceMode, setMaintenanceMode] = useState(false);

  useEffect(() => {
    apiFetch('/api/storefront/status').then(r=>r.ok?r.json():null).then(data=>setMaintenanceMode(Boolean(data?.maintenanceMode))).catch(()=>undefined);
    apiFetch('/api/game-account-listings', { credentials: 'include' })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.message || 'Unable to load listings.');
        setListings(data.listings || []);
      })
      .catch(error => setNotice(error instanceof Error ? error.message : 'Unable to load listings.'))
      .finally(() => setLoading(false));
  }, []);

  async function pay(listing: Listing) {
    if(maintenanceMode){setNotice('HIRO STORE is temporarily in maintenance. Account purchases are paused.');return;}
    setBusy(listing.id); setNotice('');
    try {
      const response = await apiFetch('/api/game-account-listings/' + listing.id + '/purchase', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        if (response.status === 401 || response.status === 403) throw new Error('Sign in with a verified customer account before purchasing.');
        throw new Error(data.message || 'Unable to start this purchase.');
      }
      window.location.assign('/account/game-account-transactions?transaction=' + data.transaction.id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to start this purchase.');
    } finally { setBusy(null); }
  }

  return <main className="hiro-market-page">
    <header><Link href="/" className="hiro-market-brand">HIRO STORE</Link><nav><Link href="/sell-account">Sell an account</Link><Link href="/account/game-account-transactions">My transactions</Link><Link href="/account">My account</Link></nav></header>
    <section className="hiro-market-hero"><p className="hiro-market-kicker">PLAYER-TO-PLAYER MARKETPLACE</p><h1>Game accounts.</h1><p>Browse approved listings. Pay HIRO STORE by bank transfer; our admin team independently verifies funds before the private buyer/seller transaction room opens.</p></section>
    <section className="hiro-market-cards">
      {loading ? <p>Loading approved listings…</p> : listings.length ? listings.map(listing => <article key={listing.id}>
        <span>{listing.game}</span><h2>{listing.title}</h2>{Boolean(listing.photos?.length)&&<div className="hiro-account-listing-photos">{listing.photos?.map(photo=><img key={photo.id} src={`${API_BASE}/api/game-account-listings/${listing.id}/photos/${photo.id}`} alt={`${listing.title} account screenshot`} loading="lazy"/>)}</div>}<p>{listing.description}</p><p><b>Skins:</b> {listing.skinCount ?? 'Not provided'} · <b>Highest rank:</b> {listing.highestRank || 'Not provided'} · <b>Region:</b> {listing.accountRegion || 'Not provided'}</p><strong>{money(listing.askingPriceNgn)}</strong><small>{listing.publicRef}</small>
        <button type="button" className="hiro-market-primary" disabled={busy === listing.id || maintenanceMode} onClick={() => pay(listing)}>{maintenanceMode ? 'Purchases temporarily paused' : busy === listing.id ? 'Starting secure transaction…' : 'Pay via HIRO STORE'}</button>
        <small>Bank details are shown after sign-in. A receipt screenshot alone does not confirm payment.</small>
      </article>) : <div className="hiro-market-empty">No approved game-account listings are available yet.</div>}
    </section>
    {notice && <p className="hiro-market-notice" role="status">{notice}</p>}
  </main>;
}

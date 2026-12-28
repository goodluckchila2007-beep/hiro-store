'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

type TestOrder = {
  orderId: string;
  createdAt: string;
  paidAt: string;
  paymentReference: string;
  amountNgn: number;
  title: string;
  categoryId: string;
  offerId: string;
  quantity: number;
  nexusProductId: string;
};

export default function NexusControlledTestPage() {
  const [checking, setChecking] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [orders, setOrders] = useState<TestOrder[]>([]);
  const [balance, setBalance] = useState<any>(null);
  const [balanceError, setBalanceError] = useState('');
  const [balanceConfirmed, setBalanceConfirmed] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [outcome, setOutcome] = useState<any>(null);

  const loadBalance = useCallback(async () => {
    setBalanceError('');
    const response = await apiFetch('/api/admin/nexus/balance', { credentials: 'include', headers: { Accept: 'application/json' } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success || data.balance == null) throw new Error(data.message || 'Could not verify the current Nexus production balance.');
    setBalance(data.balance);
  }, []);

  const loadOrders = useCallback(async () => {
    const response = await apiFetch('/api/admin/nexus/controlled-test/orders', {
      credentials: 'include',
      headers: { Accept: 'application/json' }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) throw new Error(data.message || 'Could not load eligible paid test orders.');
    const nextOrders = Array.isArray(data.orders) ? data.orders : [];
    setOrders(nextOrders);
    setSelectedOrder(current => nextOrders.some((order: TestOrder) => order.orderId === current)
      ? current : nextOrders[0]?.orderId || '');
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await apiFetch('/api/admin/session', { credentials: 'include' });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.authenticated) throw new Error('Administrator sign-in required.');
        if (!active) return;
        setAuthorized(true);
        const checks = await Promise.allSettled([loadOrders(), loadBalance()]);
        const balanceCheck = checks[1];
        if (balanceCheck.status === 'rejected' && active) setBalanceError(balanceCheck.reason instanceof Error ? balanceCheck.reason.message : 'Nexus balance could not be checked.');
      } catch (error) {
        if (active) setNotice(error instanceof Error ? error.message : 'Unable to open Nexus test controls.');
      } finally {
        if (active) setChecking(false);
      }
    })();
    return () => { active = false; };
  }, [loadOrders, loadBalance]);

  async function submitTest() {
    if (!selectedOrder || confirmation !== 'SUBMIT ONE TEST ORDER') return;
    setBusy(true);
    setNotice('');
    setOutcome(null);
    try {
      const response = await apiFetch('/api/admin/nexus/controlled-test/orders/' + encodeURIComponent(selectedOrder) + '/submit', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation, balanceConfirmed: true })
      });
      const data = await response.json().catch(() => ({}));
      setOutcome(data);
      if (!response.ok || !data.success) throw new Error(data.message || 'The controlled Nexus test was blocked.');
      setNotice(data.message || 'Nexus test request completed.');
      setConfirmation('');
      await loadOrders();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The controlled Nexus test failed.');
    } finally {
      setBusy(false);
    }
  }

  if (checking) return <main className="min-h-screen bg-slate-50 p-8 text-slate-700">Checking administrator session…</main>;
  if (!authorized) return <main className="min-h-screen bg-slate-50 p-8 text-slate-800"><h1 className="text-2xl font-semibold">Owner access required</h1><p className="my-3">{notice || 'Sign in to continue.'}</p><Link className="underline" href="/admin/login">Admin sign in</Link></main>;

  const selected = orders.find(order => order.orderId === selectedOrder);

  return (
    <main className="min-h-screen bg-slate-50 px-5 py-8 text-slate-900">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-xs font-semibold tracking-widest text-blue-700">HIRO STORE / OWNER CONTROLS</p><h1 className="mt-2 text-3xl font-semibold">Nexus production test</h1><p className="mt-2 text-sm text-slate-600">Use your own Monnify sandbox-paid order to make one controlled request to Nexus production.</p></div>
          <Link href="/admin" className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium">Back to admin</Link>
        </div>

        <section className="rounded-xl border border-amber-300 bg-amber-50 p-5">
          <h2 className="font-semibold text-amber-950">Production supplier warning</h2>
          <p className="mt-2 text-sm leading-6 text-amber-900">This sends a real request to Nexus production. If the Nexus balance has funds, the supplier may process the order and deduct the cost. Check the live balance below and proceed only if it is empty. Monnify remains sandbox; automatic fulfilment for normal customer orders stays disabled.</p>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Live Nexus production balance</h2><button type="button" onClick={() => loadBalance().catch(error => setBalanceError(error.message))} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Refresh balance</button></div>
          {balanceError ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{balanceError}</p> : balance == null ? <p className="text-sm text-slate-600">Checking Nexus production balance…</p> : <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-slate-950 p-4 text-xs text-slate-100">{JSON.stringify(balance, null, 2)}</pre>}
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={balanceConfirmed} onChange={event => setBalanceConfirmed(event.target.checked)} disabled={Boolean(balanceError) || balance == null} className="mt-1" /><span>I checked the live balance above and confirm it is empty. I understand that an available balance could allow Nexus to process and charge this production order.</span></label>
        </section>

        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">Eligible paid test orders</h2><button type="button" onClick={() => loadOrders().catch(error => setNotice(error.message))} className="rounded-md border border-slate-300 px-3 py-2 text-sm">Refresh</button></div>
          <p className="text-sm text-slate-600">Only your own orders with a verified NGN Monnify payment, exactly one Nexus product, quantity one, and no previous supplier submission are listed.</p>
          {orders.length === 0 ? <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">No eligible orders yet. Place and complete one Monnify sandbox checkout while signed in to your owner account first.</p> : (
            <div className="space-y-3">
              <label className="block text-sm font-medium">Select the paid test order
                <select value={selectedOrder} onChange={event => setSelectedOrder(event.target.value)} className="mt-2 w-full rounded-md border border-slate-300 bg-white p-3">
                  {orders.map(order => <option key={order.orderId} value={order.orderId}>{order.orderId} — {order.title} — ₦{Number(order.amountNgn).toLocaleString('en-NG')}</option>)}
                </select>
              </label>
              {selected && <div className="rounded-lg bg-slate-50 p-4 text-sm">
                <p><b>Product:</b> {selected.title}</p><p><b>Nexus product:</b> {selected.nexusProductId}</p><p><b>Quantity:</b> {selected.quantity}</p><p><b>Payment reference:</b> {selected.paymentReference}</p><p><b>Paid:</b> {selected.paidAt ? new Date(selected.paidAt).toLocaleString() : '—'}</p>
              </div>}
              <label className="block text-sm font-medium">Type <span className="font-mono">SUBMIT ONE TEST ORDER</span> to authorize the supplier request
                <input value={confirmation} onChange={event => setConfirmation(event.target.value)} placeholder="SUBMIT ONE TEST ORDER" className="mt-2 w-full rounded-md border border-slate-300 p-3 font-mono" />
              </label>
              <button type="button" disabled={busy || !selectedOrder || confirmation !== 'SUBMIT ONE TEST ORDER' || !balanceConfirmed || Boolean(balanceError) || balance == null} onClick={submitTest} className="rounded-md bg-blue-700 px-5 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Submitting one production test…' : 'Submit one test order to Nexus'}</button>
            </div>
          )}
          {notice && <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm">{notice}</p>}
        </section>

        {outcome && <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-semibold">Supplier response record</h2><pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-slate-950 p-4 text-xs text-slate-100">{JSON.stringify(outcome, null, 2)}</pre></section>}
      </div>
    </main>
  );
}

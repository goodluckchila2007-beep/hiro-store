'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

type PaymentState = 'checking' | 'paid' | 'pending' | 'failed' | 'error';
type Fulfillment = {
  order: { orderId: string; status: string; amountCharged: number; currency: string; paidAt?: string | null };
  payment: { paymentReference: string; transactionReference?: string | null; amountNgn: number; paymentStatus: string } | null;
  items: Array<{ id: number; title: string; price: number; quantity: number; fulfillmentStatus: string; supplierStatus?: string | null; submissionState?: string | null }>;
  refund: { eligible: boolean; amountNgn: number; credited: boolean; creditedAt?: string | null };
};

const money = (value: number) => '₦' + Math.max(0, Number(value) || 0).toLocaleString('en-NG', { maximumFractionDigits: 0 });

export default function PaymentReturnPage() {
  const [state, setState] = useState<PaymentState>('checking');
  const [message, setMessage] = useState('Confirming your payment directly with Monnify…');
  const [orderId, setOrderId] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [fulfillment, setFulfillment] = useState<Fulfillment | null>(null);
  const [refundBusy, setRefundBusy] = useState(false);
  const [refundMessage, setRefundMessage] = useState('');

  const loadFulfillment = useCallback(async (id: string) => {
    const response = await apiFetch('/api/orders/' + encodeURIComponent(id) + '/fulfillment', { credentials: 'include', headers: { Accept: 'application/json' } });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.success) setFulfillment(data as Fulfillment);
  }, []);

  const verify = useCallback(async (reference: string) => {
    setState('checking');
    setMessage('Confirming your payment directly with Monnify…');
    try {
      const response = await apiFetch('/api/payments/monnify/verify?paymentReference=' + encodeURIComponent(reference), {
        credentials: 'include', headers: { Accept: 'application/json' }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Payment status could not be confirmed.');
      const id = String(data.orderId || '');
      setOrderId(id);
      if (data.paid === true && data.paymentStatus === 'PAID') {
        setState('paid');
        setMessage('Payment verified. HIRO STORE is checking and dispatching your order.');
        if (id) await loadFulfillment(id);
      } else if (['PENDING', 'INITIALIZING'].includes(String(data.paymentStatus || '').toUpperCase())) {
        setState('pending');
        setMessage('Monnify has not confirmed payment yet. Keep this page and check again shortly. Do not pay a second time.');
      } else {
        setState('failed');
        setMessage('Payment has not been confirmed. Your order has not been marked as paid. Contact support if money was deducted.');
      }
    } catch (error) {
      setState('error');
      setMessage(error instanceof Error ? error.message : 'Payment verification is temporarily unavailable.');
    }
  }, [loadFulfillment]);

  useEffect(() => {
    const reference = new URLSearchParams(window.location.search).get('paymentReference') || '';
    setPaymentReference(reference);
    if (!reference) { setState('error'); setMessage('The payment reference is missing. Open your order history or contact support.'); return; }
    void verify(reference);
  }, [verify]);

  useEffect(() => {
    if (!orderId || state !== 'paid') return;
    const timer = window.setInterval(() => { void loadFulfillment(orderId); }, 2500);
    return () => window.clearInterval(timer);
  }, [orderId, state, loadFulfillment]);

  const claimRefund = async () => {
    if (!orderId || refundBusy) return;
    setRefundBusy(true); setRefundMessage('');
    try {
      const response = await apiFetch('/api/orders/' + encodeURIComponent(orderId) + '/fulfillment/refund', { method: 'POST', credentials: 'include', headers: { Accept: 'application/json' } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Refund could not be posted.');
      setRefundMessage('Credited ' + money(Number(data.amountNgn)) + ' to your HIRO balance.');
      await loadFulfillment(orderId);
    } catch (error) { setRefundMessage(error instanceof Error ? error.message : 'Refund could not be posted.'); }
    finally { setRefundBusy(false); }
  };

  useEffect(() => {
    if (state === 'paid' && orderId && fulfillment?.refund?.eligible && !fulfillment.refund.credited && !refundBusy) {
      void claimRefund();
    }
  }, [state, orderId, fulfillment?.refund?.eligible, fulfillment?.refund?.credited, refundBusy]);

  const items = fulfillment?.items || [];
  const delivered = items.length > 0 && items.every(item => String(item.supplierStatus || item.fulfillmentStatus).toLowerCase() === 'completed');
  const failed = items.some(item => String(item.supplierStatus || item.fulfillmentStatus).toLowerCase() === 'failed');
  const dispatching = items.some(item => ['pending', 'processing'].includes(String(item.supplierStatus || item.fulfillmentStatus).toLowerCase()) || !item.supplierStatus && !['completed', 'failed'].includes(String(item.fulfillmentStatus).toLowerCase()));

  return (
    <main className="hiro-checkout-status min-h-screen bg-[#f5f7fb] px-5 py-12 text-[#17243c]">
      <section className="mx-auto max-w-2xl rounded-3xl border border-[#e4eaf3] bg-white p-6 shadow-sm sm:p-8">
        <p className="text-xs font-semibold tracking-[0.22em] text-[#64748b]">HIRO STORE / ORDER TRACKING</p>
        <h1 className="mt-4 text-3xl font-semibold">Your order</h1>
        <p className="mt-4 text-base leading-7 text-[#526079]" role="status" aria-live="polite">{message}</p>
        {orderId && <p className="mt-5 rounded-xl bg-[#f3f6fb] p-4 text-sm">Order reference: <strong className="hiro-tabular">{orderId}</strong></p>}
        {paymentReference && <p className="mt-3 break-all text-xs text-[#718096]">Payment reference: {paymentReference}</p>}
        {state === 'checking' && <div className="hiro-progress mt-6 h-1.5 overflow-hidden rounded-full bg-[#e8edf5]"><div className="h-full w-2/3 rounded-full bg-[#5279bd]" /></div>}
        {(state === 'pending' || state === 'error') && paymentReference && <button onClick={() => void verify(paymentReference)} className="mt-6 rounded-full bg-[#172b50] px-6 py-3 text-sm font-semibold text-white">Check payment again</button>}
        {state === 'paid' && (
          <>
            <ol className="hiro-fulfillment-steps mt-8 grid gap-3 sm:grid-cols-3" aria-label="Order progress">
              <li className="is-done"><span>01</span><b>Payment verified</b><small>Monnify confirmation</small></li>
              <li className={delivered || dispatching || failed ? 'is-active' : ''}><span>02</span><b>Dispatching</b><small>{dispatching ? 'Supplier processing' : failed ? 'Supplier reported a failure' : delivered ? 'Dispatch complete' : 'Preparing dispatch'}</small></li>
              <li className={delivered ? 'is-done' : ''}><span>03</span><b>Delivered</b><small>{delivered ? 'Delivery confirmed' : 'Awaiting supplier confirmation'}</small></li>
            </ol>
            <section className="mt-7 rounded-2xl border border-[#e4eaf3] p-4 sm:p-5">
              <h2 className="font-semibold">Live fulfilment</h2>
              <div className="mt-3 grid gap-3">
                {items.map(item => <div key={item.id} className="flex items-center justify-between gap-3 border-b border-[#edf0f5] pb-3 text-sm last:border-0 last:pb-0">
                  <div><b>{item.title}</b><p className="mt-1 text-xs text-[#718096]">Quantity {item.quantity}</p></div>
                  <span className="hiro-status-chip">{item.supplierStatus || item.fulfillmentStatus || 'Queued'}</span>
                </div>)}
                {!items.length && <p className="text-sm text-[#718096]">Your order is being prepared for dispatch. This status refreshes automatically.</p>}
              </div>
            </section>
            {delivered && <section className="mt-6 rounded-2xl border border-[#b8e3ca] bg-[#f1faf4] p-5 text-[#17643e]">
              <h2 className="text-lg font-semibold">Delivered — thank you!</h2>
              <p className="mt-2 text-sm">Your receipt is ready. Keep your order reference for future support.</p>
              <div className="mt-4 grid gap-2 border-t border-[#d7eee0] pt-4 text-sm">
                <div className="flex justify-between gap-4"><span>Order</span><b>{orderId}</b></div>
                <div className="flex justify-between gap-4"><span>Payment</span><b>Monnify · Confirmed</b></div>
                <div className="flex justify-between gap-4"><span>Total paid</span><b className="hiro-tabular">{money(Number(fulfillment?.payment?.amountNgn || 0))}</b></div>
              </div>
            </section>}
            {failed && fulfillment?.refund && (
              <section className="mt-6 rounded-2xl border border-[#f0d2ca] bg-[#fff8f6] p-5">
                <h2 className="font-semibold text-[#8e3829]">Fulfilment needs attention</h2>
                <p className="mt-2 text-sm text-[#70463e]">{fulfillment.refund.credited ? 'Your refund has been credited.' : 'A supplier-confirmed failed item is eligible for a HIRO balance refund.'}</p>
                <p className="mt-3 text-2xl font-bold hiro-tabular">{money(fulfillment.refund.amountNgn)}</p>
                {!fulfillment.refund.credited && fulfillment.refund.eligible && <button disabled={refundBusy} onClick={() => void claimRefund()} className="mt-4 rounded-full bg-[#172b50] px-5 py-3 text-sm font-semibold text-white">{refundBusy ? 'Crediting…' : 'Credit HIRO balance'}</button>}
                {fulfillment.refund.credited && <p className="mt-3 text-sm font-semibold text-[#17643e]">Refund credited to HIRO balance.</p>}
                {refundMessage && <p className="mt-3 text-sm" role="status">{refundMessage}</p>}
              </section>
            )}
          </>
        )}
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href={orderId ? '/support?orderId=' + encodeURIComponent(orderId) : '/support'} className="rounded-full bg-[#172b50] px-6 py-3 text-sm font-semibold text-white">Report an issue</Link>
          <Link href="/" className="rounded-full border border-[#d8e0ec] px-6 py-3 text-sm font-semibold">Buy again</Link>
          <Link href="/orders" className="rounded-full border border-[#d8e0ec] px-6 py-3 text-sm font-semibold">My orders</Link>
        </div>
      </section>
    </main>
  );
}

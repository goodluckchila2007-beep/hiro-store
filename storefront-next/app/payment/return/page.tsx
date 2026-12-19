'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

type PaymentState = 'checking' | 'paid' | 'pending' | 'failed' | 'error';

export default function PaymentReturnPage() {
  const [state, setState] = useState<PaymentState>('checking');
  const [message, setMessage] = useState('Confirming your payment directly with Monnify…');
  const [orderId, setOrderId] = useState('');
  const [paymentReference, setPaymentReference] = useState('');

  const verify = useCallback(async (reference: string) => {
    setState('checking');
    setMessage('Confirming your payment directly with Monnify…');
    try {
      const response = await apiFetch('/api/payments/monnify/verify?paymentReference=' + encodeURIComponent(reference), {
        credentials: 'include',
        headers: { Accept: 'application/json' }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Payment status could not be confirmed.');
      setOrderId(String(data.orderId || ''));
      if (data.paid === true && data.paymentStatus === 'PAID') {
        setState('paid');
        setMessage('Monnify has confirmed the exact payment amount. Your order is recorded as paid.');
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
  }, []);

  useEffect(() => {
    const reference = new URLSearchParams(window.location.search).get('paymentReference') || '';
    setPaymentReference(reference);
    if (!reference) {
      setState('error');
      setMessage('The payment reference is missing. Open your order history or contact support.');
      return;
    }
    void verify(reference);
  }, [verify]);

  return (
    <main className="min-h-screen bg-[#f5f7fb] px-5 py-16 text-[#17243c]">
      <section className="mx-auto max-w-xl rounded-3xl border border-[#e4eaf3] bg-white p-8 shadow-sm">
        <p className="text-xs font-semibold tracking-[0.22em] text-[#64748b]">HIRO STORE / PAYMENT STATUS</p>
        <h1 className="mt-4 text-3xl font-semibold">Payment confirmation</h1>
        <p className="mt-4 text-base leading-7 text-[#526079]" role="status">{message}</p>
        {orderId && <p className="mt-5 rounded-xl bg-[#f3f6fb] p-4 text-sm">Order reference: <strong>{orderId}</strong></p>}
        {paymentReference && <p className="mt-3 break-all text-xs text-[#718096]">Payment reference: {paymentReference}</p>}
        {state === 'checking' && <div className="mt-6 h-1.5 overflow-hidden rounded-full bg-[#e8edf5]"><div className="h-full w-2/3 animate-pulse rounded-full bg-[#5279bd]" /></div>}
        {(state === 'pending' || state === 'error') && paymentReference && <button onClick={() => void verify(paymentReference)} className="mt-6 rounded-full bg-[#172b50] px-6 py-3 text-sm font-semibold text-white">Check payment again</button>}
        {state === 'paid' && <p className="mt-5 rounded-xl bg-[#edf8f2] p-4 text-sm text-[#17643e]">Payment confirmed. Supplier fulfilment remains a separate order-processing step.</p>}
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/orders" className="rounded-full bg-[#172b50] px-6 py-3 text-sm font-semibold text-white">View my orders</Link>
          <Link href="/" className="rounded-full border border-[#d8e0ec] px-6 py-3 text-sm font-semibold">Return to store</Link>
        </div>
      </section>
    </main>
  );
}

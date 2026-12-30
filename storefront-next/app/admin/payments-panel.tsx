'use client';

import {useCallback,useEffect,useMemo,useState} from 'react';
import {apiFetch} from '@/lib/api-client';

type Payment={
 id:number;orderId:string;paymentReference:string;transactionReference:string|null;
 amountNgn:number;amountPaidNgn:number|null;feeNgn:number|null;settlementAmountNgn:number|null;currency:string;status:string;paymentMethod:string|null;
 paidAt:string|null;lastVerifiedAt:string|null;createdAt:string;
 customerName:string|null;customerEmail:string|null;
 riskFlags?:string[];
};
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(Number(n||0));
const stamp=(v:string|null)=>v?new Date(v).toLocaleString('en-NG'):'—';

export default function PaymentsPanel(){
 const [payments,setPayments]=useState<Payment[]>([]);
 const [summary,setSummary]=useState<any>(null);
 const [webhook,setWebhook]=useState<any>(null);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState('');
 const [notice,setNotice]=useState('');
 const [filter,setFilter]=useState('ALL');
 const [query,setQuery]=useState('');
 const [lastUpdated,setLastUpdated]=useState('');

 const refresh=useCallback(async()=>{
  try{
   const r=await apiFetch('/api/admin/payments',{credentials:'include',headers:{Accept:'application/json'}});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Could not load payment ledger.');
   setPayments(Array.isArray(d.payments)?d.payments:[]);
   setSummary(d.summary||null);setWebhook(d.webhook||null);setLastUpdated(new Date().toISOString());
  }catch(e){setNotice(e instanceof Error?e.message:'Could not load payment ledger.');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{refresh();const t=window.setInterval(refresh,20000);return()=>window.clearInterval(t);},[refresh]);

 async function reconcile(payment:Payment){
  setBusy(payment.paymentReference);setNotice('');
  try{
   const r=await apiFetch('/api/admin/payments/'+encodeURIComponent(payment.paymentReference)+'/reconcile',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'}});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Monnify reconciliation failed.');
   setNotice(d.paid?'Payment verified and ledger updated.':('Monnify reports '+(d.paymentStatus||'an unresolved status')+'. Amount differences remain flagged.'));
   await refresh();
  }catch(e){setNotice(e instanceof Error?e.message:'Could not reconcile payment.');}
  finally{setBusy('');}
 }
 async function replayWebhook(eventId:number){
  setBusy('webhook-'+eventId);setNotice('');
  try{
   const r=await apiFetch('/api/admin/payments/webhooks/'+eventId+'/replay',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({})});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Webhook replay failed.');
   setNotice(d.paid?'Callback replay verified a settled payment.':'Callback replay completed; provider status: '+(d.paymentStatus||'unresolved')+'.');
   await refresh();
  }catch(e){setNotice(e instanceof Error?e.message:'Could not replay callback.');}
  finally{setBusy('');}
 }
 async function reconcileBatch(){
  setBusy('batch');setNotice('');
  try{
   const r=await apiFetch('/api/admin/payments/monnify/reconcile',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({limit:50})});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Ledger reconciliation failed.');
   const x=d.summary||{};setNotice('Checked '+(x.checked||0)+' payments · '+(x.paid||0)+' settled · '+(x.unresolved||0)+' unresolved · '+(x.errors||0)+' errors.');
   await refresh();
  }catch(e){setNotice(e instanceof Error?e.message:'Could not reconcile ledger.');}
  finally{setBusy('');}
 }
 const visible=useMemo(()=>payments.filter(p=>{
  const status=String(p.status||'').toUpperCase();
  const match=filter==='ALL'||(filter==='SETTLED'?status==='PAID':filter==='PENDING'?['PENDING','INITIALIZING','UNKNOWN'].includes(status):filter==='EXCEPTIONS'?status!=='PAID'&&!['PENDING','INITIALIZING'].includes(status):false);
  const q=query.trim().toLowerCase();
  return match&&(!q||[p.orderId,p.paymentReference,p.transactionReference,p.customerName,p.customerEmail].some(v=>String(v||'').toLowerCase().includes(q)));
 }),[payments,filter,query]);
 const duplicates=payments.filter(p=>p.riskFlags?.includes('DUPLICATE_TRANSACTION_REFERENCE')).length;
 const velocity=payments.filter(p=>p.riskFlags?.includes('PAYER_VELOCITY_SPIKE')).length;
 const mismatches=payments.filter(p=>String(p.status).toUpperCase()==='AMOUNT_MISMATCH').length;

 return <div className="hiro-payments">
  <div className="hiro-payments-heading"><div><p className="hiro-admin-kicker">CASH CONTROL · MONNIFY</p><h1>Payments &amp; reconciliation</h1><p>Match provider receipts to HIRO STORE orders. Only server-verified payments count as settled.</p></div><div className="hiro-payments-actions"><span className="hiro-payments-live"><i/> Ledger refreshes every 20 seconds</span><button onClick={refresh} disabled={loading}>↻ Refresh</button><button className="hiro-payments-primary" onClick={reconcileBatch} disabled={!!busy}>{busy==='batch'?'Reconciling…':'Reconcile pending ledger'}</button></div></div>
  {notice&&<div className="hiro-admin-notice" role="status">{notice}<button onClick={()=>setNotice('')}>Dismiss</button></div>}
  <section className="hiro-payments-kpis">
   <article><small>Verified receipts</small><b>{money(summary?.paidValue||0)}</b><span>Settled Monnify payments</span></article>
   <article><small>Settled transactions</small><b>{Number(summary?.paid||0).toLocaleString('en-NG')}</b><span>Provider-verified</span></article>
   <article><small>Pending receipts</small><b>{Number(summary?.pending||0).toLocaleString('en-NG')}</b><span>Awaiting provider confirmation</span></article>
   <article><small>Exceptions</small><b>{Number(summary?.attention||0).toLocaleString('en-NG')}</b><span>Require investigation</span></article>
  </section>
  <section className="hiro-payments-health">
   <div><small>WEBHOOK AUTHENTICATION</small><b data-state={webhook?.signatureMode==='verified'?'good':'warning'}>{webhook?.signatureMode==='verified'?'Signature verification enabled':'Signature verification not confirmed'}</b><span>{webhook?.signatureMode==='verified'?'Raw-body HMAC policy confirmed':'Do not treat callback receipt as proof of payment.'}</span></div>
   <div><small>CALLBACK ACTIVITY</small><b>{Number(webhook?.processed||0)} processed</b><span>Latest callback: {stamp(webhook?.lastReceivedAt||null)}</span></div>
   <div><small>VIRTUAL ACCOUNT DEPOSITS</small><b data-state="warning">{webhook?.virtualAccountSupported?'Deposit feed connected':'Not separately ingested'}</b><span>Only linked Monnify transaction references appear in this ledger.</span></div>
  </section>
  <section className="hiro-payments-risk">
   <div className="hiro-payments-section-title"><div><p className="hiro-admin-kicker">EXCEPTION MONITOR</p><h2>Risk flags</h2></div><span>Signals require human review; no automatic charge/refund action.</span></div>
   <div className="hiro-payments-risk-grid">
    <article data-active={duplicates>0}><b>{duplicates}</b><span>Duplicate transaction references</span></article>
    <article data-active={velocity>0}><b>{velocity}</b><span>Payer velocity spikes</span></article>
    <article data-active={mismatches>0}><b>{mismatches}</b><span>Under / overpayment mismatches</span></article>
    <article data-active={Number(webhook?.unprocessed||0)>0}><b>{Number(webhook?.unprocessed||0)}</b><span>Unprocessed webhook events</span></article>
   </div>
  </section>
  <section className="hiro-payments-ledger hiro-payments-webhooks">
   <div className="hiro-payments-section-title"><div><p className="hiro-admin-kicker">CALLBACK RECOVERY</p><h2>Webhook replay queue</h2><span>Replays query Monnify directly; callback payloads are never trusted as proof of payment.</span></div></div>
   {!(webhook?.events||[]).length?<p className="hiro-admin-empty">No Monnify callback events have been recorded.</p>:<div className="hiro-payments-table-wrap"><table className="hiro-payments-table"><thead><tr><th>Event</th><th>Payment reference</th><th>Received</th><th>State</th><th>Action</th></tr></thead><tbody>{(webhook.events||[]).map((ev:any)=><tr key={ev.id}><td><b>{ev.eventType||'UNKNOWN'}</b></td><td><code>{ev.paymentReference||'—'}</code></td><td>{stamp(ev.receivedAt)}</td><td><span className={'hiro-payments-status '+(ev.processedAt?'settled':'attention')}>{ev.processedAt?'Processed':'Needs replay'}</span></td><td><button className="hiro-payments-row-action" disabled={!!busy||!!ev.processedAt} onClick={()=>replayWebhook(ev.id)}>{busy==='webhook-'+ev.id?'Replaying…':'Replay safely'}</button></td></tr>)}</tbody></table></div>}
  </section>
  <section className="hiro-payments-ledger">
   <div className="hiro-payments-section-title"><div><p className="hiro-admin-kicker">TRANSACTION LEDGER</p><h2>Monnify receipts</h2><span>{lastUpdated?'Updated '+stamp(lastUpdated):'Loading ledger…'}</span></div></div>
   <div className="hiro-payments-toolbar"><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search order, payment ref, transaction ref or payer…"/><div>{[['ALL','All'],['SETTLED','Settled'],['PENDING','Pending'],['EXCEPTIONS','Exceptions']].map(([v,l])=><button key={v} className={filter===v?'active':''} onClick={()=>setFilter(v)}>{l}</button>)}</div></div>
   {loading?<p className="hiro-admin-muted">Loading payment records…</p>:!visible.length?<p className="hiro-admin-empty">No payment records match this filter.</p>:<div className="hiro-payments-table-wrap"><table className="hiro-payments-table"><thead><tr><th>HIRO order / payer</th><th>Payment reference</th><th>Monnify transaction</th><th>Gross / fee / net</th><th>Status</th><th>Verified / received</th><th>Action</th></tr></thead><tbody>{visible.map(p=><tr key={p.id}><td><b>{p.orderId}</b><small>{p.customerName||'Customer'} · {p.customerEmail||'—'}</small></td><td><code>{p.paymentReference}</code></td><td><code>{p.transactionReference||'—'}</code><small>{p.paymentMethod||'Payment method unknown'}</small></td><td><b>{p.amountPaidNgn==null?'—':money(p.amountPaidNgn)}</b><small>Expected {money(p.amountNgn)}</small><small>Fee {p.feeNgn==null?'not supplied':money(p.feeNgn)} · Net {p.settlementAmountNgn==null?'not supplied':money(p.settlementAmountNgn)}</small></td><td><span className={'hiro-payments-status '+(p.status==='PAID'?'settled':'attention')}>{p.status}</span>{p.riskFlags?.map(f=><small className="hiro-payments-flag" key={f}>{f.replaceAll('_',' ')}</small>)}</td><td>{stamp(p.paidAt||p.lastVerifiedAt||p.createdAt)}</td><td><button className="hiro-payments-row-action" disabled={!!busy||p.status==='PAID'} onClick={()=>reconcile(p)}>{busy===p.paymentReference?'Checking…':'Verify with Monnify'}</button></td></tr>)}</tbody></table></div>}
  </section>
  <p className="hiro-payments-footnote">Gross receipt, provider fee and net settlement are stored separately when Monnify supplies those fields. Missing fee data is shown as unavailable; no fee is inferred.</p>
 </div>;
}

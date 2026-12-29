'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

type Order = {
  orderId:string; reference:string; customer?:{name?:string;email?:string;phone?:string};
  amount?:number; amountCharged?:number; orderTotal?:number; status?:string;
  paymentStatus?:string; paidAt?:string|null; createdAt?:string;
  items?:Array<{id:number;title:string;quantity:number;fulfillmentStatus:string;fulfillmentError?:string|null;priceNgn?:number}>;
};
type Detail = Order & {
  displayStatus?:string; supplierOrders?:Array<any>; supplierEvents?:Array<any>;
  recoveryEvents?:Array<any>; auditNotes?:Array<any>; items?:Array<any>;
};
const money=(n:any)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(Number(n||0));
const date=(v:any)=>v?new Date(v).toLocaleString():'—';
const pretty=(v:any)=>{try{return JSON.stringify(typeof v==='string'?JSON.parse(v):v,null,2)}catch{return String(v||'—')}};
function stateOf(o:Order):string {
  if([o.paymentStatus,o.status].some(v=>String(v||'').toLowerCase()==='refunded')) return 'Refunded';
  if(String(o.paymentStatus||'').toLowerCase()==='paid' || o.paidAt){
    const states=(o.items||[]).map(i=>String(i.fulfillmentStatus||'').toLowerCase());
    if(states.length && states.every(s=>s==='completed')) return 'Completed';
    if(states.some(s=>s==='failed')) return 'Failed';
    if(states.some(s=>['processing','pending','partially completed'].includes(s))) return 'Processing';
    return 'Paid';
  }
  if(String(o.paymentStatus||o.status||'').toLowerCase()==='failed') return 'Failed';
  return 'Pending Payment';
}
const states=['All','Pending Payment','Paid','Processing','Failed','Completed','Refunded'];
export default function OrdersPanel(){
 const [orders,setOrders]=useState<Order[]>([]);
 const [selected,setSelected]=useState<Detail|null>(null);
 const [filter,setFilter]=useState('All');
 const [query,setQuery]=useState('');
 const [busy,setBusy]=useState(false);
 const [detailBusy,setDetailBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const [retryItem,setRetryItem]=useState<number|null>(null);
 const [reason,setReason]=useState('');
 const [balanceConfirmed,setBalanceConfirmed]=useState(false);
 const [productionConfirmed,setProductionConfirmed]=useState(false);
 const [retryBusy,setRetryBusy]=useState(false);
 const [operatorNote,setOperatorNote]=useState('');
 const [noteBusy,setNoteBusy]=useState(false);
 const refresh=useCallback(async()=>{
  setBusy(true);setNotice('');
  try{const r=await apiFetch('/api/admin/orders',{credentials:'include',headers:{Accept:'application/json'}});const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw new Error(d.message||'Could not load orders.');setOrders(d.orders||[]);}
  catch(e){setNotice(e instanceof Error?e.message:'Could not load orders.');}
  finally{setBusy(false);}
 },[]);
 useEffect(()=>{refresh();const timer=window.setInterval(()=>refresh(),15000);return()=>window.clearInterval(timer);},[refresh]);
 const filtered=useMemo(()=>orders.filter(o=>(filter==='All'||stateOf(o)===filter)&&(!query.trim()||[o.orderId,o.reference,o.customer?.name,o.customer?.email].some(v=>String(v||'').toLowerCase().includes(query.toLowerCase())))),[orders,filter,query]);
 const counts=useMemo(()=>Object.fromEntries(states.slice(1).map(s=>[s,orders.filter(o=>stateOf(o)===s).length])),[orders]);
 async function openOrder(id:string){
  setDetailBusy(true);setNotice('');
  try{const r=await apiFetch('/api/admin/orders/'+encodeURIComponent(id),{credentials:'include',headers:{Accept:'application/json'}});const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw new Error(d.message||'Could not load order detail.');setSelected(d.order);}
  catch(e){setNotice(e instanceof Error?e.message:'Could not load order detail.');}
  finally{setDetailBusy(false);}
 }
 async function saveOperatorNote(){
  if(!selected||operatorNote.trim().length<3)return;
  setNoteBusy(true);setNotice('');
  try{
   const r=await apiFetch('/api/admin/orders/'+encodeURIComponent(selected.orderId)+'/notes',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({note:operatorNote})});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Could not save operator note.');
   setOperatorNote('');await openOrder(selected.orderId);setNotice('Operator note saved.');
  }catch(e){setNotice(e instanceof Error?e.message:'Could not save operator note.');}
  finally{setNoteBusy(false);}
 }
 async function retry(){
  if(!selected||retryItem==null)return;
  setRetryBusy(true);setNotice('');
  try{
   const r=await apiFetch('/api/admin/orders/'+encodeURIComponent(selected.orderId)+'/items/'+retryItem+'/recover',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason,confirmProductionRecovery:productionConfirmed,balanceConfirmed})});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Recovery was not submitted.');
   setNotice(d.message||'Recovery submitted.');setRetryItem(null);setReason('');setBalanceConfirmed(false);setProductionConfirmed(false);
   await openOrder(selected.orderId);await refresh();
  }catch(e){setNotice(e instanceof Error?e.message:'Recovery was not submitted.');}
  finally{setRetryBusy(false);}
 }
 return <div className="hiro-admin-content hiro-orders">
  <div className="hiro-admin-heading"><div><p className="hiro-admin-kicker">ORDER OPERATIONS</p><h1>Orders &amp; fulfilment</h1><p>Payment state, supplier delivery, safe recovery and callback history.</p></div><button className="hiro-admin-outline" onClick={refresh} disabled={busy}>{busy?'Refreshing…':'↻ Refresh queue'}</button></div>
  {notice&&<div className="hiro-admin-notice" role="status">{notice}<button onClick={()=>setNotice('')}>Dismiss</button></div>}
  <section className="hiro-orders-livebar"><span className="hiro-orders-live-dot"/><div><b>Fulfilment routing live view</b><small>Auto-refresh every 15 seconds · Nexus production routing is server-side</small></div><span className="hiro-orders-provider">NEXUS / PRODUCTION</span></section>
  <div className="hiro-orders-stats">{states.slice(1).map(s=><button key={s} className={filter===s?'selected':''} onClick={()=>setFilter(filter===s?'All':s)}><small>{s}</small><b>{counts[s]||0}</b></button>)}</div>
  <section className="hiro-orders-panel">
   <div className="hiro-orders-toolbar"><div><h2>Order queue</h2><span>{filtered.length} of {orders.length} orders</span></div><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search order, reference, customer…" aria-label="Search orders"/></div>
   <div className="hiro-admin-table-wrap"><table><thead><tr><th>Order / reference</th><th>Customer</th><th>Payment</th><th>Fulfilment state</th><th>Amount</th><th>Created</th><th></th></tr></thead><tbody>
    {filtered.map(o=><tr key={o.orderId}><td><b>{o.orderId}</b><small>{o.reference}</small></td><td><b>{o.customer?.name||'Customer'}</b><small>{o.customer?.email||o.customer?.phone||'—'}</small></td><td>{o.paymentStatus||'—'}</td><td><span className={'hiro-order-state state-'+stateOf(o).toLowerCase().replaceAll(' ','-')}>{stateOf(o)}</span></td><td>{money(o.amountCharged??o.amount??o.orderTotal)}</td><td>{date(o.createdAt)}</td><td><button className="hiro-orders-open" onClick={()=>openOrder(o.orderId)}>Details ↗</button></td></tr>)}
    {!filtered.length&&<tr><td colSpan={7} className="hiro-admin-empty">{busy?'Loading orders…':'No orders match this view.'}</td></tr>}
   </tbody></table></div>
  </section>
  <section className="hiro-orders-routing"><div><h2>Provider routing</h2><p>Every current fulfilment request is routed through the single approved provider. Backup-provider switching is reserved for a later, separately validated integration.</p></div><div className="hiro-orders-route-card"><small>ACTIVE PROVIDER</small><b>Nexus production</b><span>https://nexus.amadeustech.dev</span><em>Provider switch locked · no alternate provider configured</em></div></section>
  {detailBusy&&<div className="hiro-orders-detail"><p>Loading order audit…</p></div>}
  {selected&&!detailBusy&&<section className="hiro-orders-detail">
   <div className="hiro-orders-detail-head"><div><p className="hiro-admin-kicker">ORDER DETAIL</p><h2>{selected.orderId}</h2><span>Reference: {selected.reference||'—'} · Created {date(selected.createdAt)}</span></div><button className="hiro-admin-outline" onClick={()=>setSelected(null)}>Close</button></div>
   <div className="hiro-orders-summary"><div><small>PAYMENT STATE</small><b>{selected.paymentStatus||'—'}</b><span>{selected.paidAt?'Paid '+date(selected.paidAt):'No verified paid timestamp'}</span></div><div><small>ORDER STATE</small><b>{selected.displayStatus||stateOf(selected)}</b><span>{money(selected.amountCharged??selected.amount)}</span></div><div><small>CUSTOMER</small><b>{selected.customer?.name||'—'}</b><span>{selected.customer?.email||selected.customer?.phone||'—'}</span></div></div>
   <h3>Items &amp; recovery</h3>
   {(selected.items||[]).map((item:any)=><article className="hiro-orders-item" key={item.id}><div><b>{item.title}</b><span>Qty {item.quantity} · Item #{item.id}</span><span className={'hiro-order-state state-'+String(item.fulfilmentStatus||item.fulfillmentStatus||'pending').toLowerCase().replaceAll(' ','-')}>{item.fulfilmentStatus||item.fulfillmentStatus||'Pending'}</span>{(item.fulfilmentError||item.fulfillmentError)&&<small className="hiro-orders-error">{item.fulfilmentError||item.fulfillmentError}</small>}</div>{String(item.fulfilmentStatus||item.fulfillmentStatus||'').toLowerCase()==='failed'&&<button className="hiro-orders-retry" onClick={()=>{setRetryItem(Number(item.id));setReason('');setBalanceConfirmed(false);setProductionConfirmed(false);}}>Prepare safe retry</button>}</article>)}
   {retryItem!==null&&<div className="hiro-orders-retry-form"><h3>Confirm Nexus production recovery</h3><p>Only retry after confirming the prior supplier attempt is explicitly failed. Unknown or pending outcomes must be reconciled first. This action submits a new, separately identified attempt.</p><label>Operator reason<textarea value={reason} onChange={e=>setReason(e.target.value)} placeholder="Explain why this failed item is safe to resubmit (at least 10 characters)."/></label><label className="hiro-orders-check"><input type="checkbox" checked={balanceConfirmed} onChange={e=>setBalanceConfirmed(e.target.checked)}/> I checked the live Nexus production balance.</label><label className="hiro-orders-check"><input type="checkbox" checked={productionConfirmed} onChange={e=>setProductionConfirmed(e.target.checked)}/> I confirm one production recovery for this failed item.</label><div><button className="hiro-orders-retry" disabled={retryBusy||reason.trim().length<10||!balanceConfirmed||!productionConfirmed} onClick={retry}>{retryBusy?'Submitting…':'Confirm safe retry'}</button><button className="hiro-admin-outline" onClick={()=>setRetryItem(null)}>Cancel</button></div></div>}
   <h3>Supplier attempts &amp; callback timeline</h3>
   <div className="hiro-orders-events">{(selected.supplierOrders||[]).map((ev:any)=><article key={'s'+ev.id}><span className="hiro-orders-event-dot"/><div><b>{ev.provider||'nexus'} · {ev.supplier_status||'pending'}</b><small>External ID: {ev.external_id} · Nexus ID: {ev.nexus_order_id||'awaiting response'}</small><small>Created {date(ev.created_at)} · Updated {date(ev.supplier_updated_at||ev.updated_at)}</small><small>Request SHA-256: {ev.request_payload_hash||'—'}</small><details><summary>Redacted request / response payload</summary><pre>{pretty({request:ev.request_payload_json,response:ev.response_payload_json})}</pre></details></div></article>)}{(selected.supplierEvents||[]).map((ev:any)=><article key={'w'+ev.id}><span className="hiro-orders-event-dot callback"/><div><b>Callback · {ev.processing_status} · {ev.supplier_status}</b><small>Received {date(ev.received_at)} · Provider updated {date(ev.supplier_updated_at)} · Processed {date(ev.processed_at)}</small><small>Event {ev.event_type} · Payload SHA-256 {ev.payload_hash}</small><details><summary>Redacted callback payload</summary><pre>{pretty(ev.payload_json)}</pre></details></div></article>)}{!(selected.supplierOrders||[]).length&&!(selected.supplierEvents||[]).length&&<p className="hiro-admin-empty">No supplier attempts or callbacks recorded for this order.</p>}</div>
   <h3>Operator audit notes</h3><div className="hiro-orders-note-form"><textarea value={operatorNote} onChange={e=>setOperatorNote(e.target.value)} placeholder="Add an internal note about this order…" maxLength={1000}/><button className="hiro-orders-retry" disabled={noteBusy||operatorNote.trim().length<3} onClick={saveOperatorNote}>{noteBusy?'Saving…':'Add operator note'}</button></div><div className="hiro-orders-events">{(selected.auditNotes||[]).map((ev:any)=><article key={'n'+ev.id}><span className="hiro-orders-event-dot note"/><div><b>{ev.actorName||ev.actorEmail||'Admin'} · Operator note</b><small>{ev.note} · {date(ev.createdAt)}</small></div></article>)}{(selected.recoveryEvents||[]).map((ev:any)=><article key={'r'+ev.id}><span className="hiro-orders-event-dot note"/><div><b>{ev.action}</b><small>{ev.reason||ev.note||'No note'} · {date(ev.createdAt||ev.created_at)}</small></div></article>)}{!(selected.auditNotes||[]).length&&!(selected.recoveryEvents||[]).length&&<p className="hiro-admin-empty">No operator notes recorded.</p>}</div>
   <p className="hiro-orders-audit-note">Audit payload protection: request, response and callback bodies are stored with sensitive-key redaction. Recovery reasons are recorded as operator notes; all actions retain timestamps.</p>
  </section>}
 </div>;
}

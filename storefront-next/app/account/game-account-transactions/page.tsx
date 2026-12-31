'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

type Transaction = {
  id:number; publicRef:string; listingTitle:string; game:string; participantRole:"buyer"|"seller"; sellerMarkedDone:boolean; buyerMarkedDone:boolean; salePriceNgn:number;
  platformFeeNgn:number; sellerPayoutNgn:number; status:string;
  companyBank?:{companyName:string;bankName:string;accountName:string;accountNumber:string};
  sellerPayout?:{bankName:string;accountName:string;accountNumber:string};
  transferReference?:string|null; receiptEvidenceRef?:string|null; payoutReference?:string|null; expiresAt?:string|null; refundStatus?:string; refundReason?:string|null; refundReference?:string|null;
};
type Message={senderRole:string;message:string;createdAt:string};
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(n);
const labels:Record<string,string>={awaiting_transfer:'Awaiting bank transfer',awaiting_admin_payment_verification:'Awaiting payment verification',paid_in_escrow:'Paid into escrow · room open',transfer_in_progress:'Ownership transfer in progress',funds_confirmed:'Funds confirmed · transaction room open',seller_handover_complete:'Seller marked handover complete',buyer_confirmed:'Buyer marked done · awaiting seller',pending_admin_release:'Both parties marked done · Master Admin review',disputed:'Disputed · payout paused',final_approved:'Final approval · payout pending',payout_released:'Payout released',cancelled:'Cancelled',expired:'Reservation expired',refunded:'Refund completed'};

export default function GameAccountTransactionsPage(){
 const [transactions,setTransactions]=useState<Transaction[]>([]),[selected,setSelected]=useState<Transaction|null>(null);
 const [messages,setMessages]=useState<Message[]>([]),[transferReference,setTransferReference]=useState(''),[receiptEvidenceRef,setReceiptEvidenceRef]=useState('');
 const [message,setMessage]=useState(''),[disputeReason,setDisputeReason]=useState(''),[refundReason,setRefundReason]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 async function load(){
  const r=await apiFetch('/api/game-account-transactions',{credentials:'include'}),d=await r.json().catch(()=>({}));
  if(!r.ok||!d.success)throw new Error(d.message||'Sign in to view your transactions.');
  setTransactions(d.transactions||[]);
  const wanted=Number(new URLSearchParams(window.location.search).get('transaction'));
  const chosen=(d.transactions||[]).find((t:Transaction)=>t.id===wanted)||selected||(d.transactions||[])[0]||null;
  if(chosen){const detail=await apiFetch('/api/game-account-transactions/'+chosen.id,{credentials:'include'}),dd=await detail.json().catch(()=>({}));if(detail.ok&&dd.success){setSelected(dd.transaction);setMessages(dd.messages||[]);}}
 }
 useEffect(()=>{load().catch(e=>setNotice(e.message||'Unable to load transactions.'));},[]);
 async function action(url:string,body:any={}){
  if(!selected)return;setBusy(true);setNotice('');
  try{const r=await apiFetch(url,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw new Error([d.warning,d.message].filter(Boolean).join(' ')||'Action failed.');setNotice(d.message||'Updated.');await load();}
  catch(e){setNotice(e instanceof Error?e.message:'Action failed.');}finally{setBusy(false);}
 }
 async function submitEvidence(e:FormEvent){e.preventDefault();await action('/api/game-account-transactions/'+selected?.id+'/payment-evidence',{transferReference,receiptEvidenceRef});}
 async function sendMessage(e:FormEvent){e.preventDefault();await action('/api/game-account-transactions/'+selected?.id+'/messages',{message});setMessage('');}
 const role=selected?.participantRole||'unknown';
 return <main className="hiro-market-page hiro-transaction-page">
  <header><Link href="/" className="hiro-market-brand">HIRO STORE</Link><nav><Link href="/accounts">Browse accounts</Link><Link href="/sell-account">Sell an account</Link><Link href="/account">My account</Link></nav></header>
  <section className="hiro-market-hero"><p className="hiro-market-kicker">PRIVATE TRANSACTION CENTRE</p><h1>My transactions.</h1><p>Bank transfers are verified by HIRO STORE before the private transaction room opens. All handover and payout steps are recorded here.</p></section>
  <section className="hiro-market-layout">
   <aside className="hiro-market-aside"><h2>Your transactions</h2>{transactions.length?transactions.map(t=><button key={t.id} type="button" className="hiro-market-secondary" onClick={async()=>{const r=await apiFetch('/api/game-account-transactions/'+t.id,{credentials:'include'}),d=await r.json().catch(()=>({}));if(r.ok&&d.success){setSelected(d.transaction);setMessages(d.messages||[]);}}}>{t.publicRef}<br/><small>{t.listingTitle} · {labels[t.status]||t.status}</small></button>):<p>No account-sale transactions yet.</p>}</aside>
   <div className="hiro-market-form">
    {!selected?<p>Select a transaction to see its status.</p>:<>
     <p className="hiro-market-kicker">{selected.publicRef}</p><h2>{selected.listingTitle}</h2><p>{selected.game} · {labels[selected.status]||selected.status}</p>{selected.expiresAt&&selected.status==='awaiting_transfer'&&<p><b>Transfer deadline:</b> {new Date(selected.expiresAt).toLocaleString()}</p>}{selected.refundStatus&&selected.refundStatus!=='none'&&<p><b>Refund status:</b> {selected.refundStatus} {selected.refundReference?'· '+selected.refundReference:''}</p>}{selected.refundReason&&<p><b>Refund note:</b> {selected.refundReason}</p>}
     <div className="hiro-market-notice"><b>Buyer pays:</b> {money(selected.salePriceNgn)}<br/><b>HIRO STORE fee (10%):</b> {money(selected.platformFeeNgn)}<br/><b>Seller proceeds:</b> {money(selected.sellerPayoutNgn)}</div>
     {selected.companyBank&&<section><h3>Transfer to HIRO STORE</h3><p>Transfer the exact amount below. Do not send money to the seller.</p><p><b>Pay to:</b> {selected.companyBank.companyName}<br/><b>Bank:</b> {selected.companyBank.bankName}<br/><b>Account name:</b> {selected.companyBank.accountName}<br/><b>Account number:</b> {selected.companyBank.accountNumber}<br/><b>Amount:</b> {money(selected.salePriceNgn)}</p><small>After transfer, enter the bank reference and receipt evidence reference. A screenshot or uploaded receipt is not proof that funds arrived; admin must independently verify the bank transaction.</small></section>}
     {selected.status==='awaiting_transfer'&&role==='buyer'&&<button type="button" disabled={busy} onClick={()=>action('/api/game-account-transactions/'+selected.id+'/cancel')}>Cancel before transfer</button>}
     {selected.status==='awaiting_transfer'&&role==='buyer'&&<form onSubmit={submitEvidence}><label>Bank transfer reference<input required minLength={4} maxLength={120} value={transferReference} onChange={e=>setTransferReference(e.target.value)}/></label><label>Receipt evidence reference<input required minLength={5} maxLength={500} value={receiptEvidenceRef} onChange={e=>setReceiptEvidenceRef(e.target.value)} placeholder="Reference to receipt evidence"/></label><button className="hiro-market-primary" disabled={busy}>Submit transfer evidence</button><small>Secure receipt-file upload is not connected yet. Do not put private banking credentials or unrelated documents in this field.</small></form>}
     {selected.sellerPayout&&<p><b>Your registered payout account:</b><br/>{selected.sellerPayout.bankName} · {selected.sellerPayout.accountName} · {selected.sellerPayout.accountNumber}</p>}
     {['funds_confirmed','paid_in_escrow','transfer_in_progress','buyer_confirmed'].includes(selected.status)&&role==='seller'&&!selected.sellerMarkedDone&&<button className="hiro-market-primary" disabled={busy} onClick={()=>action('/api/game-account-transactions/'+selected.id+'/handover-complete')}>I have completed account handover</button>}
     {['funds_confirmed','paid_in_escrow','transfer_in_progress','seller_handover_complete'].includes(selected.status)&&role==='buyer'&&!selected.buyerMarkedDone&&<button className="hiro-market-primary" disabled={busy} onClick={()=>action('/api/game-account-transactions/'+selected.id+'/buyer-confirm')}>I received the account and control it</button>}
     {role==='buyer'&&['funds_confirmed','paid_in_escrow','transfer_in_progress','seller_handover_complete','buyer_confirmed','pending_admin_release','disputed'].includes(selected.status)&&selected.refundStatus!=='completed'&&<form onSubmit={e=>{e.preventDefault();action('/api/game-account-transactions/'+selected.id+'/refund-request',{reason:refundReason});}}><label>Request a refund<textarea required minLength={10} maxLength={1000} value={refundReason} onChange={e=>setRefundReason(e.target.value)} placeholder="Explain why you are requesting a refund."/></label><button disabled={busy||refundReason.trim().length<10}>Submit refund request</button><small>A request does not move money. HIRO STORE must review it and record the actual outgoing bank refund reference before marking it complete.</small></form>}
     {['funds_confirmed','paid_in_escrow','transfer_in_progress','seller_handover_complete','buyer_confirmed','pending_admin_release','disputed','final_approved'].includes(selected.status)&&<form onSubmit={e=>{e.preventDefault();action('/api/game-account-transactions/'+selected.id+'/dispute',{reason:disputeReason});}}><label>Open a dispute<textarea required minLength={10} maxLength={1500} value={disputeReason} onChange={e=>setDisputeReason(e.target.value)} placeholder="Describe a problem with payment or handover."/></label><button disabled={busy||disputeReason.trim().length<10}>Pause transaction and contact admin</button></form>}
     {['funds_confirmed','seller_handover_complete','buyer_confirmed','pending_admin_release','disputed'].includes(selected.status)&&<section><h3>Private transaction room</h3><div style={{maxHeight:280,overflowY:'auto'}}>{messages.map((m,i)=><p key={i}><b>{m.senderRole}</b> · {new Date(m.createdAt).toLocaleString()}<br/>{m.message}</p>)}</div><form onSubmit={sendMessage}><label>Message the other party<textarea required maxLength={3000} value={message} onChange={e=>setMessage(e.target.value)}/></label><button disabled={busy||!message.trim()}>Send message</button></form></section>}
     {selected.payoutReference&&<p>Admin payout reference: {selected.payoutReference}</p>}
    </>}
   </div>
  </section>
  {notice&&<p className="hiro-market-notice" role="status">{notice}</p>}
 </main>;
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { apiFetch } from '@/lib/api-client';

type Tx = {id:number;publicRef:string;listingTitle:string;game:string;salePriceNgn:number;platformFeeNgn:number;sellerPayoutNgn:number;status:string;transferReference?:string;receiptEvidenceRef?:string;sellerBank:{bankName:string;accountName:string;accountNumber:string};companyBank:{bankName:string;accountName:string;accountNumber:string};bankCreditReference?:string;paymentVerificationNote?:string;buyer:{name:string;email:string;phone:string};seller:{name:string;email:string;phone:string};disputeReason?:string;payoutReference?:string;events:any[]};
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(n);
const statuses:Record<string,string>={awaiting_transfer:'Awaiting transfer',awaiting_admin_payment_verification:'Verify incoming payment',funds_confirmed:'Funds confirmed',seller_handover_complete:'Seller says handed over',buyer_confirmed:'Buyer confirmed · final review',disputed:'Disputed · payout paused',final_approved:'Approved · payout pending',payout_released:'Payout released',cancelled:'Cancelled'};

export default function GameAccountTransactionsPanel(){
 const [rows,setRows]=useState<Tx[]>([]),[bank,setBank]=useState({bankName:'',accountName:'',accountNumber:'',confirmed:false});
 const [filter,setFilter]=useState('all'),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [refs,setRefs]=useState<Record<number,string>>({}),[resolutions,setResolutions]=useState<Record<number,string>>({}),[bankReferences,setBankReferences]=useState<Record<number,string>>({}),[verificationNotes,setVerificationNotes]=useState<Record<number,string>>({});
 const load=useCallback(async()=>{
  setBusy(true);try{const [tr,br]=await Promise.all([apiFetch('/api/admin/game-account-transactions',{credentials:'include'}),apiFetch('/api/admin/game-account-bank-settings',{credentials:'include'})]);
   const td=await tr.json().catch(()=>({})),bd=await br.json().catch(()=>({}));if(!tr.ok||!td.success)throw new Error(td.message||'Could not load transactions.');
   setRows(td.transactions||[]);if(br.ok&&bd.success)setBank(bd.bank||{bankName:'',accountName:'',accountNumber:'',confirmed:false});
  }catch(e){setNotice(e instanceof Error?e.message:'Could not load transactions.');}finally{setBusy(false);}
 },[]);
 useEffect(()=>{load();},[load]);
 async function act(id:number,action:string,extra:any={}){
  setNotice('');const r=await apiFetch('/api/admin/game-account-transactions/'+id,{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...extra})}),d=await r.json().catch(()=>({}));
  if(!r.ok||!d.success){setNotice(d.message||'Action failed.');return;}setNotice(d.message||'Transaction updated.');await load();
 }
 async function saveBank(e:FormEvent<HTMLFormElement>){e.preventDefault();const r=await apiFetch('/api/admin/game-account-bank-settings',{method:'PUT',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(bank)}),d=await r.json().catch(()=>({}));setNotice(d.message|| (r.ok?'Saved.':'Could not save.'));if(r.ok)load();}
 const shown=rows.filter(t=>filter==='all'||t.status===filter);
 return <div className="hiro-admin-workspace">
  <div className="hiro-admin-panel"><h2>HIRO STORE company bank details</h2><p className="hiro-admin-muted">Buyers see these details only after the admin confirms the account is the official HIRO STORE receiving account. First verify the account name and number in the Moniepoint business app or statement. Saving details alone does not enable transfers.</p><form onSubmit={saveBank} className="hiro-admin-form-grid"><label>Bank name<input required value={bank.bankName} onChange={e=>setBank({...bank,bankName:e.target.value})}/></label><label>Account name<input required value={bank.accountName} onChange={e=>setBank({...bank,accountName:e.target.value})}/></label><label>Account number<input required inputMode="numeric" value={bank.accountNumber} onChange={e=>setBank({...bank,accountNumber:e.target.value})}/></label><label className="hiro-admin-bank-confirm"><input type="checkbox" checked={bank.confirmed} onChange={e=>setBank({...bank,confirmed:e.target.checked})}/> I independently checked this account in Moniepoint and confirm it belongs to HIRO STORE.</label><button className="hiro-admin-button" disabled={busy}>Save company bank details</button></form><p className={bank.confirmed?'hiro-admin-bank-state confirmed':'hiro-admin-bank-state'}>{bank.confirmed?'Confirmed by admin · account details can be shown to buyers after save.':'Not confirmed · buyer transfers remain disabled.'}</p></div>
  <div className="hiro-admin-panel"><div className="hiro-admin-panel-head"><h2>Account-sale transactions</h2><span>{rows.length} records</span></div><p className="hiro-admin-muted">Verify the actual incoming bank credit, not the receipt screenshot. Buyer and seller confirmations are independent. HIRO STORE alone controls final approval and manual payout release.</p><label>Filter <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All transactions</option>{Object.entries(statuses).map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></label>
  {shown.length?shown.map(t=><article className="hiro-admin-listing" key={t.id}><div className="hiro-admin-listing-top"><div><b>{t.publicRef} · {t.listingTitle}</b><span>{t.game} · {statuses[t.status]||t.status}</span></div><span className="hiro-admin-pill">{money(t.salePriceNgn)}</span></div>
   <div className="hiro-admin-summary-grid"><div><span>HIRO fee (10%)</span><b>{money(t.platformFeeNgn)}</b></div><div><span>Seller proceeds</span><b>{money(t.sellerPayoutNgn)}</b></div></div>
   <p><b>Buyer:</b> {t.buyer.name} · {t.buyer.email} · {t.buyer.phone||'No phone'}</p><p><b>Seller:</b> {t.seller.name} · {t.seller.email} · {t.seller.phone||'No phone'}</p>
   <p><b>Buyer transfer reference:</b> {t.transferReference||'Not submitted'}<br/><b>Receipt evidence reference:</b> {t.receiptEvidenceRef||'Not submitted'}</p>{t.bankCreditReference&&<p><b>Admin-checked bank credit:</b> {t.bankCreditReference}<br/><b>Verification note:</b> {t.paymentVerificationNote}</p>}
   <p><b>Seller payout account (private):</b> {t.sellerBank.bankName} · {t.sellerBank.accountName} · {t.sellerBank.accountNumber}</p>
   {t.disputeReason&&<p><b>Dispute / resolution:</b> {t.disputeReason}</p>}
   <div className="hiro-admin-actions">
    {t.status==='awaiting_admin_payment_verification'&&<div className="hiro-admin-verification"><label>Incoming Moniepoint credit reference<input required minLength={4} value={bankReferences[t.id]||''} onChange={e=>setBankReferences({...bankReferences,[t.id]:e.target.value})} placeholder="Reference from actual bank transaction"/></label><label>Verification note<input required minLength={10} value={verificationNotes[t.id]||''} onChange={e=>setVerificationNotes({...verificationNotes,[t.id]:e.target.value})} placeholder="e.g. Matched amount, sender and credit in account history"/></label><small>Open the Moniepoint business app or statement yourself. Match the exact amount, incoming credit, date/time and bank reference. Do not rely on the buyer's screenshot or SMS alone.</small><button className="primary" disabled={(bankReferences[t.id]||'').trim().length<4||(verificationNotes[t.id]||'').trim().length<10} onClick={()=>act(t.id,'confirm_payment',{bankCreditReference:bankReferences[t.id],verificationNote:verificationNotes[t.id]})}>Confirm independently verified funds</button></div>}
    {t.status==='buyer_confirmed'&&<button className="primary" onClick={()=>act(t.id,'final_approve')}>Final admin approval</button>}
    {t.status==='final_approved'&&<><input placeholder="Manual bank payout reference" value={refs[t.id]||''} onChange={e=>setRefs({...refs,[t.id]:e.target.value})}/><button className="primary" onClick={()=>act(t.id,'release_payout',{payoutReference:refs[t.id]||''})}>Record payout released</button></>}
    {t.status==='disputed'&&<><input placeholder="Document resolution (min 10 chars)" value={resolutions[t.id]||''} onChange={e=>setResolutions({...resolutions,[t.id]:e.target.value})}/><button onClick={()=>act(t.id,'resolve_dispute',{outcome:'resume',resolution:resolutions[t.id]||''})}>Resume at funds confirmed</button><button onClick={()=>act(t.id,'resolve_dispute',{outcome:'cancel',resolution:resolutions[t.id]||''})}>Cancel transaction</button></>}
   </div>
   <details><summary>Audit history ({t.events?.length||0})</summary>{(t.events||[]).map((event,i)=><p key={i}>{event.createdAt} · {event.actorRole}: <b>{event.action}</b> · {event.details}</p>)}</details>
  </article>):<p className="hiro-admin-empty">No transactions match this filter.</p>}</div>
  {notice&&<div className="hiro-admin-notice" role="status">{notice}</div>}
 </div>;
}

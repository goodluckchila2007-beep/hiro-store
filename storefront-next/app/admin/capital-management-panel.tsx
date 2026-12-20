'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

type Entry = {id:number;entryType:'investment'|'expense';currency:'NGN'|'USD';amount:number;exchangeRate:number;amountNgn:number;note:string;createdAt:string};
type Totals = {investedCapitalNgn:number;revenueNgn:number;supplierCostsNgn:number;expensesNgn:number;grossProfitNgn:number|null;netProfitNgn:number|null;capitalPositionNgn:number|null;profitReliable:boolean;uncostedSupplierItems:number;supplierCostCoveragePercent:number};
const money=(value:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(Number(value||0));

export default function CapitalManagementPanel(){
 const [entries,setEntries]=useState<Entry[]>([]);
 const [totals,setTotals]=useState<Totals|null>(null);
 const [entryType,setEntryType]=useState<'investment'|'expense'>('investment');
 const [currency,setCurrency]=useState<'NGN'|'USD'>('NGN');
 const [amount,setAmount]=useState('');
 const [exchangeRate,setExchangeRate]=useState('');
 const [note,setNote]=useState('');
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const load=useCallback(async()=>{
  const response=await apiFetch('/api/admin/capital',{credentials:'include'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.success)throw new Error(data.message||'Could not load capital records.');
  setEntries(data.entries||[]);setTotals(data.totals||null);
 },[]);
 useEffect(()=>{load().catch(error=>setNotice(error instanceof Error?error.message:'Could not load capital records.'));},[load]);
 async function submit(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();setBusy(true);setNotice('');
  try{
   const response=await apiFetch('/api/admin/capital',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({entryType,currency,amount:Number(amount),exchangeRate:currency==='USD'?Number(exchangeRate):1,note})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok||!data.success)throw new Error(data.message||'Could not record capital entry.');
   setAmount('');setExchangeRate('');setNote('');setNotice(data.message||'Capital entry recorded.');await load();
  }catch(error){setNotice(error instanceof Error?error.message:'Could not record capital entry.');}
  finally{setBusy(false);}
 }
 return <div className="hiro-admin-workspace">
  <div className="hiro-admin-panel"><h2>Capital position</h2><p className="hiro-admin-muted">NGN reporting is calculated from recorded investments, paid orders, supplier costs and entered expenses. USD entries use the exchange rate recorded with that entry.</p>
   {totals&&<><div className="hiro-admin-stat-grid">{[['Invested capital',money(totals.investedCapitalNgn)],['Sales collected',money(totals.revenueNgn)],['Supplier costs',money(totals.supplierCostsNgn)],['Expenses',money(totals.expensesNgn)],['Gross profit',totals.profitReliable?money(Number(totals.grossProfitNgn)): 'Incomplete supplier cost data'],['Net profit',totals.profitReliable?money(Number(totals.netProfitNgn)):'Incomplete supplier cost data'],['Capital position',totals.profitReliable?money(Number(totals.capitalPositionNgn)):'Incomplete supplier cost data']].map(([label,value])=><article key={String(label)}><small>{label}</small><b>{String(value)}</b></article>)}</div><p className="hiro-admin-muted">Supplier cost coverage: {totals.supplierCostCoveragePercent}% · Uncosted supplier items: {totals.uncostedSupplierItems}. Profit and capital position are withheld until every supplier cost is recorded.</p></>}
  </div>
  <div className="hiro-admin-panel"><h2>Record capital or expense</h2><form className="hiro-admin-form-grid" onSubmit={submit}>
   <label>Entry type<select value={entryType} onChange={e=>setEntryType(e.target.value as 'investment'|'expense')}><option value="investment">Invested capital</option><option value="expense">Business expense</option></select></label>
   <label>Currency<select value={currency} onChange={e=>setCurrency(e.target.value as 'NGN'|'USD')}><option value="NGN">NGN</option><option value="USD">USD</option></select></label>
   <label>Amount<input required type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
   {currency==='USD'&&<label>USD to NGN rate used<input required type="number" min="0.01" step="0.01" value={exchangeRate} onChange={e=>setExchangeRate(e.target.value)} placeholder="Enter the rate used"/></label>}
   <label>Note / source<input required minLength={3} maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder="e.g. Initial business capital"/></label>
   <button className="hiro-admin-button" disabled={busy}>{busy?'Saving…':'Record entry'}</button>
  </form>{notice&&<p className="hiro-admin-notice" role="status">{notice}</p>}</div>
  <div className="hiro-admin-panel"><h2>Capital ledger</h2>{entries.length?<div className="hiro-admin-table-wrap"><table className="hiro-admin-table"><thead><tr><th>Date</th><th>Type</th><th>Original amount</th><th>Rate</th><th>NGN value</th><th>Note</th></tr></thead><tbody>{entries.map(entry=><tr key={entry.id}><td>{new Date(entry.createdAt).toLocaleString()}</td><td>{entry.entryType}</td><td>{entry.currency} {Number(entry.amount).toLocaleString()}</td><td>{entry.currency==='USD'?Number(entry.exchangeRate).toLocaleString():'1'}</td><td>{money(entry.amountNgn)}</td><td>{entry.note}</td></tr>)}</tbody></table></div>:<p className="hiro-admin-empty">No capital entries have been recorded yet.</p>}</div>
 </div>;
}

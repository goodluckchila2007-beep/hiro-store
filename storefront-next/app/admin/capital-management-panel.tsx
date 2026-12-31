'use client';

import {useCallback,useEffect,useMemo,useState} from 'react';
import {apiFetch} from '@/lib/api-client';

type Provider={name:string;balanceNgn:number;updatedAt:string};
type CapitalData={balances:{monnify:{balanceNgn:number|null;updatedAt:string|null;status:string};nexus:{balanceNgn:number|null;status:string;checkedAt:string};otherProviders:Provider[]};planner:{refundReserveNgn:number;bufferDays:number;projectedDailySalesNgn:number|null;effectiveDailySalesNgn:number;supplierCostRatio:number|null;avgDailySupplierCostNgn:number;projectedDailySupplierFundingNgn:number;operatingFloatTargetNgn:number;historicalOrders:number};totals:{totalKnownFloatNgn:number|null;netDeployableCapitalNgn:number|null;coverage:any};alerts:{level:string;code:string;message:string}[]};
const money=(v:number|null|undefined)=>v==null?'—':new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(v);
const numberInput=(v:number|null|undefined)=>v==null?'':String(v);

export default function CapitalManagementPanel(){
 const [data,setData]=useState<CapitalData|null>(null),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [monnify,setMonnify]=useState(''),[refundReserve,setRefundReserve]=useState(''),[dailySales,setDailySales]=useState(''),[bufferDays,setBufferDays]=useState('2'),[providers,setProviders]=useState<{name:string;balanceNgn:string}[]>([]);
 const refresh=useCallback(async()=>{
  setLoading(true);setError('');
  try{
   const r=await apiFetch('/api/admin/capital-management',{credentials:'include',headers:{Accept:'application/json'}});
   const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||'Capital data could not be loaded.');
   const next=d as CapitalData;setData(next);
   setMonnify(numberInput(next.balances.monnify.balanceNgn));setRefundReserve(String(next.planner.refundReserveNgn||0));
   setDailySales(numberInput(next.planner.projectedDailySalesNgn));setBufferDays(String(next.planner.bufferDays||2));
   setProviders((next.balances.otherProviders||[]).map(p=>({name:p.name,balanceNgn:String(p.balanceNgn)})));
  }catch(e){setError(e instanceof Error?e.message:'Capital data unavailable.');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{refresh();},[refresh]);
 const knownFloat=data?.totals.totalKnownFloatNgn;
 const save=async()=>{
  setSaving(true);setError('');setNotice('');
  try{
   const r=await apiFetch('/api/admin/capital-management',{method:'PUT',credentials:'include',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
    monnifyBalanceNgn:monnify.trim()===''?null:Number(monnify),refundReserveNgn:Number(refundReserve||0),
    projectedDailySalesNgn:dailySales.trim()===''?null:Number(dailySales),bufferDays:Number(bufferDays),
    otherProviders:providers.map(p=>({name:p.name,balanceNgn:Number(p.balanceNgn)}))
   })});
   const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||'Capital settings could not be saved.');
   setNotice('Capital assumptions and balance snapshots saved.');await refresh();
  }catch(e){setError(e instanceof Error?e.message:'Could not save capital settings.');}
  finally{setSaving(false);}
 };
 const statusText=useMemo(()=>data?.alerts.some(a=>a.level==='critical')?'Critical':data?.alerts.length?'Review required':'Within planned buffer',[data]);
 return <div className="hiro-admin-content hiro-capital">
  <div className="hiro-admin-heading"><div><p className="hiro-admin-kicker">TREASURY &amp; LIQUIDITY</p><h1>Capital management</h1><p>Track available float, protect refund reserves and plan supplier funding before orders stall.</p></div><div className="hiro-capital-toolbar"><span className="hiro-capital-status" data-status={data?.alerts.some(a=>a.level==='critical')?'critical':data?.alerts.length?'warning':'good'}>{statusText}</span><button onClick={refresh} disabled={loading}>↻ Refresh balances</button></div></div>
  {error&&<div className="hiro-capital-error" role="alert">{error}</div>}{notice&&<div className="hiro-capital-notice" role="status">{notice}</div>}
  {loading&&!data?<p className="hiro-admin-muted">Loading capital positions…</p>:null}
  {data&&<>
   <div className="hiro-capital-kpis">
    <article><small>Known provider float</small><b>{money(knownFloat)}</b><span>{data.totals.coverage.monnifySnapshotPresent?'Includes Monnify snapshot':'Partial: Monnify snapshot missing'}</span></article>
    <article><small>Refund reserve</small><b>{money(data.planner.refundReserveNgn)}</b><span>Protected amount, excluded from deployable capital</span></article>
    <article><small>Operating float target</small><b>{money(data.planner.operatingFloatTargetNgn)}</b><span>{data.planner.bufferDays}-day supplier funding buffer</span></article>
    <article><small>Net deployable capital</small><b data-negative={data.totals.netDeployableCapitalNgn!=null&&data.totals.netDeployableCapitalNgn<0}>{money(data.totals.netDeployableCapitalNgn)}</b><span>Known float less refund reserve and operating buffer</span></article>
   </div>
   <div className="hiro-capital-grid">
    <section className="hiro-capital-panel">
     <div className="hiro-capital-panel-head"><div><p className="hiro-admin-kicker">FLOAT &amp; LIQUIDITY</p><h2>Provider balances</h2></div><span>NGN equivalent</span></div>
     <div className="hiro-capital-provider"><div><b>Nexus production</b><small>Live balance · refreshed on request</small></div><strong>{money(data.balances.nexus.balanceNgn)}</strong><em data-status={data.balances.nexus.status==='live'?'good':'warning'}>{data.balances.nexus.status==='live'?'Live':'Unavailable'}</em></div>
     <div className="hiro-capital-provider"><div><b>Monnify merchant wallet</b><small>Manual verified snapshot · not a live production feed</small></div><strong>{money(data.balances.monnify.balanceNgn)}</strong><em data-status={data.balances.monnify.balanceNgn==null?'warning':'neutral'}>{data.balances.monnify.balanceNgn==null?'Not recorded':'Manual snapshot'}</em></div>
     {data.balances.otherProviders.map((p,i)=><div className="hiro-capital-provider" key={p.name+i}><div><b>{p.name}</b><small>Manual provider snapshot · {new Date(p.updatedAt).toLocaleString()}</small></div><strong>{money(p.balanceNgn)}</strong><em data-status="neutral">Manual snapshot</em></div>)}
     <p className="hiro-capital-note">Only the Nexus figure is queried live, using the production-only Nexus connection. Monnify and any additional providers are manual snapshots until their production balance feeds are configured.</p>
    </section>
    <section className="hiro-capital-panel">
     <div className="hiro-capital-panel-head"><div><p className="hiro-admin-kicker">REBALANCING PLANNER</p><h2>Daily funding forecast</h2></div><span>Based on last 30 days</span></div>
     <div className="hiro-capital-forecast"><div><small>Supplier cost / sales ratio</small><b>{data.planner.supplierCostRatio==null?'Insufficient cost history':(data.planner.supplierCostRatio*100).toFixed(1)+'%'}</b></div><div><small>Historical daily supplier spend</small><b>{money(data.planner.avgDailySupplierCostNgn)}</b></div><div><small>Projected daily supplier funding</small><b>{money(data.planner.projectedDailySupplierFundingNgn)}</b></div><div><small>Orders in sample window</small><b>{data.planner.historicalOrders}</b></div></div>
     <div className="hiro-capital-form">
      <label>Projected daily sales (₦)<input type="number" min="0" step="1000" value={dailySales} onChange={e=>setDailySales(e.target.value)} placeholder="Leave blank to use 30-day average"/></label>
      <label>Refund reserve (₦)<input type="number" min="0" step="1000" value={refundReserve} onChange={e=>setRefundReserve(e.target.value)}/></label>
      <label>Operating buffer (days)<select value={bufferDays} onChange={e=>setBufferDays(e.target.value)}>{[1,2,3,5,7,14,30].map(n=><option key={n} value={n}>{n} {n===1?'day':'days'}</option>)}</select></label>
     </div>
     <div className="hiro-capital-target"><span>Recommended operating float</span><b>{money(data.planner.operatingFloatTargetNgn)}</b></div>
    </section>
   </div>
   <section className="hiro-capital-panel hiro-capital-edit">
    <div className="hiro-capital-panel-head"><div><p className="hiro-admin-kicker">BALANCE SNAPSHOTS</p><h2>Update cash positions</h2></div><span>Admin-entered figures are timestamped</span></div>
    <div className="hiro-capital-form hiro-capital-form-wide">
     <label>Monnify wallet balance (₦)<input type="number" min="0" step="1000" value={monnify} onChange={e=>setMonnify(e.target.value)} placeholder="Enter verified balance"/></label>
     <label>Projected daily sales (₦)<input type="number" min="0" step="1000" value={dailySales} onChange={e=>setDailySales(e.target.value)} placeholder="Use historical average"/></label>
    </div>
    <div className="hiro-capital-provider-editor"><div><b>Additional API provider snapshots</b><small>For future providers or verified external balance sources; Nexus is already live above.</small></div>
     {providers.map((p,i)=><div className="hiro-capital-provider-row" key={i}><input aria-label="Provider name" value={p.name} onChange={e=>setProviders(old=>old.map((x,j)=>j===i?{...x,name:e.target.value}:x))} placeholder="Provider name"/><input aria-label="Provider balance in NGN" type="number" min="0" value={p.balanceNgn} onChange={e=>setProviders(old=>old.map((x,j)=>j===i?{...x,balanceNgn:e.target.value}:x))} placeholder="Balance in NGN"/><button type="button" onClick={()=>setProviders(old=>old.filter((_,j)=>j!==i))}>Remove</button></div>)}
     <button type="button" className="hiro-capital-add" onClick={()=>setProviders(old=>old.length>=10?old:[...old,{name:'',balanceNgn:''}])} disabled={providers.length>=10}>+ Add provider snapshot</button>
    </div>
    <div className="hiro-capital-save"><span>Monnify is currently shown as a manual snapshot because this project’s payment client remains sandbox-only.</span><button onClick={save} disabled={saving}>{saving?'Saving…':'Save capital settings'}</button></div>
   </section>
   {data.alerts.length>0&&<section className="hiro-capital-alerts"><h2>Liquidity alerts</h2>{data.alerts.map(a=><div key={a.code} data-level={a.level}><b>{a.level==='critical'?'Critical':'Review'}</b><span>{a.message}</span></div>)}</section>}
   <p className="hiro-capital-footnote">Planner estimates are advisory. They use recorded supplier costs from the last 30 days and the projected daily sales assumption above. They do not initiate transfers, top-ups or automatic rebalancing.</p>
  </>}
 </div>;
}

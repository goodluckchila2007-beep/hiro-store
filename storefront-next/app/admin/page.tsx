'use client';

import './admin-theme.css';
import Link from 'next/link';
import {useCallback,useEffect,useState} from 'react';
import {apiFetch} from '@/lib/api-client';
import {useToast} from '@/components/ui/toast-provider';
import CataloguePanel from './catalogue-panel';
import OrdersPanel from './orders-panel';
import PaymentsPanel from './payments-panel';
import GameAccountsPanel from './game-accounts-panel';
import BuyerEnquiriesPanel from './buyer-enquiries-panel';
import AccountTransactionsPanel from './account-transactions-panel';
import CustomersPanel from './customers-panel';
import PromotionsPanel from './promotions-panel';
import SupportInboxPanel from './support-inbox-panel';
import ReportsPanel from './reports-panel';
import CapitalManagementPanel from './capital-management-panel';
import StoreSettingsPanel from './store-settings-panel';
import TeamPayrollPanel from './team-payroll-panel';

type Section='overview'|'catalogue'|'orders'|'payments'|'gameAccounts'|'buyerEnquiries'|'accountTransactions'|'customers'|'promotions'|'support'|'reports'|'capital'|'settings'|'teamPayroll';
const formatOverviewMoney=(n:number|null|undefined,currency:string,rate:number|null|undefined)=>{
 if(n==null)return '—';
 if(currency==='USD'&&(!rate||rate<=0))return 'Set USD/NGN rate';
 const value=currency==='USD'?Number(n)/Number(rate):Number(n);
 return new Intl.NumberFormat(currency==='NGN'?'en-NG':'en-US',{style:'currency',currency,maximumFractionDigits:currency==='NGN'?0:2}).format(value);
};
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(Number(n||0));

export default function AdminDashboardPage(){
 const {toast}=useToast();
 const [checking,setChecking]=useState(true),[authorized,setAuthorized]=useState(false),[admin,setAdmin]=useState('');
 const [section,setSection]=useState<Section>('overview'),[notice,setNotice]=useState(''),[loading,setLoading]=useState(false);
 const [analytics,setAnalytics]=useState<any>(null),[products,setProducts]=useState<any[]>([]),[usdNgnRate,setUsdNgnRate]=useState('');
 const [nexusBalance,setNexusBalance]=useState<number|null>(null),[nexusBalanceLoading,setNexusBalanceLoading]=useState(false);
 const [commandCenter,setCommandCenter]=useState<any>(null);
 const [queueCounts,setQueueCounts]=useState<any>(null),[queueTarget,setQueueTarget]=useState(''),[queueRows,setQueueRows]=useState<any[]>([]),[queueBusy,setQueueBusy]=useState(false);
 const [revenueRange,setRevenueRange]=useState('30d'),[revenueData,setRevenueData]=useState<any>(null),[displayCurrency,setDisplayCurrency]=useState('NGN'),[defaultCurrency,setDefaultCurrency]=useState('NGN'),[reportingRate,setReportingRate]=useState(''),[preferencesSaving,setPreferencesSaving]=useState(false);

 const load=useCallback(async(target:Section)=>{
  setLoading(true);setNotice('');
  try{
   if(target==='orders'||target==='gameAccounts'){setLoading(false);return;}
  const url=target==='overview'?'/api/admin/analytics':'/api/admin/catalogue';
   const response=await apiFetch(url,{credentials:'include',headers:{Accept:'application/json'}});
   const data=await response.json().catch(()=>({}));
   if(!response.ok||!data.success)throw new Error(data.message||'Could not load this section.');
   if(target==='overview')setAnalytics(data.analytics);
   if(target==='catalogue'){setProducts(data.products||[]);setUsdNgnRate(data.usdNgnRate==null?'':String(data.usdNgnRate));}
  }catch(error){setNotice(error instanceof Error?error.message:'Could not load this section.');}
  finally{setLoading(false);}
 },[]);

 useEffect(()=>{
  apiFetch('/api/admin/session',{credentials:'include'}).then(async response=>{
   const data=await response.json().catch(()=>({}));
   if(!response.ok||!data.authenticated)throw new Error('Administrator sign-in required.');
   setAdmin(data.user?.name||data.user?.email||'Administrator');setAuthorized(true);
  }).catch(error=>setNotice(error.message||'Administrator sign-in required.')).finally(()=>setChecking(false));
 },[]);
 useEffect(()=>{if(authorized)load(section);},[authorized,section,load]);

 useEffect(()=>{
  if(!authorized)return;
  let active=true;setNexusBalanceLoading(true);
  apiFetch('/api/admin/nexus/balance',{credentials:'include',headers:{Accept:'application/json'}}).then(async response=>{
   const data=await response.json().catch(()=>({}));
   if(!response.ok||!data.success||data.balance==null)throw new Error(data.message||'Nexus balance unavailable.');
   if(active)setNexusBalance(Number(data.balance));
  }).catch(()=>{if(active)setNexusBalance(null);}).finally(()=>{if(active)setNexusBalanceLoading(false);});
  return()=>{active=false;};
 },[authorized]);

 useEffect(()=>{
  if(!authorized)return;
  let active=true;
  Promise.all([apiFetch('/api/admin/overview-queue',{credentials:'include'}),apiFetch('/api/admin/overview-preferences',{credentials:'include'})]).then(async([queueResponse,preferencesResponse])=>{
   const [queueData,preferencesData]=await Promise.all([queueResponse.json().catch(()=>({})),preferencesResponse.json().catch(()=>({}))]);
   if(active&&queueResponse.ok&&queueData.success)setQueueCounts(queueData.counts);
   if(active&&preferencesResponse.ok&&preferencesData.success){
    setDefaultCurrency(preferencesData.defaultCurrency||'NGN');setDisplayCurrency(preferencesData.defaultCurrency||'NGN');
    setReportingRate(preferencesData.usdNgnRate==null?'':String(preferencesData.usdNgnRate));
   }
  }).catch(()=>{});
  return()=>{active=false;};
 },[authorized]);

 useEffect(()=>{
  if(!authorized)return;
  let active=true;
  apiFetch('/api/admin/overview-revenue?range='+encodeURIComponent(revenueRange),{credentials:'include'}).then(async response=>{
   const data=await response.json().catch(()=>({}));
   if(active&&response.ok&&data.success)setRevenueData(data);
  }).catch(()=>{});
  return()=>{active=false;};
 },[authorized,revenueRange]);

 useEffect(()=>{
  if(!authorized)return;
  let active=true,busy=false;
  const refresh=async()=>{
   if(busy)return;busy=true;
   try{
    const response=await apiFetch('/api/admin/command-center',{credentials:'include',headers:{Accept:'application/json'}});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.success)throw new Error('Command Center status unavailable.');
    if(active)setCommandCenter(data);
   }catch{if(active)setCommandCenter(null);}
   finally{busy=false;}
  };
  refresh();const timer=window.setInterval(refresh,30000);
  return()=>{active=false;window.clearInterval(timer);};
 },[authorized]);

 async function openQueue(target:string){
  setQueueTarget(target);setQueueRows([]);setQueueBusy(true);
  try{
   const url=target==='topups'?'/api/admin/orders':target==='enquiries'?'/api/admin/game-account-enquiries':'/api/admin/game-account-transactions';
   const response=await apiFetch(url,{credentials:'include',headers:{Accept:'application/json'}});
   const data=await response.json().catch(()=>({}));
   if(!response.ok||!data.success)throw new Error(data.message||'Unable to open this queue.');
   const rows=target==='topups'
    ?(data.orders||[]).filter((order:any)=>Number(order.amountCharged||0)>0&&!['Refunded','Cancelled','Failed','Completed'].includes(String(order.status||''))&&Date.now()-Date.parse(order.paidAt||'')>=15*60*1000&&(order.items||[]).some((item:any)=>['pending','processing','failed'].includes(String(item.fulfillmentStatus||'').toLowerCase())))
    :target==='enquiries'?(data.enquiries||[]).filter((enquiry:any)=>enquiry.status==='new'):(data.transactions||[]).filter((transaction:any)=>transaction.status==='disputed'||transaction.refundStatus==='requested');
   setQueueRows(rows);
  }catch(error){setNotice(error instanceof Error?error.message:'Unable to open this queue.');}
  finally{setQueueBusy(false);}
 }

 async function saveOverviewPreferences(){
  setPreferencesSaving(true);
  try{
   const response=await apiFetch('/api/admin/overview-preferences',{method:'PUT',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({defaultCurrency,usdNgnRate:reportingRate})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok||!data.success)throw new Error(data.message||'Could not save overview preferences.');
   setDisplayCurrency(data.defaultCurrency);setDefaultCurrency(data.defaultCurrency);setReportingRate(String(data.usdNgnRate));
   setNotice('Overview currency preferences saved.');
  }catch(error){setNotice(error instanceof Error?error.message:'Could not save overview preferences.');}
  finally{setPreferencesSaving(false);}
 }

 if(checking)return <main className="hiro-admin-loading">Checking administrator session…</main>;
 if(!authorized)return <main className="hiro-admin-auth"><div><span className="hiro-admin-mark">H</span><p className="hiro-admin-kicker">HIRO STORE OPERATIONS</p><h1>Admin access required</h1><p>{notice||'Sign in with an administrator account to open the dashboard.'}</p><Link href="/admin/login" className="hiro-admin-button">Sign in to admin dashboard</Link></div></main>;

 const a=analytics||{};
 return <main className={'hiro-admin-shell hiro-admin-overview-only '+(section==='catalogue'?'hiro-admin-catalogue-shell':'')}>
  <aside className="hiro-admin-sidebar hiro-admin-navrail">
   <div className="hiro-admin-navbrand"><span>H</span><div><b>HIRO STORE</b><small>OPERATIONS</small></div></div>
   <p>WORKSPACE</p>
   <nav>
    <button type="button" className={section==='overview'?'active':''} onClick={()=>setSection('overview')}><span>▦</span>Overview</button>
    <button type="button" className={section==='catalogue'?'active':''} onClick={()=>setSection('catalogue')}><span>◇</span>Catalogue &amp; pricing</button>
    <button type="button" className={section==='orders'?'active':''} onClick={()=>setSection('orders')}><span>⇄</span>Orders &amp; fulfilment</button>
    <button type="button" className={section==='payments'?'active':''} onClick={()=>setSection('payments')}><span>₦</span>Payments &amp; reconciliation</button>
    <button type="button" className={section==='gameAccounts'?'active':''} onClick={()=>setSection('gameAccounts')}><span>◎</span>Game accounts</button>
    <button type="button" className={section==='buyerEnquiries'?'active':''} onClick={()=>setSection('buyerEnquiries')}><span>✉</span>Buyer enquiries</button>
    <button type="button" className={section==='accountTransactions'?'active':''} onClick={()=>setSection('accountTransactions')}><span>₦</span>Account transactions &amp; payouts</button>
    <button type="button" className={section==='customers'?'active':''} onClick={()=>setSection('customers')}><span>♙</span>Customers</button>
    <button type="button" className={section==='promotions'?'active':''} onClick={()=>setSection('promotions')}><span>％</span>Promotions &amp; rewards</button>
    <button type="button" className={section==='support'?'active':''} onClick={()=>setSection('support')}><span>✉</span>Support &amp; Inbox</button>
    <button type="button" className={section==='reports'?'active':''} onClick={()=>setSection('reports')}><span>▤</span>Reports</button>
    <button type="button" className={section==='capital'?'active':''} onClick={()=>setSection('capital')}><span>₦</span>Capital management</button>
    <button type="button" className={section==='settings'?'active':''} onClick={()=>setSection('settings')}><span>⚙</span>Store settings</button>
    <button type="button" className={section==='teamPayroll'?'active':''} onClick={()=>setSection('teamPayroll')}><span>♙</span>Team &amp; Payroll</button>
   </nav>
   <div className="hiro-admin-navfoot">Nexus production only</div>
  </aside>
  <section className="hiro-admin-main">
   <header className="hiro-admin-top">
    <div><span>HIRO STORE / ADMIN</span><b>{admin}</b></div>
    <div className="hiro-admin-top-actions">
     <button onClick={()=>load(section)}>↻ Refresh</button>
     <button className="hiro-admin-logout" onClick={async()=>{
      const response=await apiFetch('/api/admin/logout',{method:'POST',credentials:'include'});
      if(response.ok){toast({title:'Admin signed out',kind:'success'});window.location.assign('/admin/login');}
      else{setNotice('Could not end the admin session. Please try again.');toast({title:'Could not sign out',description:'Please try again.',kind:'error'});}
     }}>Sign out</button>
    </div>
   </header>
   {section==='teamPayroll'?<TeamPayrollPanel/>:section==='settings'?<StoreSettingsPanel/>:section==='capital'?<CapitalManagementPanel/>:section==='reports'?<ReportsPanel/>:section==='support'?<SupportInboxPanel/>:section==='promotions'?<PromotionsPanel/>:section==='customers'?<CustomersPanel/>:section==='accountTransactions'?<AccountTransactionsPanel/>:section==='buyerEnquiries'?<BuyerEnquiriesPanel/>:section==='gameAccounts'?<GameAccountsPanel/>:section==='overview'?<div className="hiro-admin-content">
    <div className="hiro-admin-heading"><div><p className="hiro-admin-kicker">CONTROL CENTRE</p><h1>Overview</h1><p>Your HIRO STORE business at a glance.</p></div></div>
    {notice&&<div className="hiro-admin-notice" role="status">{notice}<button onClick={()=>setNotice('')}>Dismiss</button></div>}
    {(loading||nexusBalanceLoading)&&<p className="hiro-admin-muted">Loading live overview data…</p>}
    <div className="hiro-admin-overview-kpis">
     <article><small>Gross merchandise value</small><b>{a.money?money(a.money.totalRevenue):'—'}</b><span>Paid store orders</span></article>
     <article><small>Failed API callbacks</small><b>—</b><span>Callback monitoring not connected</span></article>
     <article><small>Open account disputes</small><b>—</b><span>Dispute count not connected</span></article>
     <article><small>Monnify balance</small><b>—</b><span>Live balance source not connected</span></article>
     <article><small>Nexus balance</small><b>{nexusBalance==null?'—':money(nexusBalance)}</b><span>{nexusBalance==null?'Live production balance unavailable':'Live production balance'}</span></article>
    </div>
    <section className="hiro-admin-command-center">
     <div className="hiro-admin-command-heading"><div><p className="hiro-admin-kicker">COMMAND CENTER</p><h2>Live health</h2></div><span>{commandCenter?.checkedAt?'Auto-checks every 30 seconds':'Checking services…'}</span></div>
     <div className="hiro-admin-health-strip">
      <article><div className="hiro-admin-health-label"><span className="hiro-admin-health-dot" data-status={commandCenter?.nexus?.status||'unknown'}></span><small>Nexus production API</small></div><b>{commandCenter?.nexus?.status==='healthy'?'Operational':commandCenter?.nexus?.status==='unavailable'?'Unavailable':'Checking'}</b><span>Live production API check</span></article>
      <article><div className="hiro-admin-health-label"><span className="hiro-admin-health-dot" data-status={commandCenter?.webhook?.status||'unknown'}></span><small>Monnify webhooks</small></div><b>{commandCenter?.webhook?.status==='configured'?'Configured':commandCenter?.webhook?.status==='not_configured'?'Not configured':commandCenter?.webhook?.status==='unknown'?'Unknown':'Checking'}</b><span>{commandCenter?.webhook?.lastReceivedAt?'Last received '+new Date(commandCenter.webhook.lastReceivedAt).toLocaleString():'No webhook received yet'} · {commandCenter?.webhook?.mode||'—'}</span></article>
      <article><div className="hiro-admin-health-label"><span className="hiro-admin-health-dot" data-status={commandCenter?.fulfillment?.averageMinutes!=null?'healthy':'unknown'}></span><small>Average fulfilment latency</small></div><b>{commandCenter?.fulfillment?.averageMinutes!=null?commandCenter.fulfillment.averageMinutes.toFixed(1)+' min':'—'}</b><span>{commandCenter?.fulfillment?.sampleSize?commandCenter.fulfillment.sampleSize+' completed Nexus orders':'No completed timing records yet'}</span></article>
     </div>
    </section>
    <section className="hiro-admin-action-queue">
     <div className="hiro-admin-command-heading"><div><p className="hiro-admin-kicker">ACTION QUEUE</p><h2>Needs attention</h2></div><span>Click an item to open its work list</span></div>
     <div className="hiro-admin-queue-grid">
      <button type="button" onClick={()=>openQueue('topups')}><small>STUCK TOP-UPS</small><b>{queueCounts?.stuckTopups??'—'}</b><span>Paid orders with unresolved fulfilment after 15 minutes</span><em>Open top-ups <span>↗</span></em></button>
      <button type="button" onClick={()=>openQueue('enquiries')}><small>BUYER ENQUIRIES</small><b>{queueCounts?.newEnquiries??'—'}</b><span>New buyer enquiries awaiting a response</span><em>Review enquiries <span>↗</span></em></button>
      <button type="button" onClick={()=>openQueue('payouts')}><small>PAYOUT HOLD</small><b>{queueCounts?.payoutHolds??'—'}</b><span>Disputed transactions or pending buyer refunds</span><em>Review payout holds <span>↗</span></em></button>
     </div>
     {queueTarget&&<div className="hiro-admin-queue-detail">
      <div className="hiro-admin-queue-detail-head"><h3>{queueTarget==='topups'?'Stuck top-ups':queueTarget==='enquiries'?'New buyer enquiries':'Payout holds'}</h3><button type="button" onClick={()=>setQueueTarget('')}>Close</button></div>
      {queueBusy?<p className="hiro-admin-muted">Loading work list…</p>:queueRows.length?queueRows.map((row:any,index:number)=><div className="hiro-admin-queue-row" key={row.orderId||row.id||index}><b>{row.orderId||row.publicRef||('Enquiry #'+row.id)}</b><span>{row.status||row.refundStatus||'Needs review'}</span><small>{row.customerName||row.buyerName||row.listingTitle||row.email||''}</small></div>):<p className="hiro-admin-muted">No items currently need attention.</p>}
     </div>}
    </section>
    <section className="hiro-admin-revenue-split">
     <div className="hiro-admin-command-heading"><div><p className="hiro-admin-kicker">REVENUE</p><h2>Split revenue view</h2></div><span>Revenue in the selected period</span></div>
     <div className="hiro-admin-revenue-controls">
      <div className="hiro-admin-range-tabs">{[['today','Today'],['7d','7 days'],['30d','30 days'],['90d','90 days'],['all','All time']].map(([value,label])=><button type="button" key={value} className={revenueRange===value?'active':''} onClick={()=>setRevenueRange(value)}>{label}</button>)}</div>
      <label>Display currency <select value={displayCurrency} onChange={event=>setDisplayCurrency(event.target.value)}><option value="NGN">NGN · ₦</option><option value="USD">USD · $</option></select></label>
     </div>
     <div className="hiro-admin-revenue-cards">
      <article><small>TOP-UP REVENUE</small><b>{formatOverviewMoney(revenueData?.revenue?.topupRevenueNgn,displayCurrency,revenueData?.usdNgnRate)}</b><span>Paid top-up orders</span></article>
      <article><small>ACCOUNT MARKETPLACE</small><b>{formatOverviewMoney(revenueData?.revenue?.accountMarketplaceFeeNgn,displayCurrency,revenueData?.usdNgnRate)}</b><span>HIRO STORE 10% platform fees</span></article>
      <article><small>RESELLER MARGIN</small><b>{revenueData?.revenue?.resellerMarginNgn==null?'—':formatOverviewMoney(revenueData.revenue.resellerMarginNgn,displayCurrency,revenueData?.usdNgnRate)}</b><span>{revenueData?.revenue?.uncostedUnits?revenueData.revenue.uncostedUnits+' units missing verified supplier cost':'Top-up revenue less supplier cost'}</span></article>
     </div>
     <div className="hiro-admin-currency-settings">
      <label>NGN per 1 USD<input inputMode="decimal" value={reportingRate} onChange={event=>setReportingRate(event.target.value)} placeholder="Enter reporting exchange rate"/></label>
      <button type="button" disabled={preferencesSaving||(defaultCurrency==='USD'&&(!Number(reportingRate)||Number(reportingRate)<=0))} onClick={saveOverviewPreferences}>{preferencesSaving?'Saving…':'Save default currency & rate'}</button>
      <span>Default currency: {defaultCurrency}. Choose USD or NGN above, then save to make it the default.</span>
     </div>
    </section>
   </div>:section==='catalogue'?<CataloguePanel products={products} usdNgnRate={usdNgnRate} notice={notice} onRefresh={()=>load('catalogue')} onNotice={setNotice}/>:section==='orders'?<OrdersPanel/>:<PaymentsPanel/>}
  </section>
 </main>;
}

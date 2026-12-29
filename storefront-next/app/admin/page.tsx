'use client';
import './admin-theme.css';
import Link from 'next/link';
import {useCallback,useEffect,useState} from 'react';
import {apiFetch} from '@/lib/api-client';
import {useToast} from '@/components/ui/toast-provider';
import GameAccountTransactionsPanel from './game-account-transactions-panel';
import AdminSupportInbox from './support-inbox';
type Section='overview'|'catalogue'|'orders'|'payments'|'customers'|'game-accounts'|'buyer-enquiries'|'game-account-transactions'|'support'|'promotions'|'reports'|'capital'|'settings';
type Listing={id:number;publicRef:string;sellerName:string;sellerEmail:string;sellerPhone:string;sellerBankName:string;sellerBankAccountName:string;sellerBankAccountNumber:string;game:string;title:string;description:string;askingPriceNgn:number;skinCount:number;highestRank:string;accountRegion:string;photos:string[];ownershipEvidence:string;status:string;reviewReason?:string|null;identityVerified:boolean;ownershipVerified:boolean;transferPolicyConfirmed:boolean;identityEvidenceRef:string;ownershipEvidenceRef:string;transferPolicyEvidenceRef:string;events?:{actorRole:string;action:string;reason?:string;createdAt:string}[]};
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(Number(n||0));
const nav=[['overview','Overview'],['catalogue','Catalogue & pricing'],['orders','Orders & fulfilment'],['payments','Payments'],['game-accounts','Game accounts'],['buyer-enquiries','Buyer enquiries'],['game-account-transactions','Account transactions & payouts'],['customers','Customers'],['promotions','Promotions & rewards'],['support','Support inbox'],['reports','Reports'],['capital','Capital Management'],['settings','Store settings']] as const;
export default function AdminDashboardPage(){
 const {toast}=useToast();
 const [checking,setChecking]=useState(true),[authorized,setAuthorized]=useState(false),[admin,setAdmin]=useState('');
 const [section,setSection]=useState<Section>('overview'),[notice,setNotice]=useState(''),[loading,setLoading]=useState(false);
 const [analytics,setAnalytics]=useState<any>(null),[capital,setCapital]=useState<any>(null),[capitalSaving,setCapitalSaving]=useState(false),[capitalForm,setCapitalForm]=useState<any>({direction:'inflow',category:'capital_injection',amountNgn:'',description:'',reference:'',occurredAt:new Date().toISOString().slice(0,10)}),[orders,setOrders]=useState<any[]>([]),[payments,setPayments]=useState<any[]>([]),[paymentSummary,setPaymentSummary]=useState<any>(null),[customers,setCustomers]=useState<any[]>([]),[coupons,setCoupons]=useState<any[]>([]),[settings,setSettings]=useState<any>(null),[products,setProducts]=useState<any[]>([]);
 const [listings,setListings]=useState<Listing[]>([]),[enquiries,setEnquiries]=useState<any[]>([]),[filter,setFilter]=useState('pending'),[reasons,setReasons]=useState<Record<number,string>>({});
 const [orderLookup,setOrderLookup]=useState(''),[orderDetail,setOrderDetail]=useState<any>(null),[orderDetailLoading,setOrderDetailLoading]=useState(false),[showOrderPlayerData,setShowOrderPlayerData]=useState(false);
 const [orderStatusFilter,setOrderStatusFilter]=useState('all');
 const [recoveryReasons,setRecoveryReasons]=useState<Record<number,string>>({});
  const [nexusBalance,setNexusBalance]=useState<any>(null),[nexusBalanceLoading,setNexusBalanceLoading]=useState(false),[nexusBalanceConfirmed,setNexusBalanceConfirmed]=useState(false),[paymentReconcileBusy,setPaymentReconcileBusy]=useState(false),[paymentReconcileOutcome,setPaymentReconcileOutcome]=useState<any>(null);
 const [commandCenter,setCommandCenter]=useState<any>(null);
 const [checks,setChecks]=useState<Record<number,{identityVerified:boolean;ownershipVerified:boolean;transferPolicyConfirmed:boolean;identityEvidenceRef:string;ownershipEvidenceRef:string;transferPolicyEvidenceRef:string}>>({});
 const [usdNgnRate,setUsdNgnRate]=useState(''),[catalogueQuery,setCatalogueQuery]=useState(''),[catalogueCategory,setCatalogueCategory]=useState('all'),[cataloguePage,setCataloguePage]=useState(0),[catalogueEdits,setCatalogueEdits]=useState<Record<number,{retailPriceNgn:string;enabled:boolean;supplierAvailabilityConfirmed:boolean;regionConfirmed:boolean;fulfilmentConfirmed:boolean;confirmationNote:string}>>({}),[catalogueImporting,setCatalogueImporting]=useState(false),[metadataSyncing,setMetadataSyncing]=useState(false),[fxSaving,setFxSaving]=useState(false),[savingProduct,setSavingProduct]=useState<number|null>(null),[settingsSaving,setSettingsSaving]=useState(false);
 const load=useCallback(async(target:Section)=>{
  setLoading(true);setNotice('');
  try{const urls:Record<Section,string>={overview:'/api/admin/analytics',catalogue:'/api/admin/catalogue',orders:'/api/admin/orders',payments:'/api/admin/payments',customers:'/api/admin/customers','game-accounts':'/api/admin/game-account-listings?status='+encodeURIComponent(filter),'buyer-enquiries':'/api/admin/game-account-enquiries','game-account-transactions':'/api/admin/game-account-transactions',support:'/api/admin/support/conversations',promotions:'/api/admin/coupons',reports:'/api/admin/analytics',capital:'/api/admin/capital',settings:'/api/admin/settings'};
   const r=await apiFetch(urls[target],{credentials:'include',headers:{Accept:'application/json'}}),d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Could not load this section.');
   if(target==='overview'||target==='reports')setAnalytics(d.analytics);if(target==='capital')setCapital(d);if(target==='catalogue'){setProducts(d.products||[]);setUsdNgnRate(d.usdNgnRate==null?'':String(d.usdNgnRate));setCataloguePage(0);}if(target==='orders'){
    setOrders(d.orders||[]);   }if(target==='payments'){setPayments(d.payments||[]);setPaymentSummary(d.summary||{});}if(target==='customers')setCustomers(d.customers||[]);if(target==='game-accounts')setListings(d.listings||[]);if(target==='buyer-enquiries')setEnquiries(d.enquiries||[]);if(target==='promotions')setCoupons(d.coupons||[]);if(target==='settings')setSettings(d);
  }catch(e){setNotice(e instanceof Error?e.message:'Could not load this section.');}finally{setLoading(false);}
 },[filter]);
 useEffect(()=>{apiFetch('/api/admin/session',{credentials:'include'}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok||!d.authenticated)throw new Error('Administrator sign-in required.');setAdmin(d.user?.name||d.user?.email||'Administrator');setAuthorized(true);}).catch(e=>setNotice(e.message||'Administrator sign-in required.')).finally(()=>setChecking(false));},[]);
 useEffect(()=>{if(authorized)load(section);},[authorized,section,load]);
 useEffect(()=>{if(!authorized)return;let active=true;setNexusBalanceLoading(true);apiFetch('/api/admin/nexus/balance',{credentials:'include',headers:{Accept:'application/json'}}).then(async response=>{const data=await response.json().catch(()=>({}));if(!response.ok||!data.success||data.balance==null)throw new Error(data.message||'Nexus balance unavailable.');if(active)setNexusBalance(data.balance);}).catch(error=>{if(active){setNexusBalance(null);setNotice(error instanceof Error?error.message:'Nexus balance unavailable.');}}).finally(()=>{if(active)setNexusBalanceLoading(false);});return()=>{active=false;};},[authorized]);
 useEffect(()=>{if(!authorized)return;let active=true;let busy=false;const refresh=async()=>{if(busy)return;busy=true;try{const response=await apiFetch('/api/admin/command-center',{credentials:'include',headers:{Accept:'application/json'}});const data=await response.json().catch(()=>({}));if(!response.ok||!data.success)throw new Error(data.message||'Command Center status unavailable.');if(active)setCommandCenter(data);}catch{if(active)setCommandCenter(null);}finally{busy=false;}};refresh();const timer=window.setInterval(refresh,30000);return()=>{active=false;window.clearInterval(timer);};},[authorized]);

 async function lookupOrder(value=orderLookup){
  const id=value.trim();if(!id){setNotice('Enter an order ID to search.');return;}
  setOrderDetailLoading(true);setOrderDetail(null);setShowOrderPlayerData(false);setNexusBalance(null);setNexusBalanceConfirmed(false);setPaymentReconcileOutcome(null);
  try{const r=await apiFetch('/api/admin/orders/'+encodeURIComponent(id),{credentials:'include',headers:{Accept:'application/json'}}),d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Order lookup failed.');
   setOrderDetail(d.order);setOrderLookup(d.order.orderId);
  }catch(e){const message=e instanceof Error?e.message:'Order lookup failed.';setNotice(message);toast({title:'Order not found',description:message,kind:'error'});}
  finally{setOrderDetailLoading(false);}
 }
 async function reconcileOrderPayment(){
  if(!orderDetail?.orderId)return;
  const targetOrderId=orderDetail.orderId;
  setPaymentReconcileBusy(true);setPaymentReconcileOutcome(null);setNotice('');
  try{
   const r=await apiFetch('/api/admin/orders/'+encodeURIComponent(targetOrderId)+'/monnify/reconcile',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({})});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Monnify verification could not run.');
   await lookupOrder(targetOrderId);
   await load('orders');
   setPaymentReconcileOutcome(d);
  }catch(e){
   const message=e instanceof Error?e.message:'Monnify verification failed.';
   setPaymentReconcileOutcome({success:false,message});
   setNotice(message);
   toast({title:'Payment check failed',description:message,kind:'error'});
  }finally{setPaymentReconcileBusy(false);}
 }
 async function checkNexusBalance(){
  setNexusBalanceLoading(true);setNexusBalance(null);setNexusBalanceConfirmed(false);
  try{const r=await apiFetch('/api/admin/nexus/balance',{credentials:'include',headers:{Accept:'application/json'}}),d=await r.json().catch(()=>({}));if(!r.ok||!d.success||d.balance==null)throw new Error(d.message||'Could not retrieve the live Nexus production balance.');setNexusBalance(d.balance);}
  catch(e){const message=e instanceof Error?e.message:'Could not retrieve the Nexus production balance.';setNotice(message);toast({title:'Nexus balance unavailable',description:message,kind:'error'});}
  finally{setNexusBalanceLoading(false);}
 }
 async function review(l:Listing,status:string){const c=checks[l.id]||{identityVerified:l.identityVerified,ownershipVerified:l.ownershipVerified,transferPolicyConfirmed:l.transferPolicyConfirmed,identityEvidenceRef:l.identityEvidenceRef||'',ownershipEvidenceRef:l.ownershipEvidenceRef||'',transferPolicyEvidenceRef:l.transferPolicyEvidenceRef||''},reason=reasons[l.id]||'';
  if(['rejected','suspended','removed'].includes(status)&&!reason.trim()){setNotice('A reason is required for this action.');return;}
  if(status==='approved'&&!(c.identityVerified&&c.ownershipVerified&&c.transferPolicyConfirmed&&c.identityEvidenceRef.trim().length>=5&&c.ownershipEvidenceRef.trim().length>=5&&c.transferPolicyEvidenceRef.trim().length>=5)){setNotice('Approval requires all three checks and a recorded evidence reference for each.');return;}
  try{const r=await apiFetch('/api/admin/game-account-listings/'+l.id,{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({status,reason,checks:c})}),d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw new Error(d.message||'Review failed.');setNotice(d.message);toast({title:'Listing review saved',description:d.message,kind:'success'});await load('game-accounts');}catch(e){const message=e instanceof Error?e.message:'Review failed.';setNotice(message);toast({title:'Could not save review',description:message,kind:'error'});}}
 if(checking)return <main className="hiro-admin-loading">Checking administrator session…</main>;
 if(!authorized)return <main className="hiro-admin-auth"><div><span className="hiro-admin-mark">H</span><p className="hiro-admin-kicker">HIRO STORE OPERATIONS</p><h1>Admin access required</h1><p>{notice||'Sign in with an administrator account to open the dashboard.'}</p><Link href="/admin/login" className="hiro-admin-button">Sign in to admin dashboard</Link></div></main>;
 const title=nav.find(x=>x[0]===section)?.[1]||'Overview',a=analytics||{}; const orderNeedsAttention=(o:any)=>['Failed','Partially Completed'].includes(String(o.status))||(o.items||[]).some((i:any)=>['Failed','Partially Completed'].includes(String(i.fulfillmentStatus)));
 const orderIsProcessing=(o:any)=>String(o.status)==='Processing'||(o.items||[]).some((i:any)=>String(i.fulfillmentStatus)==='Processing');
 const orderIsCompleted=(o:any)=>!['Refunded','Cancelled','Failed','Pending'].includes(String(o.paymentStatus))&&(String(o.status)==='Completed'||((o.items||[]).length>0&&(o.items||[]).every((i:any)=>String(i.fulfillmentStatus)==='Completed')));
 const orderFilterCounts={all:orders.length,attention:orders.filter(orderNeedsAttention).length,processing:orders.filter(orderIsProcessing).length,completed:orders.filter(orderIsCompleted).length};
 const filteredOrders=orders.filter(o=>orderStatusFilter==='all'||(orderStatusFilter==='attention'&&orderNeedsAttention(o))||(orderStatusFilter==='processing'&&orderIsProcessing(o))||(orderStatusFilter==='completed'&&orderIsCompleted(o)));
 return <main className="hiro-admin-shell hiro-admin-overview-only">
  <section className="hiro-admin-main">
   <header className="hiro-admin-top">
    <div><span>HIRO STORE / ADMIN</span><b>{admin}</b></div>
    <div className="hiro-admin-top-actions">
     <button onClick={()=>{load('overview');apiFetch('/api/admin/command-center',{credentials:'include',headers:{Accept:'application/json'}}).then(async r=>{const d=await r.json().catch(()=>({}));if(r.ok&&d.success)setCommandCenter(d);});}}>↻ Refresh</button>
     <button className="hiro-admin-logout" onClick={async()=>{const response=await apiFetch("/api/admin/logout",{method:"POST",credentials:"include"});if(response.ok){toast({title:'Admin signed out',kind:'success'});window.location.assign("/admin/login");}else{setNotice("Could not end the admin session. Please try again.");toast({title:'Could not sign out',description:'Please try again.',kind:'error'});}}}>Sign out</button>
    </div>
   </header>
   <div className="hiro-admin-content">
    <div className="hiro-admin-heading"><div><p className="hiro-admin-kicker">CONTROL CENTRE</p><h1>Overview</h1><p>Your HIRO STORE business at a glance.</p></div></div>
    {notice&&<div className="hiro-admin-notice" role="status">{notice}<button onClick={()=>setNotice('')}>Dismiss</button></div>}
    {(loading||nexusBalanceLoading)&&<p className="hiro-admin-muted">Loading live overview data…</p>}
    <div className="hiro-admin-overview-kpis">
     <article><small>Gross merchandise value</small><b>{a.money?money(a.money.totalRevenue):'—'}</b><span>Paid store orders</span></article>
     <article><small>Failed API callbacks</small><b>—</b><span>Callback monitoring not connected</span></article>
     <article><small>Open account disputes</small><b>—</b><span>Dispute count not connected</span></article>
     <article><small>Monnify balance</small><b>—</b><span>Live balance source not connected</span></article>
     <article><small>Nexus balance</small><b>{nexusBalance==null?'—':money(Number(nexusBalance))}</b><span>{nexusBalance==null?'Live production balance unavailable': 'Live production balance'}</span></article>
    </div>

    <section className="hiro-admin-command-center">
     <div className="hiro-admin-command-heading"><div><p className="hiro-admin-kicker">COMMAND CENTER</p><h2>Live health</h2></div><span>{commandCenter?.checkedAt?'Auto-checks every 30 seconds':'Checking services…'}</span></div>
     <div className="hiro-admin-health-strip">
      <article><div className="hiro-admin-health-label"><span className="hiro-admin-health-dot" data-status={commandCenter?.nexus?.status||'unknown'}></span><small>Nexus production API</small></div><b>{commandCenter?.nexus?.status==='healthy'?'Operational':commandCenter?.nexus?.status==='unavailable'?'Unavailable':'Checking'}</b><span>Live production API check</span></article>
      <article><div className="hiro-admin-health-label"><span className="hiro-admin-health-dot" data-status={commandCenter?.webhook?.status||'unknown'}></span><small>Monnify webhooks</small></div><b>{commandCenter?.webhook?.status==='configured'?'Configured':commandCenter?.webhook?.status==='not_configured'?'Not configured':commandCenter?.webhook?.status==='unknown'?'Unknown':'Checking'}</b><span>{commandCenter?.webhook?.lastReceivedAt?'Last received '+new Date(commandCenter.webhook.lastReceivedAt).toLocaleString():'No webhook received yet'} · {commandCenter?.webhook?.mode||'—'}</span></article>
      <article><div className="hiro-admin-health-label"><span className="hiro-admin-health-dot" data-status={commandCenter?.fulfillment?.averageMinutes!=null?'healthy':'unknown'}></span><small>Average fulfilment latency</small></div><b>{commandCenter?.fulfillment?.averageMinutes!=null?commandCenter.fulfillment.averageMinutes.toFixed(1)+' min':'—'}</b><span>{commandCenter?.fulfillment?.sampleSize?commandCenter.fulfillment.sampleSize+' completed Nexus orders':'No completed timing records yet'}</span></article>
     </div>
    </section>
   </div>
  </section>
 </main>;
}

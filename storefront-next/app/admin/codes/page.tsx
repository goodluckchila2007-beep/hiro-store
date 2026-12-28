'use client';

import {useCallback,useEffect,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {apiFetch} from '@/lib/api-client';

type Campaign={id:number;title:string;gameCategoryId:string;diamondAmount:number;winnerCount:number;startsAt:string|null;endsAt:string|null;active:boolean;issuedCount:number;pendingCount:number;fulfilledCount:number};
type GiveawayCode={id:number;campaignId:number;code:string;status:string;playerId:string|null;serverId:string|null;redeemedAt:string|null;fulfilledAt:string|null;customerName:string|null;customerEmail:string|null};
type AdminReferral={userId:number;name:string;email:string;code:string|null;createdAt:string|null};
type StoreCoupon={id:number;code:string;discountType:string;discountValue:number;active:boolean;redemptionCount:number;endsAt:string|null};

export default function AdminCodesPage(){
 const [authorized,setAuthorized]=useState(false),[checking,setChecking]=useState(true),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[notice,setNotice]=useState('');
 const [campaigns,setCampaigns]=useState<Campaign[]>([]),[codes,setCodes]=useState<GiveawayCode[]>([]),[admins,setAdmins]=useState<AdminReferral[]>([]),[coupons,setCoupons]=useState<StoreCoupon[]>([]);
 const [discountCode,setDiscountCode]=useState(''),[discountType,setDiscountType]=useState('percent'),[discountValue,setDiscountValue]=useState('10'),[discountUsage,setDiscountUsage]=useState('0'),[couponSaving,setCouponSaving]=useState(false);
 const [title,setTitle]=useState('Weekly MLBB Diamond Giveaway'),[gameCategoryId,setGameCategoryId]=useState('mobile_legends_global'),[diamondAmount,setDiamondAmount]=useState('23'),[winnerCount,setWinnerCount]=useState('5'),[startsAt,setStartsAt]=useState(''),[endsAt,setEndsAt]=useState('');
 const load=useCallback(async()=>{
  setLoading(true);setNotice('');
  try{
   const [giveawayResponse,referralResponse,couponResponse]=await Promise.all([
    apiFetch('/api/admin/giveaways',{credentials:'include',headers:{Accept:'application/json'}}),
    apiFetch('/api/admin/referral-codes',{credentials:'include',headers:{Accept:'application/json'}}),
    apiFetch('/api/admin/coupons',{credentials:'include',headers:{Accept:'application/json'}})
   ]);
   const [d,rd,cd]=await Promise.all([giveawayResponse.json().catch(()=>({})),referralResponse.json().catch(()=>({})),couponResponse.json().catch(()=>({}))]);
   if(!giveawayResponse.ok||!d.success)throw new Error(d.message||'Could not load code management.');
   if(!referralResponse.ok||!rd.success)throw new Error(rd.message||'Could not load administrator referral codes.');
   if(!couponResponse.ok||!cd.success)throw new Error(cd.message||'Could not load store discount codes.');
   setCampaigns(d.campaigns||[]);setCodes(d.codes||[]);setAdmins(rd.admins||[]);setCoupons(cd.coupons||[]);
  }catch(e){setNotice(e instanceof Error?e.message:'Could not load code management.');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{apiFetch('/api/admin/session',{credentials:'include'}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok||!d.authenticated)throw new Error('Administrator sign-in required.');setAuthorized(true);}).catch(e=>setNotice(e instanceof Error?e.message:'Administrator sign-in required.')).finally(()=>setChecking(false));},[]);
 useEffect(()=>{if(authorized)load();},[authorized,load]);
 async function createCampaign(e:FormEvent){
  e.preventDefault();setSaving(true);setNotice('');
  try{const r=await apiFetch('/api/admin/giveaways',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({title,gameCategoryId,diamondAmount:Number(diamondAmount),winnerCount:Number(winnerCount),startsAt:startsAt||null,endsAt:endsAt||null})}),d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Could not create giveaway.');
   setNotice('Giveaway created. '+(d.codes||[]).length+' unique codes generated: '+(d.codes||[]).map((c:{code:string})=>c.code).join(', '));
   await load();
  }catch(e){setNotice(e instanceof Error?e.message:'Could not create giveaway.');}
  finally{setSaving(false);}
 }

 async function assignAll(){
  const r=await apiFetch('/api/admin/referral-codes/assign-all',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:'{}'}),d=await r.json().catch(()=>({}));
  if(!r.ok||!d.success){setNotice(d.message||'Could not assign referral codes.');return;}setNotice(d.message);await load();
 }
 async function resetReferral(userId:number){
  if(!window.confirm('Reset this administrator referral code? The old code will be retired.'))return;
  const r=await apiFetch('/api/admin/referral-codes/'+userId+'/reset',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:'{}'}),d=await r.json().catch(()=>({}));
  if(!r.ok||!d.success){setNotice(d.message||'Could not reset referral code.');return;}setNotice(d.message+' New code: '+d.code);await load();
 }
 async function createDiscount(e:FormEvent){
  e.preventDefault();setCouponSaving(true);setNotice('');
  try{const r=await apiFetch('/api/admin/coupons',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:discountCode.toUpperCase(),discountType,discountValue:Number(discountValue),usageLimit:Number(discountUsage),perUserLimit:1,eligibleCategories:[]})}),d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Could not create discount code.');
   setNotice(d.message);setDiscountCode('');await load();
  }catch(e){setNotice(e instanceof Error?e.message:'Could not create discount code.');}
  finally{setCouponSaving(false);}
 }
 async function toggleCampaign(c:Campaign){
  const r=await apiFetch('/api/admin/giveaways/'+c.id,{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({active:!c.active})}),d=await r.json().catch(()=>({}));
  if(!r.ok||!d.success){setNotice(d.message||'Could not update campaign.');return;} await load();
 }
 async function fulfil(code:GiveawayCode){
  const r=await apiFetch('/api/admin/giveaway-codes/'+code.id+'/fulfil',{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json'},body:'{}'}),d=await r.json().catch(()=>({}));
  if(!r.ok||!d.success){setNotice(d.message||'Could not update fulfilment.');return;} await load();
 }
 if(checking)return <main className="min-h-screen p-8 text-sm text-slate-600">Checking administrator access…</main>;
 if(!authorized)return <main className="min-h-screen p-8 text-sm text-red-700">{notice||'Administrator sign-in required.'}</main>;
 return <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 md:px-8">
  <div className="mx-auto max-w-6xl space-y-7">
   <header className="flex flex-wrap items-center justify-between gap-3">
    <div><Link href="/admin" className="text-sm text-blue-700 hover:underline">← Admin dashboard</Link><h1 className="mt-2 text-2xl font-semibold tracking-tight">Code Management</h1><p className="mt-1 text-sm text-slate-600">Create store discount campaigns and manage single-use giveaway codes.</p></div>
    <Link href="/admin" className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium">Back to admin</Link>
   </header>
   {notice&&<div className="rounded-md border border-slate-200 bg-white p-3 text-sm">{notice}</div>}

   <section className="grid gap-6 lg:grid-cols-2">
    <div className="rounded-lg border border-slate-200 bg-white p-5">
     <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-semibold">Administrator referral codes</h2><p className="mt-1 text-xs text-slate-500">Each administrator receives a unique code. Resetting retires the old code without deleting its history.</p></div><button onClick={assignAll} className="rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white">Assign codes to all admins</button></div>
     <div className="mt-4 space-y-2">{admins.map(a=><div key={a.userId} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2"><div><p className="text-sm font-medium">{a.name}</p><p className="text-xs text-slate-500">{a.email}</p><p className="font-mono text-sm font-semibold tracking-wider">{a.code||'Not assigned'}</p></div><button onClick={()=>resetReferral(a.userId)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs">Reset code</button></div>)}</div>
    </div>
    <div className="rounded-lg border border-slate-200 bg-white p-5">
     <h2 className="text-lg font-semibold">Create store discount code</h2><p className="mt-1 text-xs text-slate-500">Uses the existing store coupon engine, redemption limits and checkout validation.</p>
     <form onSubmit={createDiscount} className="mt-4 space-y-3">
      <label className="block text-sm font-medium">Code<input value={discountCode} onChange={e=>setDiscountCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g,''))} minLength={3} maxLength={32} required placeholder="HIRO10" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono"/></label>
      <div className="grid grid-cols-2 gap-3"><label className="block text-sm font-medium">Discount type<select value={discountType} onChange={e=>setDiscountType(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2"><option value="percent">Percentage</option><option value="fixed">Fixed NGN</option></select></label><label className="block text-sm font-medium">Value<input type="number" min="1" step={discountType==='percent'?'1':'1'} value={discountValue} onChange={e=>setDiscountValue(e.target.value)} required className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"/></label></div>
      <label className="block text-sm font-medium">Total usage limit (0 = unlimited)<input type="number" min="0" value={discountUsage} onChange={e=>setDiscountUsage(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"/></label>
      <button disabled={couponSaving} className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{couponSaving?'Creating…':'Create discount code'}</button>
     </form>
     <div className="mt-5 border-t border-slate-100 pt-4"><h3 className="mb-2 text-sm font-semibold">Existing discount codes</h3>{coupons.slice(0,8).map(c=><div key={c.id} className="flex justify-between border-b border-slate-100 py-2 text-sm"><span className="font-mono font-semibold">{c.code}</span><span>{c.discountType==='percent'?c.discountValue+'%':'₦'+c.discountValue} · {c.redemptionCount} used · {c.active?'Active':'Paused'}</span></div>)}</div>
    </div>
   </section>

   <section className="grid gap-6 lg:grid-cols-[380px_1fr]">
    <form onSubmit={createCampaign} className="h-fit space-y-4 rounded-lg border border-slate-200 bg-white p-5">
     <div><h2 className="text-lg font-semibold">Create diamond giveaway</h2><p className="mt-1 text-xs text-slate-500">Each winner receives one random, uppercase, one-time code.</p></div>
     <label className="block text-sm font-medium">Campaign name<input value={title} onChange={e=>setTitle(e.target.value)} required minLength={3} maxLength={120} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"/></label>
     <label className="block text-sm font-medium">Game<select value={gameCategoryId} onChange={e=>setGameCategoryId(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2"><option value="mobile_legends_global">Mobile Legends: Bang Bang</option></select></label>
     <div className="grid grid-cols-2 gap-3">
      <label className="block text-sm font-medium">Diamonds<input type="number" min="1" max="1000000" value={diamondAmount} onChange={e=>setDiamondAmount(e.target.value)} required className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"/></label>
      <label className="block text-sm font-medium">Winners / codes<input type="number" min="1" max="100" value={winnerCount} onChange={e=>setWinnerCount(e.target.value)} required className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"/></label>
     </div>
     <label className="block text-sm font-medium">Starts (optional)<input type="datetime-local" value={startsAt} onChange={e=>setStartsAt(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"/></label>
     <label className="block text-sm font-medium">Expires (optional)<input type="datetime-local" value={endsAt} onChange={e=>setEndsAt(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"/></label>
     <button disabled={saving} className="w-full rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving?'Generating…':'Generate giveaway codes'}</button>
    </form>
    <div className="space-y-4">
     <section className="rounded-lg border border-slate-200 bg-white p-5">
      <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">Giveaway campaigns</h2><button onClick={load} disabled={loading} className="text-sm font-medium text-blue-700">{loading?'Loading…':'Refresh'}</button></div>
      {campaigns.length===0?<p className="text-sm text-slate-500">No giveaway campaigns yet.</p>:<div className="space-y-3">{campaigns.map(c=><article key={c.id} className="rounded-md border border-slate-200 p-4">
       <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{c.title}</h3><p className="mt-1 text-sm text-slate-600">{c.diamondAmount} diamonds · {c.issuedCount} codes · {c.pendingCount} awaiting fulfilment · {c.fulfilledCount} fulfilled</p><p className="mt-1 text-xs text-slate-500">{c.startsAt?new Date(c.startsAt).toLocaleString():'Starts immediately'}{c.endsAt?' · Expires '+new Date(c.endsAt).toLocaleString():''}</p></div><button onClick={()=>toggleCampaign(c)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium">{c.active?'Pause':'Activate'}</button></div>
      </article>)}</div>}
     </section>
     <section className="rounded-lg border border-slate-200 bg-white p-5">
      <h2 className="mb-3 text-lg font-semibold">Issued codes and claims</h2>
      {codes.length===0?<p className="text-sm text-slate-500">Generated codes will appear here.</p>:<div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead><tr className="border-b border-slate-200 text-xs uppercase text-slate-500"><th className="py-2 pr-3">Code</th><th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Game ID / Server</th><th className="py-2 pr-3">Status</th><th className="py-2">Action</th></tr></thead><tbody>{codes.map(c=><tr key={c.id} className="border-b border-slate-100"><td className="py-3 pr-3 font-mono font-semibold tracking-wider">{c.code}</td><td className="py-3 pr-3">{c.customerName||'—'}<div className="text-xs text-slate-500">{c.customerEmail||''}</div></td><td className="py-3 pr-3">{c.playerId?c.playerId+' / '+(c.serverId||'—'):'—'}</td><td className="py-3 pr-3">{c.status.replace('_',' ')}</td><td className="py-3">{c.status==='pending_fulfilment'?<button onClick={()=>fulfil(c)} className="rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white">Mark fulfilled</button>:'—'}</td></tr>)}</tbody></table></div>}
     </section>
    </div>
   </section>
  </div>
 </main>;
}

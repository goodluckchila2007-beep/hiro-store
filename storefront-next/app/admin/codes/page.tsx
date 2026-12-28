'use client';

import {useCallback,useEffect,useState} from 'react';
import Link from 'next/link';
import {apiFetch} from '@/lib/api-client';

type Campaign={id:number;title:string;gameCategoryId:string;diamondAmount:number;winnerCount:number;startsAt:string|null;endsAt:string|null;active:boolean;issuedCount:number;pendingCount:number;fulfilledCount:number};
type GiveawayCode={id:number;campaignId:number;code:string;status:string;playerId:string|null;serverId:string|null;redeemedAt:string|null;fulfilledAt:string|null;customerName:string|null;customerEmail:string|null};

export default function AdminCodesPage(){
 const [authorized,setAuthorized]=useState(false),[checking,setChecking]=useState(true),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[notice,setNotice]=useState('');
 const [campaigns,setCampaigns]=useState<Campaign[]>([]),[codes,setCodes]=useState<GiveawayCode[]>([]);
 const [title,setTitle]=useState('Weekly MLBB Diamond Giveaway'),[gameCategoryId,setGameCategoryId]=useState('mobile_legends_global'),[diamondAmount,setDiamondAmount]=useState('23'),[winnerCount,setWinnerCount]=useState('5'),[startsAt,setStartsAt]=useState(''),[endsAt,setEndsAt]=useState('');
 const load=useCallback(async()=>{
  setLoading(true);setNotice('');
  try{const r=await apiFetch('/api/admin/giveaways',{credentials:'include',headers:{Accept:'application/json'}}),d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Could not load code management.');
   setCampaigns(d.campaigns||[]);setCodes(d.codes||[]);
  }catch(e){setNotice(e instanceof Error?e.message:'Could not load code management.');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{apiFetch('/api/admin/session',{credentials:'include'}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok||!d.authenticated)throw new Error('Administrator sign-in required.');setAuthorized(true);}).catch(e=>setNotice(e instanceof Error?e.message:'Administrator sign-in required.')).finally(()=>setChecking(false));},[]);
 useEffect(()=>{if(authorized)load();},[authorized,load]);
 async function createCampaign(e:React.FormEvent){
  e.preventDefault();setSaving(true);setNotice('');
  try{const r=await apiFetch('/api/admin/giveaways',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({title,gameCategoryId,diamondAmount:Number(diamondAmount),winnerCount:Number(winnerCount),startsAt:startsAt||null,endsAt:endsAt||null})}),d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Could not create giveaway.');
   setNotice('Giveaway created. '+(d.codes||[]).length+' unique codes generated: '+(d.codes||[]).map((c:{code:string})=>c.code).join(', '));
   await load();
  }catch(e){setNotice(e instanceof Error?e.message:'Could not create giveaway.');}
  finally{setSaving(false);}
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

'use client';

import {useState,type FormEvent} from 'react';
import Link from 'next/link';
import {apiFetch} from '@/lib/api-client';

export default function GiveawayRedeemPage(){
 const [code,setCode]=useState(''),[playerId,setPlayerId]=useState(''),[serverId,setServerId]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[success,setSuccess]=useState(false);
 async function redeem(e:FormEvent){
  e.preventDefault();setBusy(true);setNotice('');setSuccess(false);
  try{const r=await apiFetch('/api/giveaways/redeem',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,playerId,serverId})}),d=await r.json().catch(()=>({}));
   if(!r.ok||!d.success)throw new Error(d.message||'Could not redeem this code.');
   setSuccess(true);setNotice(d.message||'Code claimed. Your prize is awaiting fulfilment.');
  }catch(e){setNotice(e instanceof Error?e.message:'Could not redeem this code.');}
  finally{setBusy(false);}
 }
 return <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-900"><div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
  <Link href="/" className="text-sm text-blue-700 hover:underline">← HIRO STORE</Link>
  <h1 className="mt-4 text-2xl font-semibold">Redeem a giveaway code</h1>
  <p className="mt-2 text-sm text-slate-600">Enter your unique code and the correct game account details. Each giveaway code can only be claimed once.</p>
  {notice&&<p role="status" className={'mt-4 rounded-md border p-3 text-sm '+(success?'border-emerald-200 bg-emerald-50 text-emerald-800':'border-slate-200 bg-slate-50 text-slate-700')}>{notice}</p>}
  <form onSubmit={redeem} className="mt-5 space-y-4">
   <label className="block text-sm font-medium">Giveaway code<input value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''))} required minLength={10} maxLength={10} placeholder="KNKFNKDNFO" autoCapitalize="characters" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-3 font-mono tracking-widest"/></label>
   <label className="block text-sm font-medium">MLBB User ID<input value={playerId} onChange={e=>setPlayerId(e.target.value.trim())} required maxLength={80} placeholder="Enter your User ID" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-3"/></label>
   <label className="block text-sm font-medium">Server ID<input value={serverId} onChange={e=>setServerId(e.target.value.trim())} required maxLength={40} placeholder="Enter your Server ID" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-3"/></label>
   <button disabled={busy} className="w-full rounded-md bg-blue-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60">{busy?'Checking code…':'Redeem code'}</button>
  </form>
  <p className="mt-4 text-xs leading-5 text-slate-500">A successful claim reserves the code and sends the prize to the store fulfilment queue. Check your User ID and Server ID carefully before submitting.</p>
 </div></main>;
}

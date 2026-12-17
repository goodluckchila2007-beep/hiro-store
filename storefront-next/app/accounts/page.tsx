'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {apiFetch} from '@/lib/api-client';
type Listing={id:number;publicRef:string;game:string;title:string;description:string;askingPriceNgn:number;createdAt:string};
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(n);
function enquiry(l:Listing){const message='Hello HIRO STORE, I am interested in game account '+l.publicRef+' ('+l.title+') listed at '+money(l.askingPriceNgn)+'. Please share the next steps.';return 'https://wa.me/2347057484714?text='+encodeURIComponent(message);}
export default function GameAccountsPage(){
 const [listings,setListings]=useState<Listing[]>([]),[loading,setLoading]=useState(true),[notice,setNotice]=useState('');
 useEffect(()=>{apiFetch('/api/game-account-listings',{credentials:'include'}).then(async r=>{const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw new Error(d.message||'Unable to load listings.');setListings(d.listings||[]);}).catch(e=>setNotice(e.message||'Unable to load listings.')).finally(()=>setLoading(false));},[]);
 return <main className="hiro-market-page"><header><Link href="/" className="hiro-market-brand">HIRO STORE</Link><nav><Link href="/sell-account">Sell an account</Link><Link href="/account">My account</Link></nav></header><section className="hiro-market-hero"><p className="hiro-market-kicker">PLAYER-TO-PLAYER MARKETPLACE</p><h1>Game accounts.</h1><p>Browse listings approved by the HIRO STORE team. Enquiries open WhatsApp with the exact listing reference and displayed price.</p></section><section className="hiro-market-cards">{loading?<p>Loading approved listings…</p>:listings.length?listings.map(l=><article key={l.id}><span>{l.game}</span><h2>{l.title}</h2><p>{l.description}</p><strong>{money(l.askingPriceNgn)}</strong><small>{l.publicRef}</small><a href={enquiry(l)} target="_blank" rel="noreferrer">Enquire on WhatsApp ↗</a></article>):<div className="hiro-market-empty">No approved game-account listings are available yet.</div>}</section>{notice&&<p className="hiro-market-notice">{notice}</p>}</main>;
}

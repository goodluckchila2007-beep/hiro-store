'use client';

import { useMemo, useState } from 'react';
import { apiFetch } from '@/lib/api-client';

type Product = {
  id:number; title:string; categoryId:number; offerId:string; nexusProductId?:string|null;
  supplierPriceUsd?:number|null; retailPriceNgn?:number|null; available:boolean;
  sourceAvailable?:boolean|null; supplierAvailabilityConfirmed:boolean;
  regionConfirmed:boolean; fulfilmentConfirmed:boolean; confirmationNote?:string|null;
  countryPolicy?:unknown;
};
type Edit = { price:string; enabled:boolean; supplier:boolean; region:boolean; fulfilment:boolean; note:string };

const ngn=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(n||0);

export default function CataloguePanel({products,usdNgnRate,notice,onRefresh,onNotice}:{products:Product[];usdNgnRate:string;notice:string;onRefresh:()=>void;onNotice:(message:string)=>void}) {
  const [query,setQuery]=useState('');
  const [category,setCategory]=useState('all');
  const [edits,setEdits]=useState<Record<number,Edit>>({});
  const [saving,setSaving]=useState<number|null>(null);
  const rate=Number(usdNgnRate);
  const categories=useMemo(()=>Array.from(new Set(products.map(p=>String(p.categoryId)))).sort((a,b)=>Number(a)-Number(b)),[products]);
  const filtered=useMemo(()=>products.filter(p=>(category==='all'||String(p.categoryId)===category)&&(!query.trim()||[p.title,p.offerId,p.nexusProductId].some(v=>String(v||'').toLowerCase().includes(query.toLowerCase())))),[products,category,query]);
  const editFor=(p:Product):Edit=>edits[p.id]||{price:String(p.retailPriceNgn??''),enabled:p.available,supplier:p.supplierAvailabilityConfirmed,region:p.regionConfirmed,fulfilment:p.fulfilmentConfirmed,note:p.confirmationNote||''};
  function patch(id:number,values:Partial<Edit>){setEdits(old=>({...old,[id]:{...old[id],...values}}));}
  async function save(p:Product){
    const e=editFor(p),price=Number(e.price),cost=Number(p.supplierPriceUsd||0)*rate;
    if(!Number.isSafeInteger(price)||price<0){onNotice('Enter a whole-number NGN selling price.');return;}
    if(e.enabled&&(!rate||rate<=0)){onNotice('Set the Nexus USD/NGN exchange rate before activating products.');return;}
    if(e.enabled&&price<=cost){onNotice('Publishing blocked: selling price must be higher than the converted supplier cost.');return;}
    setSaving(p.id);
    try{
      const response=await apiFetch('/api/admin/catalogue/'+p.id,{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({retailPriceNgn:price,enabled:e.enabled,supplierAvailabilityConfirmed:e.supplier,regionConfirmed:e.region,fulfilmentConfirmed:e.fulfilment,confirmationNote:e.note})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.success)throw new Error(data.message||'Could not save product settings.');
      onNotice(data.message||'Product settings saved.');
      setEdits(old=>{const next={...old};delete next[p.id];return next;});
      onRefresh();
    }catch(error){onNotice(error instanceof Error?error.message:'Could not save product settings.');}
    finally{setSaving(null);}
  }
  return <div className="hiro-admin-content hiro-catalogue-workspace">
    {notice&&<div className="hiro-admin-notice" role="status">{notice}<button type="button" onClick={()=>onNotice('')}>Dismiss</button></div>}
    <div className="hiro-admin-heading hiro-catalogue-heading"><div><p className="hiro-admin-kicker">PRODUCT OPERATIONS</p><h1>Catalogue &amp; pricing</h1><p>Manage HIRO STORE product availability, supplier cost and NGN selling prices.</p></div><button type="button" className="hiro-catalogue-refresh" onClick={onRefresh}>↻ Refresh catalogue</button></div>
    <div className="hiro-catalogue-stats">
      <article><small>PRODUCTS IN CATALOGUE</small><b>{products.length.toLocaleString()}</b><span>Imported product records</span></article>
      <article><small>ACTIVE PRODUCTS</small><b>{products.filter(p=>p.available).length.toLocaleString()}</b><span>Currently published</span></article>
      <article><small>SUPPLIER</small><b>Nexus</b><span>Production connection only</span></article>
      <article><small>EXCHANGE RATE</small><b>{rate>0?ngn(rate):'Not set'}</b><span>NGN per USD</span></article>
    </div>
    <section className="hiro-catalogue-provider">
      <div><span className="hiro-catalogue-provider-mark">N</span><div><b>Nexus · Primary provider</b><small>Production catalogue and supplier availability</small></div></div>
      <span className="hiro-catalogue-status">ACTIVE PROVIDER</span>
      <div className="hiro-catalogue-backup"><b>Backup provider</b><span>Reserved for future configuration · not connected · no automatic switching</span></div>
    </section>
    <section className="hiro-catalogue-list">
      <div className="hiro-catalogue-list-head"><div><p className="hiro-admin-kicker">PRODUCT INVENTORY</p><h2>Products</h2><span>Price changes are saved against the existing Nexus product record.</span></div><div className="hiro-catalogue-filters"><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search product or Nexus code"/><select value={category} onChange={e=>setCategory(e.target.value)}><option value="all">All categories</option>{categories.map(c=><option key={c} value={c}>Category {c}</option>)}</select></div></div>
      {filtered.length===0?<div className="hiro-catalogue-empty">No products match this search.</div>:<div className="hiro-catalogue-products">{filtered.slice(0,100).map(p=>{
        const e=editFor(p),cost=Number(p.supplierPriceUsd||0)*rate,margin=Number(e.price)>0&&cost>0?((Number(e.price)-cost)/Number(e.price))*100:null;
        return <article className="hiro-catalogue-product" key={p.id}>
          <div className="hiro-catalogue-product-top"><div><small>HIRO SKU · {p.nexusProductId||p.offerId}</small><h3>{p.title}</h3><span>Category {p.categoryId} · Nexus code {p.offerId}</span></div><span className={e.enabled?'hiro-catalogue-pill is-live':'hiro-catalogue-pill'}>{e.enabled?'Published':'Disabled'}</span></div>
          <div className="hiro-catalogue-price-grid">
            <label>Supplier cost (USD)<b>{p.supplierPriceUsd==null?'—':'$'+Number(p.supplierPriceUsd).toFixed(2)}</b></label>
            <label>Estimated base cost (NGN)<b>{rate>0?ngn(cost):'Set FX rate'}</b></label>
            <label>Selling price (NGN)<input inputMode="numeric" value={e.price} onChange={ev=>patch(p.id,{price:ev.target.value})} placeholder="Enter NGN price"/></label>
            <label>Estimated gross margin<b className={margin!==null&&margin<0?'is-negative':''}>{margin===null?'—':margin.toFixed(1)+'%'}</b></label>
          </div>
          <div className="hiro-catalogue-controls">
            <label><input type="checkbox" checked={e.supplier} onChange={ev=>patch(p.id,{supplier:ev.target.checked})}/> Supplier availability confirmed</label>
            <label><input type="checkbox" checked={e.region} onChange={ev=>patch(p.id,{region:ev.target.checked})}/> Region policy reviewed</label>
            <label><input type="checkbox" checked={e.fulfilment} onChange={ev=>patch(p.id,{fulfilment:ev.target.checked})}/> Fulfilment method confirmed</label>
            <label className="hiro-catalogue-toggle"><input type="checkbox" checked={e.enabled} onChange={ev=>patch(p.id,{enabled:ev.target.checked})}/> Publish product</label>
          </div>
          <div className="hiro-catalogue-foot"><input value={e.note} onChange={ev=>patch(p.id,{note:ev.target.value})} placeholder="Evidence / approval note required before publishing"/><button type="button" disabled={saving===p.id} onClick={()=>save(p)}>{saving===p.id?'Saving…':'Save product'}</button></div>
          <div className="hiro-catalogue-meta"><span>Supplier status: {p.sourceAvailable===true?'Available':p.sourceAvailable===false?'Unavailable':'Unknown'}</span><span>Country policy: {p.countryPolicy?'Metadata present':'No policy metadata'}</span><span>Backup routing: inactive</span></div>
        </article>;
      })}</div>}
      {filtered.length>100&&<p className="hiro-catalogue-limit">Showing the first 100 matches. Refine your search to narrow the list.</p>}
    </section>
    <p className="hiro-catalogue-footnote">Publishing checks the current supplier-cost conversion and the existing Nexus availability, region, fulfilment and evidence approvals. Bulk imports, persistent SKU remapping and configurable minimum-margin rules are not enabled in this screen yet.</p>
  </div>;
}

'use client';

import {useCallback,useEffect,useMemo,useState} from 'react';
import {apiFetch} from '@/lib/api-client';

type Listing={
 id:number;publicRef:string;sellerUserId:number;sellerName:string;sellerEmail:string;sellerPhone:string;
 game:string;title:string;description:string;askingPriceNgn:number;skinCount:number;highestRank:string;accountRegion:string;
 photos:string[];ownershipEvidence:string;sellerDeclaration:boolean;identityVerified:boolean;ownershipVerified:boolean;transferPolicyConfirmed:boolean;
 identityEvidenceRef:string;ownershipEvidenceRef:string;transferPolicyEvidenceRef:string;
 rankVerified:boolean;skinsVerified:boolean;screenshotsVerified:boolean;rankEvidenceRef:string;skinEvidenceRef:string;screenshotEvidenceRef:string;
 hasVaultedCredentials:boolean;status:string;reviewReason?:string|null;createdAt:string;events?:Array<any>;
};
type Tx={id:number;publicRef:string;listingId:number;listingTitle:string;status:string;refundStatus:string;disputeReason?:string|null;buyer?:{name:string;email:string};seller?:{name:string;email:string}};
const stages=['Drafts','Pending Review','Listed','Reserved','Sold','Disputed','Archived'];
const money=(v:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:0}).format(Number(v||0));
const stageOf=(l:Listing,txs:Tx[])=>{
 const related=txs.filter(t=>Number(t.listingId)===Number(l.id));
 if(related.some(t=>t.status==='disputed'||t.refundStatus==='requested'))return 'Disputed';
 if(l.status==='pending')return 'Pending Review';
 if(l.status==='approved')return 'Listed';
 if(l.status==='reserved')return 'Reserved';
 if(l.status==='sold')return 'Sold';
 if(['rejected','suspended','removed'].includes(l.status))return 'Archived';
 if(l.status==='draft')return 'Drafts';
 return 'Archived';
};
const blankChecks={
 identityVerified:false,ownershipVerified:false,transferPolicyConfirmed:false,rankVerified:false,skinsVerified:false,screenshotsVerified:false,
 identityEvidenceRef:'',ownershipEvidenceRef:'',transferPolicyEvidenceRef:'',rankEvidenceRef:'',skinEvidenceRef:'',screenshotEvidenceRef:''
};
export default function GameAccountsPanel(){
 const [listings,setListings]=useState<Listing[]>([]),[transactions,setTransactions]=useState<Tx[]>([]);
 const [stage,setStage]=useState('Pending Review'),[query,setQuery]=useState(''),[selected,setSelected]=useState<Listing|null>(null);
 const [checks,setChecks]=useState<any>(blankChecks),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [vaultReason,setVaultReason]=useState(''),[credentials,setCredentials]=useState({loginIdentifier:'',password:'',recoveryEmail:'',recoveryPhone:'',recoveryMetadata:''});
 const [revealPurpose,setRevealPurpose]=useState('handover'),[transactionId,setTransactionId]=useState(''),[revealReason,setRevealReason]=useState(''),[revealed,setRevealed]=useState<any>(null);
 const refresh=useCallback(async()=>{
  setBusy(true);setNotice('');
  try{
   const [lr,tr]=await Promise.all([apiFetch('/api/admin/game-account-listings',{credentials:'include'}),apiFetch('/api/admin/game-account-transactions',{credentials:'include'})]);
   const [ld,td]=await Promise.all([lr.json().catch(()=>({})),tr.json().catch(()=>({}))]);
   if(!lr.ok||!ld.success)throw new Error(ld.message||'Unable to load marketplace inventory.');
   if(!tr.ok||!td.success)throw new Error(td.message||'Unable to load marketplace transactions.');
   setListings(ld.listings||[]);setTransactions(td.transactions||[]);
   if(selected){const fresh=(ld.listings||[]).find((x:Listing)=>x.id===selected.id);if(fresh)setSelected(fresh);}
  }catch(e){setNotice(e instanceof Error?e.message:'Unable to load marketplace inventory.');}
  finally{setBusy(false);}
 },[selected]);
 useEffect(()=>{refresh();},[]);
 const counts=useMemo(()=>Object.fromEntries(stages.map(s=>[s,listings.filter(l=>stageOf(l,transactions)===s).length])),[listings,transactions]);
 const filtered=useMemo(()=>listings.filter(l=>(stage==='All'||stageOf(l,transactions)===stage)&&(!query.trim()||[l.publicRef,l.title,l.game,l.sellerName,l.sellerEmail].some(v=>String(v||'').toLowerCase().includes(query.toLowerCase())))),[listings,transactions,stage,query]);
 const related=selected?transactions.filter(t=>Number(t.listingId)===Number(selected.id)):[];

 function selectListing(l:Listing){setSelected(l);setReason(l.reviewReason||'');setRevealed(null);setCredentials({loginIdentifier:'',password:'',recoveryEmail:'',recoveryPhone:'',recoveryMetadata:''});setVaultReason('');setRevealReason('');const linked=transactions.find(t=>Number(t.listingId)===Number(l.id));setTransactionId(linked?.id?String(linked.id):'');setChecks({
  identityVerified:l.identityVerified,ownershipVerified:l.ownershipVerified,transferPolicyConfirmed:l.transferPolicyConfirmed,rankVerified:l.rankVerified,skinsVerified:l.skinsVerified,screenshotsVerified:l.screenshotsVerified,
  identityEvidenceRef:l.identityEvidenceRef||'',ownershipEvidenceRef:l.ownershipEvidenceRef||'',transferPolicyEvidenceRef:l.transferPolicyEvidenceRef||'',rankEvidenceRef:l.rankEvidenceRef||'',skinEvidenceRef:l.skinEvidenceRef||'',screenshotEvidenceRef:l.screenshotEvidenceRef||''
 });}
 async function review(status:string){
  if(!selected)return;
  if(['rejected','suspended','removed'].includes(status)&&reason.trim().length<5){setNotice('Enter a reason before rejecting or archiving this listing.');return;}
  setBusy(true);setNotice('');
  try{const r=await apiFetch('/api/admin/game-account-listings/'+selected.id,{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({status,reason,checks})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw new Error(d.message||'Listing review was not saved.');setNotice(d.message||'Listing review saved.');await refresh();}
  catch(e){setNotice(e instanceof Error?e.message:'Listing review was not saved.');}
  finally{setBusy(false);}
 }
 async function saveVault(){
  if(!selected)return;
  setBusy(true);setNotice('');
  try{const r=await apiFetch('/api/admin/game-account-listings/'+selected.id+'/vault',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({credentials,reason:vaultReason})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw new Error(d.message||'Vault save failed.');setNotice(d.message);setCredentials({loginIdentifier:'',password:'',recoveryEmail:'',recoveryPhone:'',recoveryMetadata:''});setVaultReason('');await refresh();}
  catch(e){setNotice(e instanceof Error?e.message:'Vault save failed.');}
  finally{setBusy(false);}
 }
 async function revealVault(){
  if(!selected)return;
  setBusy(true);setNotice('');setRevealed(null);
  try{const r=await apiFetch('/api/admin/game-account-listings/'+selected.id+'/vault/reveal',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({purpose:revealPurpose,transactionId:Number(transactionId)||undefined,reason:revealReason})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw new Error(d.message||'Credential reveal denied.');setRevealed(d.credentials);setRevealReason('');}
  catch(e){setNotice(e instanceof Error?e.message:'Credential reveal denied.');}
  finally{setBusy(false);}
 }
 const checklist=[
  ['identityVerified','Identity / KYC','identityEvidenceRef','KYC case or verification reference'],
  ['ownershipVerified','Account ownership','ownershipEvidenceRef','Ownership proof reference'],
  ['transferPolicyConfirmed','Game transfer policy','transferPolicyEvidenceRef','Official HTTPS transfer-policy URL'],
  ['rankVerified','Rank checklist','rankEvidenceRef','Rank screenshot / review reference'],
  ['skinsVerified','Skin checklist','skinEvidenceRef','Skin inventory review reference'],
  ['screenshotsVerified','Screenshot evidence','screenshotEvidenceRef','Screenshot set review reference']
 ];
 return <div className="hiro-admin-content hiro-game-accounts">
  <div className="hiro-admin-heading"><div><p className="hiro-admin-kicker">MARKETPLACE INVENTORY</p><h1>Game accounts</h1><p>Listing lifecycle, seller proof, verification checklists and protected credentials.</p></div><button className="hiro-admin-outline" onClick={refresh} disabled={busy}>{busy?'Working…':'↻ Refresh inventory'}</button></div>
  {notice&&<div className="hiro-admin-notice" role="status">{notice}<button onClick={()=>setNotice('')}>Dismiss</button></div>}
  <div className="hiro-game-account-stats">{stages.map(s=><button key={s} className={stage===s?'active':''} onClick={()=>setStage(stage===s?'All':s)}><small>{s}</small><b>{counts[s]||0}</b></button>)}</div>
  <section className="hiro-game-account-list">
   <div className="hiro-game-account-list-head"><div><h2>Marketplace listings</h2><span>{filtered.length} shown · {listings.length} total</span></div><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search ref, game, seller or title"/></div>
   <div className="hiro-admin-table-wrap"><table><thead><tr><th>Listing</th><th>Seller</th><th>Inventory</th><th>Price</th><th>Lifecycle</th><th>Vault</th><th></th></tr></thead><tbody>
    {filtered.map(l=><tr key={l.id}><td><b>{l.publicRef}</b><small>{l.game} · {l.title}</small></td><td><b>{l.sellerName||'Seller'}</b><small>{l.sellerEmail||'—'}</small></td><td>{l.skinCount??'—'} skins · {l.highestRank||'Rank —'}<small>{l.photos?.length||0} screenshots · {l.accountRegion||'Region —'}</small></td><td>{money(l.askingPriceNgn)}</td><td><span className={'hiro-game-account-stage stage-'+stageOf(l,transactions).toLowerCase().replaceAll(' ','-')}>{stageOf(l,transactions)}</span></td><td><span className="hiro-game-vault-mask">{l.hasVaultedCredentials?'●●●● Vaulted':'Not stored'}</span></td><td><button className="hiro-game-open" onClick={()=>selectListing(l)}>Review ↗</button></td></tr>)}
    {!filtered.length&&<tr><td colSpan={7} className="hiro-admin-empty">{busy?'Loading inventory…':'No listings in this lifecycle stage.'}</td></tr>}
   </tbody></table></div>
   <p className="hiro-game-account-footnote">Drafts currently show zero until seller draft saving is introduced. Disputed status is derived from the linked transaction/refund state; inventory records are not rewritten to hide transaction history.</p>
  </section>
  {selected&&<section className="hiro-game-account-detail">
   <div className="hiro-game-account-detail-head"><div><p className="hiro-admin-kicker">LISTING REVIEW · {selected.publicRef}</p><h2>{selected.title}</h2><span>{selected.game} · {selected.sellerName} · {money(selected.askingPriceNgn)}</span></div><button className="hiro-admin-outline" onClick={()=>{setSelected(null);setRevealed(null);}}>Close</button></div>
   <div className="hiro-game-account-facts"><div><small>SELLER</small><b>{selected.sellerName||'—'}</b><span>{selected.sellerEmail||'—'} · {selected.sellerPhone||'—'}</span></div><div><small>ACCOUNT PROFILE</small><b>{selected.highestRank||'Rank not supplied'} · {selected.skinCount??'—'} skins</b><span>{selected.accountRegion||'Region not supplied'}</span></div><div><small>SELLER PAYOUT DETAILS</small><b>Masked in inventory</b><span>Private bank details are not returned in listing views.</span></div></div>
   <h3>Seller proof screenshots</h3><div className="hiro-game-account-photos">{(selected.photos||[]).map((url,i)=><a href={url} target="_blank" rel="noreferrer" key={url}><img src={url} alt={'Seller evidence screenshot '+(i+1)}/><small>Evidence {i+1}</small></a>)}</div>
   <div className="hiro-game-account-evidence"><h3>Seller ownership statement</h3><p>{selected.ownershipEvidence||'No ownership statement supplied.'}</p><small>Submitted {selected.createdAt?new Date(selected.createdAt).toLocaleString():'—'}</small></div>
   <h3>Mandatory approval checklist</h3><p className="hiro-game-account-help">Every check needs a completed review and an evidence reference. Approval is blocked unless all six checks are complete and 4–5 screenshots are present.</p>
   <div className="hiro-game-check-grid">{checklist.map(([key,label,ref,placeholder])=><article key={key}><label><input type="checkbox" checked={Boolean(checks[key])} onChange={e=>setChecks({...checks,[key]:e.target.checked})}/><b>{label}</b></label><input value={checks[ref]} onChange={e=>setChecks({...checks,[ref]:e.target.value})} placeholder={placeholder}/></article>)}</div>
   <label className="hiro-game-account-reason">Review note / rejection reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={1000} placeholder="Record what was checked or why this listing is being rejected / archived."/></label>
   <div className="hiro-game-account-actions"><button disabled={busy} onClick={()=>review('approved')}>Approve &amp; list</button><button className="secondary" disabled={busy} onClick={()=>review('rejected')}>Reject</button><button className="danger" disabled={busy} onClick={()=>review('removed')}>Archive listing</button></div>
   {related.length>0&&<><h3>Linked sale / dispute records</h3><div className="hiro-game-linked-tx">{related.map(t=><article key={t.id}><b>{t.publicRef} · {t.status}</b><span>Buyer: {t.buyer?.name||'—'} · Seller: {t.seller?.name||'—'}</span><small>{t.refundStatus==='requested'?'Refund requested · ':''}{t.disputeReason||''}</small></article>)}</div></>}
   <div className="hiro-game-vault">
    <div><p className="hiro-admin-kicker">SECURE CREDENTIAL VAULT</p><h3>Login &amp; recovery metadata</h3><p>Values are AES-256-GCM encrypted at rest. They are never returned by inventory list APIs.</p></div>
    <span className="hiro-game-vault-status">{selected.hasVaultedCredentials?'● Encrypted record stored':'No vault record'}</span>
    <div className="hiro-game-vault-form">
     <label>Login identifier<input autoComplete="off" value={credentials.loginIdentifier} onChange={e=>setCredentials({...credentials,loginIdentifier:e.target.value})}/></label>
     <label>Password / handover secret<input type="password" autoComplete="new-password" value={credentials.password} onChange={e=>setCredentials({...credentials,password:e.target.value})}/></label>
     <label>Recovery email<input autoComplete="off" value={credentials.recoveryEmail} onChange={e=>setCredentials({...credentials,recoveryEmail:e.target.value})}/></label>
     <label>Recovery phone<input autoComplete="off" value={credentials.recoveryPhone} onChange={e=>setCredentials({...credentials,recoveryPhone:e.target.value})}/></label>
     <label className="wide">Recovery metadata / codes<textarea autoComplete="off" value={credentials.recoveryMetadata} onChange={e=>setCredentials({...credentials,recoveryMetadata:e.target.value})}/></label>
     <label className="wide">Reason for vault update<textarea value={vaultReason} onChange={e=>setVaultReason(e.target.value)} placeholder="Explain why these credentials are being added or updated."/></label>
     <button disabled={busy} onClick={saveVault}>Encrypt &amp; save to vault</button>
    </div>
    <div className="hiro-game-vault-reveal">
     <h4>Authorised reveal</h4>
     <div className="hiro-game-vault-reveal-controls"><select value={revealPurpose} onChange={e=>setRevealPurpose(e.target.value)}><option value="handover">Verified buyer handover</option><option value="audit">Restricted audit</option></select>
      {revealPurpose==='handover'&&<select value={transactionId} onChange={e=>setTransactionId(e.target.value)}><option value="">Select verified transaction</option>{related.map(t=><option key={t.id} value={t.id}>{t.publicRef} · {t.status}</option>)}</select>}
      <input value={revealReason} onChange={e=>setRevealReason(e.target.value)} placeholder="Reason (minimum 10 characters)"/>
      <button disabled={busy||!selected.hasVaultedCredentials} onClick={revealVault}>Reveal once</button>
     </div>
     {revealed&&<div className="hiro-game-vault-revealed"><b>One-time reveal · do not copy to notes or screenshots</b><pre>{JSON.stringify(revealed,null,2)}</pre><button onClick={()=>setRevealed(null)}>Hide credentials now</button></div>}
    </div>
   </div>
   <h3>Listing audit history</h3><div className="hiro-game-listing-events">{(selected.events||[]).map((ev:any,i:number)=><article key={'l'+i}><b>{ev.action}</b><span>{ev.reason||'—'}</span><small>{ev.actorRole} · {new Date(ev.createdAt).toLocaleString()}</small></article>)}{(selected as any).vaultEvents?.map((ev:any,i:number)=><article key={'v'+i}><b>Credential vault · {ev.action}</b><span>{ev.purpose||'—'} · {ev.reason}</span><small>{new Date(ev.createdAt).toLocaleString()}</small></article>)}</div>
  </section>}
 </div>;
}

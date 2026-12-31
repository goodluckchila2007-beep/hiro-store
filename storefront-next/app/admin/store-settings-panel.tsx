'use client';

import {useCallback,useEffect,useState} from 'react';
import {apiFetch} from '@/lib/api-client';

type Settings={maintenanceMode:boolean;storeAnnouncement:string;storeAnnouncementEnabled:boolean;escrowHoldHours:number;refundWindowHours:number;refundPolicy:string;storeDefaultCurrency:string;storeLocale:string;usdNgnRate:number;accountSaleCompanyName:string;accountSaleCompanyBankName:string;accountSaleCompanyAccountName:string;accountSaleCompanyAccountNumber:string;accountSaleCompanyBankConfirmed:boolean;canManageAccountSaleCompanyAccount:boolean;};
type Integration={environment:string;environmentLocked:boolean;baseUrl:string;apiKeyConfigured?:boolean;secretKeyConfigured?:boolean;contractCodeConfigured?:boolean;webhookConfigured:boolean;webhookUrl:string;webhookAuthentication?:string;webhookSignatureConfirmed?:boolean;ipAllowlist:{configured:boolean;enforced:boolean;addresses?:string[];note:string};liveSwitchAvailable:boolean;};
const status=(yes:boolean)=>yes?'Configured':'Missing';

export default function StoreSettingsPanel(){
 const [settings,setSettings]=useState<Settings|null>(null),[integrations,setIntegrations]=useState<{nexus:Integration;monnify:Integration}|null>(null);
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const load=useCallback(async()=>{
  setLoading(true);setError('');
  try{
   const [a,b]=await Promise.all([
    apiFetch('/api/admin/settings',{credentials:'include',headers:{Accept:'application/json'}}),
    apiFetch('/api/admin/store-settings/integrations',{credentials:'include',headers:{Accept:'application/json'}})
   ]);
   const [ad,bd]=await Promise.all([a.json(),b.json()]);
   if(!a.ok||!ad.success||!b.ok||!bd.success)throw new Error(ad.message||bd.message||'Store settings could not be loaded.');
   setSettings({maintenanceMode:!!ad.maintenanceMode,storeAnnouncement:ad.storeAnnouncement||'',storeAnnouncementEnabled:ad.storeAnnouncementEnabled!==false,escrowHoldHours:Number(ad.escrowHoldHours||48),refundWindowHours:Number(ad.refundWindowHours||24),refundPolicy:ad.refundPolicy||'manual_review',storeDefaultCurrency:ad.storeDefaultCurrency||'NGN',storeLocale:ad.storeLocale||'en-NG',usdNgnRate:Number(ad.usdNgnRate||0),accountSaleCompanyName:ad.accountSaleCompanyName||'HIRO OFFICIAL STORE',accountSaleCompanyBankName:ad.accountSaleCompanyBankName||'',accountSaleCompanyAccountName:ad.accountSaleCompanyAccountName||'',accountSaleCompanyAccountNumber:ad.accountSaleCompanyAccountNumber||'',accountSaleCompanyBankConfirmed:!!ad.accountSaleCompanyBankConfirmed,canManageAccountSaleCompanyAccount:!!ad.canManageAccountSaleCompanyAccount});
   setIntegrations(bd.integrations);
  }catch(e){setError(e instanceof Error?e.message:'Could not load store settings.');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{load();},[load]);
 const update=(key:keyof Settings,value:any)=>setSettings(old=>old?{...old,[key]:value}:old);
 const save=async()=>{
  if(!settings)return;setSaving(true);setError('');setNotice('');
  try{
   const r=await apiFetch('/api/admin/settings',{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
    maintenanceMode:settings.maintenanceMode,storeAnnouncement:settings.storeAnnouncement,
    storeAnnouncementEnabled:settings.storeAnnouncementEnabled,escrowHoldHours:settings.escrowHoldHours,
    refundWindowHours:settings.refundWindowHours,storeDefaultCurrency:settings.storeDefaultCurrency,storeLocale:settings.storeLocale,...(settings.canManageAccountSaleCompanyAccount?{accountSaleCompanyName:settings.accountSaleCompanyName,accountSaleCompanyBankName:settings.accountSaleCompanyBankName,accountSaleCompanyAccountName:settings.accountSaleCompanyAccountName,accountSaleCompanyAccountNumber:settings.accountSaleCompanyAccountNumber,accountSaleCompanyBankConfirmed:settings.accountSaleCompanyBankConfirmed}:{})
   })});
   const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||'Could not save store settings.');
   setNotice('Store policy defaults saved.');await load();
  }catch(e){setError(e instanceof Error?e.message:'Could not save store settings.');}
  finally{setSaving(false);}
 };
 const IntegrationCard=({name,item}:{name:string;item:Integration})=><article className="hiro-settings-integration">
  <div className="hiro-settings-integration-head"><div><p className="hiro-admin-kicker">PAYMENT / SUPPLIER API</p><h3>{name}</h3></div><span className="hiro-settings-env" data-env={item.environment}>{item.environment.toUpperCase()} · LOCKED</span></div>
  <div className="hiro-settings-endpoint"><small>API endpoint</small><code>{item.baseUrl}</code></div>
  <div className="hiro-settings-checks">
   <span><i data-ok={!!item.apiKeyConfigured}/>{item.apiKeyConfigured===undefined?'': 'API key '+status(!!item.apiKeyConfigured)}</span>
   {item.secretKeyConfigured!==undefined&&<span><i data-ok={item.secretKeyConfigured}/>{'Secret key '+status(item.secretKeyConfigured)}</span>}
   {item.contractCodeConfigured!==undefined&&<span><i data-ok={item.contractCodeConfigured}/>{'Contract code '+status(item.contractCodeConfigured)}</span>}
   <span><i data-ok={item.webhookConfigured}/>{'Webhook path secret '+status(item.webhookConfigured)}</span>
   {item.webhookSignatureConfirmed!==undefined&&<span><i data-ok={item.webhookSignatureConfirmed}/>{'Webhook HMAC '+status(item.webhookSignatureConfirmed)}</span>}
  </div>
  <div className="hiro-settings-webhook"><small>Webhook endpoint (secret hidden)</small><code>{item.webhookUrl}</code></div>
  <div className="hiro-settings-allowlist"><b>IP allowlist</b><span data-ok={item.ipAllowlist.enforced}>{item.ipAllowlist.enforced?'Enforced':'Not enforced'}</span><p>{item.ipAllowlist.addresses?.join(', ')||item.ipAllowlist.note}</p></div>
  <div className="hiro-settings-live"><span>Environment</span><b>{item.environment==='production'?'Production':'Sandbox'}</b><span>Live / sandbox switching</span><b>Locked by integration code</b></div>
  <p className="hiro-settings-footnote">{name==='Nexus'?'Nexus is production-only. Sandbox and alternate hosts are rejected by the server.': 'Monnify is currently sandbox-only in the payment client. Live mode is not available until the production client, credentials and webhook verification are implemented and tested.'}</p>
 </article>;
 return <div className="hiro-admin-content hiro-store-settings">
  <div className="hiro-admin-heading"><div><p className="hiro-admin-kicker">CONFIGURATION &amp; POLICY</p><h1>Store settings</h1><p>Integration health, webhook configuration and safe store-wide policy defaults.</p></div><button className="hiro-settings-refresh" onClick={load} disabled={loading}>↻ Refresh</button></div>
  {error&&<div className="hiro-settings-message error" role="alert">{error}</div>}{notice&&<div className="hiro-settings-message success" role="status">{notice}</div>}
  {loading&&!settings?<p className="hiro-admin-muted">Loading store settings…</p>:null}
  {settings&&integrations&&<>
   <section className="hiro-settings-section"><div className="hiro-settings-section-head"><div><p className="hiro-admin-kicker">INTEGRATIONS</p><h2>API connections &amp; webhooks</h2></div><span>Secrets are never displayed in this dashboard.</span></div>
    <div className="hiro-settings-integrations"><IntegrationCard name="Nexus" item={integrations.nexus}/><IntegrationCard name="Monnify" item={integrations.monnify}/></div>
    <div className="hiro-settings-security-note"><b>API key management</b><p>Keys are read from server environment variables and are not editable or returned by the admin API. Add or rotate them in the hosting provider’s encrypted environment settings, then redeploy. Never paste live keys into support messages or commit them to Git.</p></div>
   </section>
   <section className="hiro-settings-section"><div className="hiro-settings-section-head"><div><p className="hiro-admin-kicker">POLICY DEFAULTS</p><h2>Checkout &amp; marketplace rules</h2></div><span>Changes apply after saving.</span></div>
    <div className="hiro-settings-grid">
     <div className="hiro-settings-field hiro-settings-toggle"><div><b>Checkout maintenance mode</b><small>Blocks new checkout while enabled; existing admin access remains available.</small></div><button type="button" role="switch" aria-checked={settings.maintenanceMode} data-on={settings.maintenanceMode} onClick={()=>update('maintenanceMode',!settings.maintenanceMode)}>{settings.maintenanceMode?'ON':'OFF'}</button></div>
     <label className="hiro-settings-field"><b>Escrow hold duration (hours)</b><small>Reference default only. It does not automatically release escrow or change payout eligibility yet.</small><input type="number" min="1" max="720" value={settings.escrowHoldHours} onChange={e=>update('escrowHoldHours',Number(e.target.value))}/><em>1–720 hours. This setting does not automatically release escrow.</em></label>
     <label className="hiro-settings-field"><b>Refund review window (hours)</b><small>Admin review target only; automated refund-window enforcement is not connected yet.</small><input type="number" min="1" max="720" value={settings.refundWindowHours} onChange={e=>update('refundWindowHours',Number(e.target.value))}/></label>
     <div className="hiro-settings-field"><b>Refund handling rule</b><small>Current safe default while an internal customer wallet ledger is not connected.</small><div className="hiro-settings-fixed">Manual review · verified payment and evidence required</div><em>Automatic wallet refunds are not enabled.</em></div>
     <label className="hiro-settings-field"><b>Default display currency</b><small>Saved display preference. Monnify checkout and settlement remain NGN; full storefront currency switching is not connected yet.</small><select value={settings.storeDefaultCurrency} onChange={e=>update('storeDefaultCurrency',e.target.value)}><option value="NGN">NGN · Nigerian naira</option><option value="USD">USD · US dollar (display only)</option></select></label>
     <label className="hiro-settings-field"><b>Default locale</b><small>Saved locale default; full storefront-wide locale switching is not connected yet.</small><select value={settings.storeLocale} onChange={e=>update('storeLocale',e.target.value)}><option value="en-NG">English · Nigeria</option><option value="en-US">English · United States</option></select></label>
    </div>
   </section>
   {settings.canManageAccountSaleCompanyAccount&&<section className="hiro-settings-section"><div className="hiro-settings-section-head"><div><p className="hiro-admin-kicker">ACCOUNT-SALE ESCROW</p><h2>HIRO OFFICIAL STORE payment account</h2></div><span>Buyers see these details only after reserving a listing.</span></div>
    <div className="hiro-settings-security-note"><b>Manual company-account collection</b><p>Buyer payments go to the HIRO STORE company account below. A buyer receipt does not unlock the escrow room: Master Admin must independently confirm the funds have arrived in the company bank account. Seller phone and payout details remain Master Admin-only.</p></div>
    <div className="hiro-settings-grid">
     <label className="hiro-settings-field"><b>Company display name</b><input maxLength={100} value={settings.accountSaleCompanyName} onChange={e=>update('accountSaleCompanyName',e.target.value)}/></label>
     <label className="hiro-settings-field"><b>Bank name</b><input maxLength={100} value={settings.accountSaleCompanyBankName} onChange={e=>update('accountSaleCompanyBankName',e.target.value)} placeholder="Your company bank"/></label>
     <label className="hiro-settings-field"><b>Account name</b><input maxLength={120} value={settings.accountSaleCompanyAccountName} onChange={e=>update('accountSaleCompanyAccountName',e.target.value)} placeholder="HIRO OFFICIAL STORE"/></label>
     <label className="hiro-settings-field"><b>Account number</b><input inputMode="numeric" maxLength={30} value={settings.accountSaleCompanyAccountNumber} onChange={e=>update('accountSaleCompanyAccountNumber',e.target.value.replace(/\D/g,''))} placeholder="10-digit account number"/></label>
     <div className="hiro-settings-field hiro-settings-toggle"><div><b>Enable account-sale payments</b><small>Only enable after verifying the account belongs to HIRO OFFICIAL STORE. Disabling prevents new reservations from starting.</small></div><button type="button" role="switch" aria-checked={settings.accountSaleCompanyBankConfirmed} data-on={settings.accountSaleCompanyBankConfirmed} onClick={()=>update('accountSaleCompanyBankConfirmed',!settings.accountSaleCompanyBankConfirmed)}>{settings.accountSaleCompanyBankConfirmed?'ENABLED':'DISABLED'}</button></div>
    </div>
   </section>}
   <section className="hiro-settings-section"><div className="hiro-settings-section-head"><div><p className="hiro-admin-kicker">ANNOUNCEMENT BAR</p><h2>Storefront announcement</h2></div><span>Maximum 300 characters.</span></div>
    <div className="hiro-settings-announcement"><label><span>Announcement message</span><textarea maxLength={300} rows={3} value={settings.storeAnnouncement} onChange={e=>update('storeAnnouncement',e.target.value)} placeholder="e.g. Scheduled maintenance notice or store update…"/></label><div><span>{settings.storeAnnouncement.length}/300 characters</span><button type="button" role="switch" aria-checked={settings.storeAnnouncementEnabled} data-on={settings.storeAnnouncementEnabled} onClick={()=>update('storeAnnouncementEnabled',!settings.storeAnnouncementEnabled)}>{settings.storeAnnouncementEnabled?'Announcement ON':'Announcement OFF'}</button></div></div>
   </section>
   <div className="hiro-settings-save"><span>Environment changes remain locked until the corresponding server integration is production-ready.</span><button onClick={save} disabled={saving}>{saving?'Saving…':'Save store settings'}</button></div>
  </>}
 </div>;
}

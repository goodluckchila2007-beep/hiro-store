'use client';

import Image from 'next/image';
import Link from 'next/link';
import Script from 'next/script';
import { GlassFold } from '@/components/ui/glass-fold';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { launchCategories, type GameCategory } from '@/lib/catalogue';
import { API_BASE, apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/toast-provider';

type Product = {
  id: number; categoryId: string; offerId: string; title: string;
  retailPriceNgn: number; available: number; amountType?: { type?: string; min?: number; step?: number } | null; supplierPriceUsd?: number; supplierNote?: string; regionRestriction?: string;
  diamondCount?: number; bonusDiamonds?: number; originalRetailPriceNgn?: number; discountPercent?: number; hiroCoinsEarned?: number; nexusProductId?: string | null;
};
type CartLine = { key: string; category: GameCategory; product: Product; qty: number };

const API = API_BASE;
const money = (amount: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(amount);

export default function HomePage() {
  const { toast } = useToast();
  const [categories, setCategories] = useState<GameCategory[]>(launchCategories);
  const [activeCategory, setActiveCategory] = useState('mobile_legends_global');
  const [regionExpanded, setRegionExpanded] = useState(false);
  const [startingPrices, setStartingPrices] = useState<Record<string, number>>({});
  const [catalogueTransition, setCatalogueTransition] = useState(false);
  const [lastAddedOffer, setLastAddedOffer] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartFields, setCartFields] = useState<Record<string, Record<string, string>>>({});
  const [cartRegions, setCartRegions] = useState<Record<string, string>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<GameCategory | null>(null);
  const [selectedFields, setSelectedFields] = useState<Record<string, string>>({});
  const [selectedQty, setSelectedQty] = useState(1);
  const [playerVerification, setPlayerVerification] = useState<{status:'idle'|'checking'|'verified'|'error';nickname:string;message:string}>({status:'idle',nickname:'',message:''});
  const [cartVerifiedNames, setCartVerifiedNames] = useState<Record<string,string>>({});
  const playerDetailsRef = useRef<HTMLDivElement | null>(null);
  const [cartFlight, setCartFlight] = useState(false);
  const [cartLoaded, setCartLoaded] = useState(false);
  const [notice, setNotice] = useState('');
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [globalNotice, setGlobalNotice] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const [coinBalance, setCoinBalance] = useState(0);
  const [coinsEnabled, setCoinsEnabled] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [coinsToRedeem, setCoinsToRedeem] = useState(0);
  const [wishlistItems, setWishlistItems] = useState<{ id: number; categoryId: string; offerId: string }[]>([]);
  const [savedGameAccounts, setSavedGameAccounts] = useState<{ id: number; categoryId: string; label: string; fields: Record<string, string> }[]>([]);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('hiro-store-cart-v2');
      const savedFields = sessionStorage.getItem('hiro-store-cart-fields-v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setCart(parsed.filter(line => line?.key && line?.product?.offerId && line?.category?.id));
      }
      if (savedFields) {
        const parsedFields = JSON.parse(savedFields);
        if (parsedFields && typeof parsedFields === 'object' && !Array.isArray(parsedFields)) setCartFields(parsedFields);
      }
      const params = new URLSearchParams(window.location.search);
      if (params.get('checkout') === '1') setCartOpen(true);
      if (params.has('checkout')) {
        params.delete('checkout');
        const query = params.toString();
        window.history.replaceState({}, '', window.location.pathname + (query ? `?${query}` : ''));
      }
    } catch { /* Ignore an invalid local cart and start with an empty cart. */ }
    setCartLoaded(true);
  }, []);

  useEffect(() => {
    if (cartLoaded) {
      sessionStorage.setItem('hiro-store-cart-v2', JSON.stringify(cart));
      sessionStorage.setItem('hiro-store-cart-fields-v2', JSON.stringify(cartFields));
      sessionStorage.setItem('hiro-store-cart-regions-v1', JSON.stringify(cartRegions));
    }
  }, [cart, cartFields, cartRegions, cartLoaded]);

  useEffect(() => {
    fetch(`${API}/me`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then(data => { setAuthenticated(Boolean(data?.authenticated)); if (data?.authenticated) { fetch(`${API}/api/wallet/summary`, { credentials: 'include' }).then(r => r.ok ? r.json() : null).then(summary => { const amount = Number(summary?.wallet?.availableNgn); if (Number.isFinite(amount)) setWalletBalance(amount); }).catch(() => undefined); fetch(`${API}/api/account/rewards`, { credentials: 'include' }).then(r => r.ok ? r.json() : null).then(wallet => { setCoinBalance(Number(wallet?.coins?.balance || 0)); setCoinsEnabled(Boolean(wallet?.coins?.enabled)); }).catch(() => undefined); apiFetch('/api/account/wishlist', { credentials: 'include' }).then(r => r.ok ? r.json() : null).then(saved => { if (Array.isArray(saved?.items)) setWishlistItems(saved.items); }).catch(() => undefined); fetch(`${API}/api/account/game-accounts`, { credentials: 'include' }).then(r => r.ok ? r.json() : null).then(saved => { if (Array.isArray(saved?.accounts)) setSavedGameAccounts(saved.accounts); }).catch(() => undefined); } })
      .catch(() => undefined);
  }, []);



  useEffect(() => {
    let cancelled = false;
    setLoadingProducts(true);
    fetch(`${API}/api/products?category=${encodeURIComponent(activeCategory)}`, { credentials: 'include' })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Could not load offers.');
        return data;
      })
      .then(data => { if (!cancelled) setProducts(Array.isArray(data.products) ? data.products : []); })
      .catch(() => { if (!cancelled) setProducts([]); })
      .finally(() => { if (!cancelled) setLoadingProducts(false); });
    return () => { cancelled = true; };
  }, [activeCategory]);

  const visibleCategories = useMemo(() => categories.filter(category =>
    `${category.game} ${category.name} ${category.region}`.toLowerCase().includes(query.toLowerCase())
  ), [categories, query]);

  useEffect(() => {
    let cancelled = false;
    Promise.all(categories.map(async category => {
      try {
        const response = await fetch(`${API}/api/products?category=${encodeURIComponent(category.id)}`, { credentials: 'include' });
        if (!response.ok) return [category.id, 0] as const;
        const data = await response.json().catch(() => ({}));
        const prices = (Array.isArray(data.products) ? data.products : []).filter((product: Product) => product.available && Number(product.retailPriceNgn) > 0).map((product: Product) => Number(product.retailPriceNgn));
        return [category.id, prices.length ? Math.min(...prices) : 0] as const;
      } catch { return [category.id, 0] as const; }
    })).then(entries => { if (!cancelled) setStartingPrices(Object.fromEntries(entries.filter((entry): entry is readonly [string, number] => entry[1] > 0))); });
    return () => { cancelled = true; };
  }, [categories]);
  const active = categories.find(category => category.id === activeCategory) || launchCategories[0];

  const selectedKey = selectedCategory && selectedProduct ? `${selectedCategory.id}:${selectedProduct.offerId}` : '';
  useEffect(() => { if (selectedProduct) playerDetailsRef.current?.scrollIntoView({behavior:'smooth',block:'center'}); }, [selectedProduct]);

  useEffect(() => {
    if (!selectedCategory || !cartLoaded) return;
    const storageKey = `hiro-player-details-v1:${selectedCategory.id}`;
    if (Object.values(selectedFields).some(value => value.trim())) sessionStorage.setItem(storageKey, JSON.stringify(selectedFields));
    else sessionStorage.removeItem(storageKey);
  }, [selectedFields, selectedCategory, cartLoaded]);

  function selectPack(product: Product) {
    const same = selectedProduct?.offerId === product.offerId && selectedCategory?.id === active.id;
    setSelectedCategory(active);
    setSelectedProduct(same ? null : product);
    setSelectedQty(1);
    setPlayerVerification({status:'idle',nickname:'',message:''});
    setNotice('');
  }

  function updateSelectedField(fieldKey: string, value: string) {
    setSelectedFields(current => ({ ...current, [fieldKey]: value }));
    setPlayerVerification({status:'idle',nickname:'',message:'Details changed. Verify this player again.'});
  }

  async function verifySelectedPlayer() {
    if (!selectedProduct || !selectedCategory) return;
    const playerId = String(selectedFields.player_id || '').trim();
    const zoneId = String(selectedFields.server_id || selectedFields.server || '').trim();
    if (!/^[0-9]{4,20}$/.test(playerId) || !/^[0-9]{1,8}$/.test(zoneId)) {
      const id = !/^[0-9]{4,20}$/.test(playerId) ? 'selected-player-id' : 'selected-zone-id';
      const field = document.getElementById(id) as HTMLInputElement | null;
      field?.focus(); field?.scrollIntoView({behavior:'smooth',block:'center'});
      setPlayerVerification({status:'error',nickname:'',message:!playerId ? 'Enter a valid numeric Player ID.' : 'Enter a valid numeric Zone ID.'});
      return;
    }
    if (!selectedProduct.nexusProductId) { setPlayerVerification({status:'error',nickname:'',message:'Production player verification is not configured for this pack yet.'}); return; }
    setPlayerVerification({status:'checking',nickname:'',message:'Checking with Nexus production…'});
    try {
      const response = await apiFetch('/api/player/verify',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({categoryId:selectedCategory.id,offerId:selectedProduct.offerId,playerFields:{player_id:playerId,server_id:zoneId}})});
      const data = await response.json().catch(()=>({}));
      if (!response.ok || !data.verified || typeof data.nickname !== 'string') throw new Error(data.message || 'Player could not be verified.');
      setPlayerVerification({status:'verified',nickname:data.nickname,message:'Player account confirmed.'});
    } catch (error) { setPlayerVerification({status:'error',nickname:'',message:error instanceof Error ? error.message : 'Player verification is temporarily unavailable.'}); }
  }

  function addSelectedToCart() {
    if (!selectedProduct || !selectedCategory || !selectedKey) return;
    const playerId = String(selectedFields.player_id || '').trim();
    const zoneId = String(selectedFields.server_id || selectedFields.server || '').trim();
    if (!playerId || !zoneId) { const field = document.getElementById(!playerId ? 'selected-player-id' : 'selected-zone-id') as HTMLInputElement | null; field?.focus(); field?.scrollIntoView({behavior:'smooth',block:'center'}); setPlayerVerification({status:'error',nickname:'',message:!playerId ? 'Enter your Player ID first.' : 'Enter your Zone ID first.'}); return; }
    if (playerVerification.status !== 'verified') { setPlayerVerification(current => ({...current,status:'error',message:'Verify your player details before adding this pack.'})); return; }
    const qty = selectedProduct.amountType?.type === 'one' ? 1 : Math.max(1,Math.min(9,selectedQty));
    if (cart.reduce((sum,line)=>sum+line.qty,0) + qty > 9) { toast({title:'Cart quantity limit',description:'A maximum of 9 diamond packs can be queued in your cart.',kind:'info'}); return; }
    const key = selectedKey;
    const existing = cart.find(item => item.key === key);
    const line = { key, category: selectedCategory, product: selectedProduct, qty };
    setCart(current => {
      if (existing) return current.map(item => item.key === key ? { ...item, qty: item.qty + qty } : item);
      return [...current, line];
    });
    setCartFields(current => ({ ...current, [key]: { ...selectedFields } }));
    setCartRegions(current => ({ ...current, [key]: current[key] || '' }));
    setCartVerifiedNames(current => ({...current,[key]:playerVerification.nickname}));
    setLastAddedOffer(selectedProduct.offerId);
    setCartFlight(true);
    window.setTimeout(() => { setLastAddedOffer(current => current === selectedProduct.offerId ? '' : current); setCartFlight(false); }, 850);
    toast({ title: 'Added to cart', description: selectedProduct.title, kind: 'success' });
    setSelectedProduct(null);
    setSelectedCategory(null);
    setSelectedFields({});
    setSelectedQty(1);
    setPlayerVerification({status:'idle',nickname:'',message:''});
    setCouponCode('');
    setCoinsToRedeem(0);
    setNotice('');
  }

  async function toggleWishlist(product: Product) {
    if (!authenticated) { toast({ title: 'Sign in required', description: 'Sign in to save offers to your wishlist.', kind: 'info' }); window.location.href = '/account'; return; }
    const existing = wishlistItems.find(item => item.categoryId === active.id && item.offerId === product.offerId);
    if (existing) {
      const response = await apiFetch(`/api/account/wishlist/${existing.id}`, { method: 'DELETE', credentials: 'include' });
      if (response.ok) { setWishlistItems(items => items.filter(item => item.id !== existing.id)); toast({ title: 'Removed from wishlist', description: product.title, kind: 'success' }); }
      else toast({ title: 'Could not update wishlist', description: 'Please try again.', kind: 'error' });
      return;
    }
    const response = await apiFetch('/api/account/wishlist', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ categoryId: active.id, offerId: product.offerId }) });
    if (response.ok) {
      const saved = await apiFetch('/api/account/wishlist', { credentials: 'include' }).then(r => r.json()).catch(() => null);
      if (Array.isArray(saved?.items)) setWishlistItems(saved.items);
      toast({ title: 'Saved to wishlist', description: product.title, kind: 'success' });
    } else toast({ title: 'Could not save wishlist item', description: 'Please try again.', kind: 'error' });
  }

  function applySavedGameAccount(lineKey: string, accountId: string) {
    const account = savedGameAccounts.find(item => String(item.id) === accountId);
    const line = cart.find(item => item.key === lineKey);
    setCartFields(values => ({ ...values, [lineKey]: account ? { ...account.fields } : {} }));
  }

  function updateCartField(lineKey: string, fieldKey: string, value: string) {
    setCartFields(values => ({ ...values, [lineKey]: { ...(values[lineKey] || {}), [fieldKey]: value } }));
    setCartVerifiedNames(values => { const next = {...values}; delete next[lineKey]; return next; });
  }

  function changeCartQuantity(key: string, qty: number) {
    setCart(lines => lines.map(line => {
      if (line.key !== key) return line;
      const rule = line.product.amountType;
      if (rule?.type === 'one') return { ...line, qty: 1 };
      const min = Math.max(1, Number(rule?.min || 1));
      const step = Math.max(1, Number(rule?.step || 1));
      const otherQty = lines.filter(item => item.key !== key).reduce((sum,item)=>sum+item.qty,0);
      const bounded = Math.max(min, Math.min(9-otherQty, Number.isFinite(qty) ? qty : min));
      const aligned = min + Math.round((bounded - min) / step) * step;
      return { ...line, qty: Math.max(min, Math.min(9-otherQty, aligned)) };
    }));
  }

  function removeCartLine(key: string) {
    const removed = cart.find(line => line.key === key);
    setCart(lines => lines.filter(line => line.key !== key));
    if (removed) toast({ title: 'Removed from cart', description: removed.product.title, kind: 'info' });
    setCartFields(fields => { const next = { ...fields }; delete next[key]; return next; });
    setCartRegions(regions => { const next = { ...regions }; delete next[key]; return next; });
  }

  async function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checkoutLoading || !cart.length) return;
    const missingPlayerLine = cart.find(line => !/^[0-9]{4,20}$/.test(String(cartFields[line.key]?.player_id || '').trim()) || !/^[0-9]{1,8}$/.test(String(cartFields[line.key]?.server_id || cartFields[line.key]?.server || '').trim()));
    if (missingPlayerLine) {
      const missingId = !/^[0-9]{4,20}$/.test(String(cartFields[missingPlayerLine.key]?.player_id || '').trim());
      setNotice('Enter a valid Player ID and Zone ID before checkout.');
      const target = document.getElementById('cart-' + missingPlayerLine.key + '-' + (missingId ? 'player_id' : 'server_id')) as HTMLInputElement | null;
      target?.focus(); target?.scrollIntoView({behavior:'smooth',block:'center'});
      return;
    }
    if (cart.some(line => !/^[A-Za-z]{2}$/.test(cartRegions[line.key] || ''))) {
      setNotice('Enter the actual two-letter country code for each game account before checkout (for example ID or PH).');
      return;
    }
    for (const line of cart) {
      try {
        const response = await apiFetch('/api/player/verify',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({categoryId:line.category.id,offerId:line.product.offerId,playerFields:cartFields[line.key] || {}})});
        const data = await response.json().catch(()=>({}));
        if (!response.ok || !data.verified || typeof data.nickname !== 'string') throw new Error(data.message || 'Player verification failed.');
        setCartVerifiedNames(current=>({...current,[line.key]:data.nickname}));
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Player verification failed. Check your game details.');
        const target = document.getElementById('cart-' + line.key + '-player_id') as HTMLInputElement | null;
        target?.focus(); target?.scrollIntoView({behavior:'smooth',block:'center'});
        return;
      }
    }
    if (!authenticated) {
      setNotice('Sign in to your Hiro account before continuing to secure checkout.');
      toast({ title: 'Sign in required', description: 'Your cart is saved. Sign in to continue to payment.', kind: 'info' });
      window.location.assign('/account');
      return;
    }
    setCheckoutLoading(true);
    setNotice('');
    try {
      const response = await apiFetch('/api/checkout/monnify/initialize', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          items: cart.map(line => {
            const saved = { ...(cartFields[line.key] || {}) };
            if (!saved.server && saved.server_id) saved.server = saved.server_id;
            delete saved.server_id;
            return { categoryId: line.category.id, offerId: line.product.offerId, qty: line.qty, playerFields: saved, accountRegion: cartRegions[line.key] };
          }),
          couponCode,
          coinsToRedeem
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success || typeof data.checkoutUrl !== 'string') {
        throw new Error(data.message || 'Secure checkout could not be initialized. Your cart has been kept.');
      }
      toast({ title: 'Opening Monnify checkout', description: 'Your order is awaiting verified payment.', kind: 'success' });
      window.location.assign(data.checkoutUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Secure checkout is temporarily unavailable.';
      setNotice(message);
      toast({ title: 'Checkout unavailable', description: message, kind: 'error' });
      setCheckoutLoading(false);
    }
  }

  return <>
    <Script src="https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js" strategy="afterInteractive" />
    <div className="site-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Hiro Store home"><span className="brand-mark">H</span><span>hiro<span className="brand-light">store</span><small>YOUR GAME. YOUR WORLD.</small></span></Link>
        <nav className="main-nav" aria-label="Main navigation"><a href="#games">TOP UP</a><Link href="/accounts">ACCOUNTS</Link><Link href="/sell-account">SELL ACCOUNT</Link><Link href="/account?tab=Hiro%20Coins">HIRO COIN</Link><Link href="/support">SUPPORT</Link></nav>
        <div className="top-actions">
          {authenticated && <div className="nav-popover-wrap"><button className="balance-pill" type="button" aria-expanded={walletMenuOpen} onClick={() => {setWalletMenuOpen(v=>!v);setAccountMenuOpen(false);}}><span className="balance-icon">₦</span><span><small>MONNIFY WALLET</small><b>{walletBalance === null ? '—' : money(walletBalance)}</b></span><span className="nav-chevron">⌄</span></button>{walletMenuOpen && <div className="nav-popover wallet-popover"><b>My balances</b><div className="popover-balance"><span>Monnify Wallet</span><strong>{walletBalance === null ? '—' : money(walletBalance)}</strong></div><div className="popover-balance"><span>Cashback</span><strong>Earned at checkout</strong></div><div className="popover-balance"><span>HIRO Coin</span><strong>{coinBalance.toLocaleString('en-NG')} HC</strong></div><Link href="/account?tab=Wallet%20%26%20Funding" onClick={()=>setWalletMenuOpen(false)}>Manage wallet &amp; transactions ↗</Link></div>}</div>}
          <div className="nav-popover-wrap"><button className="account-link" type="button" aria-expanded={accountMenuOpen} onClick={() => {setAccountMenuOpen(v=>!v);setWalletMenuOpen(false);}}><span className="account-icon">◉</span><span>{authenticated ? 'Profile' : 'Sign in'}</span><span className="nav-chevron">⌄</span></button>{accountMenuOpen && <div className="nav-popover account-popover">{authenticated ? <><Link href="/account">Profile</Link><Link href="/account?tab=Account%20Locker">Account Locker</Link><Link href="/account?tab=My%20orders">Orders</Link><Link href="/account?tab=wallet">KYC / Wallet</Link><button type="button" onClick={async()=>{await apiFetch('/logout',{method:'POST',credentials:'include'}).catch(()=>undefined);window.location.assign('/account');}}>Sign out</button></> : <><Link href="/account">Sign in / Create account</Link><Link href="/account">My orders</Link></>}</div>}</div>
          <button className="cart-link cart-drawer-trigger" type="button" onClick={() => {setSelectedProduct(null);setSelectedCategory(null);setCartOpen(true);setWalletMenuOpen(false);setAccountMenuOpen(false);}} aria-label={`Open cart and orders drawer, ${cart.reduce((sum,line)=>sum+line.qty,0)} queued items`}><span className="cart-link-icon" aria-hidden="true">▤</span><span>Cart / Orders</span><b>{cart.reduce((sum,line)=>sum+line.qty,0)}</b></button>
        </div>
      </header>

      <main>
        {globalNotice && <div className="site-notice" role="status">{globalNotice}<button onClick={() => setGlobalNotice('')}>Dismiss</button></div>}
        <section className="hero">
          <div className="hero-noise" />
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-dot" /> THE PLAYER-FIRST DIGITAL GAME STORE</div>
            <h1>Top up.<br /><em>Play on.</em><br />Stay in game.</h1>
            <p>Explore the Mobile Legends catalogue, compare the regional product groups and check that your account region matches before purchasing opens.</p>
            <div className="hero-ctas"><a className="primary-btn" href="#games">Explore games <span>↗</span></a><Link className="quiet-btn" href="/account">Your Hiro account <span>→</span></Link></div>
            <div className="hero-proof"><span><b>✦</b> Payments being prepared</span><span><b>◷</b> Order tracking</span><span><b>◎</b> Digital delivery</span></div>
          </div>
          <div className="hero-art" aria-label="Abstract animated glass artwork">
            <GlassFold className="hero-glass-fold" color1="#142448" color2="#6e66b9" color3="#91e1e5" speed={0.42} scale={1.15} noise={0.055} />
            <div className="orbit orbit-one" /><div className="orbit orbit-two" />
            <div className="glass-panel glass-back"><span>LEVEL UP</span><b>+ XP</b></div>
            <div className="glass-panel glass-main"><div className="glass-shine" /><span className="glass-label">HIRO / 002</span><strong>PLAY<br /><i>WITHOUT</i><br />LIMITS.</strong><div className="glass-bottom"><span>GAME ON</span><span>↗</span></div></div>
            <div className="glass-panel glass-front"><span>POWER UP</span><b>✦</b></div>
            <div className="hero-orb" />
          </div>
          <div className="hero-index"><span>01</span><i /> <span>THE STORE REIMAGINED</span></div>
        </section>

        <section className="ticker" aria-label="Hiro Store benefits"><div>REGION-CLEAR CATALOGUE <b>✦</b> PLAYER ACCOUNT TOOLS <b>✦</b> GAME ACCOUNT MARKETPLACE <b>✦</b> ORDER HISTORY <b>✦</b> REGION-CLEAR CATALOGUE <b>✦</b> PLAYER ACCOUNT TOOLS <b>✦</b> GAME ACCOUNT MARKETPLACE <b>✦</b></div></section>

        <section className="section games-section" id="games">
          <div className="section-heading"><div><div className="section-kicker">MOBILE LEGENDS REGIONS / 01</div><h2>Find your <em>region.</em></h2><p>Choose the Mobile Legends catalogue that matches your game account region.</p></div><div className="game-search"><span>⌕</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search Mobile Legends regions" aria-label="Search games or regions" /></div></div>
          <div className="category-grid">
            {visibleCategories.map((category, index) => <button key={category.id} className={`category-card ${activeCategory === category.id ? 'is-active' : ''} ${category.catalogueStatus === 'locked' ? 'is-locked' : ''}`} onClick={() => { setCatalogueTransition(true); setActiveCategory(category.id); setRegionExpanded(true); setSelectedProduct(null); setSelectedCategory(null); window.setTimeout(() => { document.getElementById('offers')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); window.setTimeout(() => setCatalogueTransition(false), 520); }, 40); }} aria-label={`View ${category.name} catalogue`}>
              <span className="region-card-main"><span className="region-flag" aria-hidden="true">{category.id.includes('global') ? '🌐' : category.id.includes('philippines') ? '🇵🇭' : category.id.includes('indonesia') ? '🇮🇩' : category.id.includes('singapore_malaysia') ? '🇸🇬 🇲🇾' : category.id.includes('brazil') ? '🇧🇷' : category.id.includes('russia') ? '🇷🇺' : category.id.includes('turkey') ? '🇹🇷' : category.id.includes('united_states') ? '🇺🇸' : category.id.includes('vietnam') ? '🇻🇳' : '🎮'}</span><span className="region-card-code">{category.region}</span><span className="region-card-zone">{category.id.includes('global') ? 'Global zone' : category.region === 'SG / MY' ? 'SG / MY zone' : 'Regional zone'}</span></span>
              <span className={`region-status-dot ${category.catalogueStatus}`} aria-label={category.catalogueStatus === 'ready' ? 'Available' : category.catalogueStatus === 'locked' ? 'Unavailable' : 'Setup pending'} />
              <span className="region-card-price">{startingPrices[category.id] ? `From ${money(startingPrices[category.id])}` : category.catalogueStatus === 'locked' ? 'Unavailable' : 'View packs'}</span>
            </button>)}
          </div>
          {visibleCategories.length === 0 && <div className="empty-state">No games match that search. Try another title or region.</div>}
        </section>

        <section className={`section offers-section ${catalogueTransition ? 'catalogue-transitioning' : ''} ${regionExpanded ? 'is-expanded' : 'is-collapsed'}`} id="offers">
          {regionExpanded && <>
          <div className="section-heading compact"><div><div className="section-kicker">DIAMOND PACKS / SELECT REGION</div><h2>{active.name}<span className="region-chip heading-chip">{active.region}</span></h2><p className="restriction-note">Choose a pack from this region.</p></div><button type="button" className="region-close-btn" onClick={() => { setRegionExpanded(false); setSelectedProduct(null); setSelectedCategory(null); }}>Close region ×</button></div>
          <div className="region-pill-bar" role="tablist" aria-label="Choose Mobile Legends region">{categories.filter(category => category.id !== 'mobile_legends_code_products' && category.id !== 'mobile_legends_unassigned').map(category => <button type="button" role="tab" aria-selected={activeCategory === category.id} className={`region-pill ${activeCategory === category.id ? 'active' : ''}`} key={category.id} onClick={() => { setCatalogueTransition(true); setActiveCategory(category.id); setSelectedProduct(null); setSelectedCategory(null); window.setTimeout(() => setCatalogueTransition(false), 520); }}>{category.region}</button>)}</div>
          <div className="offers-grid">
            {loadingProducts && <div className="empty-state">Loading available offers…</div>}
            {!loadingProducts && products.filter(product => active.purchaseEnabled && product.available && Number(product.retailPriceNgn) > 0).map(product => <article className="offer-card" key={`${product.categoryId}-${product.offerId}`}>
              <div className="offer-card-top"><span className="offer-tag">{active.region} REGION</span><span className="offer-spark">✦</span></div><h3>{product.title}</h3><p className="offer-restriction">{product.diamondCount ? `${product.diamondCount.toLocaleString('en-NG')} Diamonds` : product.title}{product.bonusDiamonds ? ` + ${product.bonusDiamonds.toLocaleString('en-NG')} bonus` : ''}</p>{product.originalRetailPriceNgn && product.originalRetailPriceNgn > product.retailPriceNgn && <div className="offer-discount"><s>{money(product.originalRetailPriceNgn)}</s><b>{product.discountPercent ? `${product.discountPercent}% OFF` : 'DISCOUNT'}</b></div>}<div className="offer-price">{money(Number(product.retailPriceNgn))}</div><div className="offer-actions"><button className="wishlist-btn" aria-label="Save to wishlist" aria-pressed={wishlistItems.some(item => item.categoryId === active.id && item.offerId === product.offerId)} onClick={() => toggleWishlist(product)}>{wishlistItems.some(item => item.categoryId === active.id && item.offerId === product.offerId) ? '♥' : '♡'}</button><button type="button" className={`buy-btn ${selectedProduct?.offerId === product.offerId && selectedCategory?.id === active.id ? 'is-selected' : ''}`} aria-pressed={selectedProduct?.offerId === product.offerId && selectedCategory?.id === active.id} onClick={() => selectPack(product)}>{selectedProduct?.offerId === product.offerId && selectedCategory?.id === active.id ? 'Selected ✓' : 'Select pack'} <span>↗</span></button></div>
            </article>)}
            {!loadingProducts && products.filter(product => !(active.purchaseEnabled && product.available && Number(product.retailPriceNgn) > 0)).map(product => <article className="offer-card" key={`${product.categoryId}-${product.offerId}`}>
              <div className="offer-card-top"><span className="offer-tag">COMING SOON</span><span className="offer-spark">✦</span></div><h3>{product.title}</h3><p className="offer-restriction">{active.restriction}</p><div className="offer-price">Pricing and checks pending</div><div className="offer-actions"><button className="buy-btn" type="button" disabled>Not available yet</button></div>
            </article>)}
            {!loadingProducts && products.length === 0 && <div className="empty-state wide">No mapped products are loaded for this region yet. Load the Nexus catalogue in Admin, then return here to browse the offers.</div>}
          </div>
          {selectedProduct && selectedCategory?.id === active.id && <div className="selected-pack-summary inline-pack-selection"><div><small>SELECTED PACK · {active.region}</small><b>{selectedProduct.title}</b><span>{selectedProduct.diamondCount ? `${selectedProduct.diamondCount.toLocaleString('en-NG')} Diamonds` : 'Pack selected'}{selectedProduct.bonusDiamonds ? ` · ${selectedProduct.bonusDiamonds.toLocaleString('en-NG')} bonus` : ''}</span></div><strong>{money(Number(selectedProduct.retailPriceNgn))}</strong><div className="pack-reward-preview"><small>HIRO COIN EARN</small><b>{typeof selectedProduct.hiroCoinsEarned === 'number' ? `${selectedProduct.hiroCoinsEarned.toLocaleString('en-NG')} HC` : 'Calculated at checkout'}</b></div></div>}
          {selectedProduct && selectedCategory?.id === active.id && <div className="player-details-panel" ref={playerDetailsRef}>
            <div className="player-details-heading"><div><div className="section-kicker">PLAYER DETAILS</div><h3>Who are we topping up?</h3></div><details className="player-id-help"><summary>How to find ID ?</summary><div>Open Mobile Legends and tap your profile avatar. Find your numeric Player ID; the Zone ID appears beside it in brackets. Enter the two numbers separately.</div></details></div>
            <label className="form-field">Player ID *<input id="selected-player-id" inputMode="numeric" autoComplete="off" value={selectedFields.player_id || ''} onChange={event => updateSelectedField('player_id',event.target.value.replace(/\D/g,'').slice(0,20))} placeholder="Enter Player ID"/></label>
            <label className="form-field">Zone ID *<input id="selected-zone-id" inputMode="numeric" autoComplete="off" value={selectedFields.server_id || ''} onChange={event => updateSelectedField('server_id',event.target.value.replace(/\D/g,'').slice(0,8))} placeholder="Enter Zone ID"/></label>
            <div className={`nickname-check ${playerVerification.status}`} aria-live="polite">{playerVerification.status === 'checking' ? <><span className="verify-shimmer"/> Verifying player…</> : playerVerification.status === 'verified' ? <><span className="verify-dot"/> Verified · {playerVerification.nickname}</> : playerVerification.status === 'error' ? playerVerification.message : 'Idle · Enter your details to verify your in-game nickname'}</div>
            <button type="button" className="verify-player-btn" onClick={verifySelectedPlayer} disabled={playerVerification.status === 'checking' || !selectedProduct?.nexusProductId}>{playerVerification.status === 'checking' ? 'Verifying…' : 'Verify player'}</button>
            <div className="pack-quantity-row"><label className="form-field">Quantity<select value={selectedQty} disabled={selectedProduct?.amountType?.type === 'one'} onChange={event => setSelectedQty(Math.max(1,Math.min(9,Number(event.target.value))))}>{Array.from({length:selectedProduct?.amountType?.type === 'one' ? 1 : 9},(_,index)=>index+1).map(value=><option key={value} value={value}>{value}</option>)}</select></label><strong>{money(Number(selectedProduct.retailPriceNgn)*(selectedProduct?.amountType?.type === 'one' ? 1 : selectedQty))}</strong></div>
            <button type="button" className="primary-btn add-diamond-cart-btn" onClick={addSelectedToCart}>Add to cart <span>↗</span></button>
          </div>
          }
          {cart.length > 0 && <button type="button" className="review-cart-checkout" onClick={() => setCartOpen(true)}>Review cart &amp; checkout · {cart.reduce((sum,line)=>sum+line.qty,0)} items ↗</button>}
          </>}
        </section>

        <section className="region-feature" id="regions"><div className="region-feature-copy"><div className="section-kicker">SHOP WITH CLARITY / 03</div><h2>Right region.<br /><em>Right top-up.</em></h2><p>Some games have separate regional products. Hiro makes the region clear before you pay, so you can choose the version that matches your game account.</p><a href="#games" className="text-link">Browse all regional options <span>↗</span></a></div><div className="region-art"><Image src="/img/mlbb-banner.jpeg" alt="Mobile Legends game artwork" fill sizes="(max-width: 800px) 100vw, 50vw" /></div></section>

        <section className="section why-section" id="why-hiro"><div className="section-kicker">THE HIRO DIFFERENCE / 04</div><h2>Made for the<br /><em>way you play.</em></h2><div className="benefit-grid"><article><span>01 /</span><b>Clear game regions</b><p>Regional restrictions are visible before checkout. No hidden surprises.</p></article><article><span>02 /</span><b>Payments in preparation</b><p>Checkout will open after payment verification and supplier fulfilment are integrated and tested.</p></article><article><span>03 /</span><b>Order history</b><p>Review your previous orders and their recorded fulfilment status from your account.</p></article><article><span>04 /</span><b>Rewards wallet</b><p>View available rewards and coupon activity. Coin redemption remains disabled until configured.</p></article></div></section>
      </main>

      <section className="hiro-trustpilot-section" aria-label="Hiro Store customer reviews">
      <div className="section-kicker">PLAYER FEEDBACK / TRUSTPILOT</div>
      <h2>Real experiences.<br /><em>Honest reviews.</em></h2>
      <p>See what customers say about shopping with Hiro Store.</p>
      <div className="trustpilot-widget" data-locale="en-US" data-template-id="56278e9abfbbba0bdcd568bc" data-businessunit-id="6a90102a375fbf31a1fd8243" data-style-height="52px" data-style-width="100%" data-token="4f1634c9-aa20-4d2d-b292-791c7e42b217">
        <a href="https://www.trustpilot.com/review/hirostore.site" target="_blank" rel="noopener noreferrer">Trustpilot</a>
      </div>
    </section>
    <footer className="footer"><Link className="brand footer-brand" href="/"><span className="brand-mark">H</span><span>hiro<span className="brand-light">store</span><small>YOUR GAME. YOUR WORLD.</small></span></Link><span>© {new Date().getFullYear()} Hiro Store. Built for players.</span><div><Link href="/account">Account</Link><a href="/privacy-policy.html">Privacy</a><a href="/terms.html">Terms</a></div></footer>
    </div>

    {cartOpen && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) { setCartOpen(false); setSelectedProduct(null); setSelectedCategory(null); } }}><section className="checkout-modal cart-modal" role="dialog" aria-modal="true" aria-labelledby="checkout-title"><button className="modal-close" onClick={() => { setCartOpen(false); setSelectedProduct(null); setSelectedCategory(null); }} aria-label="Close">×</button>
      {selectedProduct && selectedCategory ? <>
        <div className="section-kicker">SELECTED PACK / {selectedCategory.region}</div><h2 id="checkout-title">Confirm your game account.</h2>
        <div className="selected-pack-summary"><div><small>{selectedCategory.name}</small><b>{selectedProduct.title}</b></div><strong>{money(Number(selectedProduct.retailPriceNgn))}</strong></div>
        <p className="form-hint">Enter your User ID and Server ID once. Hiro remembers them for this region in this browser session, so you can choose another pack without typing them again.</p>
        {selectedCategory.fields.map(field => <label className="form-field" key={field.key}>{field.label}{field.required && <i>*</i>}{field.type === 'select' ? <select required={field.required} value={selectedFields[field.key] || ''} onChange={event => updateSelectedField(field.key, event.target.value)}><option value="">Choose {field.label}</option>{field.options?.map(option => <option key={option} value={option}>{option}</option>)}</select> : <input required={field.required} value={selectedFields[field.key] || ''} onChange={event => updateSelectedField(field.key, event.target.value)} placeholder={`Enter ${field.label}`} />}</label>)}
        {savedGameAccounts.some(account => account.categoryId === selectedCategory.id) && <label className="form-field saved-account-select">Use a saved game account<select defaultValue="" onChange={event => { const account = savedGameAccounts.find(item => String(item.id) === event.target.value); if (account) setSelectedFields(account.fields); }}><option value="">Use entered details</option>{savedGameAccounts.filter(account => account.categoryId === selectedCategory.id).map(account => <option key={account.id} value={account.id}>{account.label}</option>)}</select></label>}
        <button type="button" className="primary-btn checkout-submit" onClick={addSelectedToCart} disabled={selectedCategory.fields.some(field => field.required && !selectedFields[field.key]?.trim())}>Continue to cart</button>
      </> : <>
        <div className="section-kicker">YOUR CART / ORDER ACTIVITY</div><h2 id="checkout-title">Your cart &amp; orders.</h2><p className="drawer-orders-link"><Link href="/account?tab=orders">View order history and drafts ↗</Link></p>
        {cart.length === 0 ? <div className="empty-state">Your cart is empty. Choose a game offer to get started.</div> : <form onSubmit={checkout}>
          {cart.map(line => <div className="cart-line" key={line.key}><div className="cart-line-heading"><div><b>{line.product.title}</b><small>{line.category.name} · {line.category.restriction}</small><small className="cart-restriction">{line.product.regionRestriction || line.product.supplierNote || line.category.restriction}</small></div><button type="button" onClick={() => removeCartLine(line.key)}>Remove</button></div>
            {line.category.fields.map(field=><label className="form-field" key={field.key}>{field.label} *<input id={'cart-'+line.key+'-'+field.key} inputMode="numeric" value={cartFields[line.key]?.[field.key] || ''} onChange={event=>updateCartField(line.key,field.key,event.target.value.replace(/\D/g,'').slice(0,field.key==='player_id'?20:8))} placeholder={'Enter '+field.label}/></label>)}
            <div className={'nickname-check '+(cartVerifiedNames[line.key]?'verified':'idle')}>{cartVerifiedNames[line.key]?'Verified · '+cartVerifiedNames[line.key]:'Player will be re-verified before payment'}</div>
            <label className="form-field">Account country code<input required maxLength={2} pattern="[A-Za-z]{2}" value={cartRegions[line.key]||''} onChange={event=>setCartRegions(regions=>({...regions,[line.key]:event.target.value.toUpperCase().slice(0,2)}))} placeholder="e.g. NG or ID"/><small>Enter the actual country of the game account, not the region of the selected product.</small></label><div className="cart-line-bottom"><label className="form-field">Quantity<input type="number" min="1" step="1" max="9" disabled={line.product.amountType?.type === "one"} value={line.qty} onChange={event => changeCartQuantity(line.key, Number(event.target.value))} /></label><b>{money(Number(line.product.retailPriceNgn) * line.qty)}</b></div>
          </div>)}
          <label className="form-field">Coupon code (optional)<input value={couponCode} onChange={event => setCouponCode(event.target.value.toUpperCase())} placeholder="Enter coupon code" /></label>
          {coinsEnabled && coinBalance > 0 && <label className="form-field">Hiro Coins to redeem (available: {coinBalance.toLocaleString('en-NG')})<input type="number" min="0" max={coinBalance} value={coinsToRedeem || ''} onChange={event => setCoinsToRedeem(Math.max(0, Math.min(coinBalance, Number(event.target.value) || 0)))} placeholder="0" /></label>}
          <div className="checkout-reward-lines"><div><span>HIRO Coin to earn</span><b>Calculated at checkout</b></div><div><span>Cashback</span><b>Only if eligible and configured</b></div></div>
          <div className="checkout-total"><span>Estimated total</span><b>{money(cart.reduce((sum, line) => sum + Number(line.product.retailPriceNgn) * line.qty, 0))}</b></div>
          {notice && <p className="form-notice" role="status">{notice}</p>}<button className="primary-btn checkout-submit" type="submit" disabled={checkoutLoading || cart.length === 0}>{checkoutLoading ? "Connecting to Monnify…" : "Buy Now · Secure checkout"}</button><small className="checkout-disclaimer">Sandbox payment only. Hiro confirms payment with Monnify before marking an order paid. Supplier fulfilment is not started by this payment test.</small>
        </form>}
      </>}
    </section></div>}
    {cartFlight && <div className="cart-flight" aria-hidden="true">✦</div>}
  </>;
}

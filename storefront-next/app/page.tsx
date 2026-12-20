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
};
type CartLine = { key: string; category: GameCategory; product: Product; qty: number; playerVerificationToken?: string };
type IdentityCheck = { status: 'checking' | 'found' | 'not_found' | 'unavailable' | 'error'; message: string; nickname?: string | null; accountCountry?: string | null };
type PlayerCheck = { status: 'checking' | 'verified' | 'not_verified' | 'not_found' | 'check_failed' | 'unsupported' | 'region_mismatch' | 'region_unconfirmed' | 'unknown' | 'error'; message: string; playerName?: string | null; region?: string | null; verificationToken?: string | null };

const API = API_BASE;
const money = (amount: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(amount);

export default function HomePage() {
  const { toast } = useToast();
  const [categories, setCategories] = useState<GameCategory[]>(launchCategories);
  const [activeCategory, setActiveCategory] = useState('mobile_legends_global');
  const [catalogueTransition, setCatalogueTransition] = useState(false);
  const [lastAddedOffer, setLastAddedOffer] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartFields, setCartFields] = useState<Record<string, Record<string, string>>>({});
  const [playerChecks, setPlayerChecks] = useState<Record<string, PlayerCheck>>({});
  const [identityChecks, setIdentityChecks] = useState<Record<string, IdentityCheck>>({});
  const verificationVersion = useRef<Record<string, number>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<GameCategory | null>(null);
  const [selectedFields, setSelectedFields] = useState<Record<string, string>>({});
  const [cartFlight, setCartFlight] = useState(false);
  const [cartLoaded, setCartLoaded] = useState(false);
  const [notice, setNotice] = useState('');
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [globalNotice, setGlobalNotice] = useState('');
  const [maxQuantity, setMaxQuantity] = useState(20);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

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
    }
  }, [cart, cartFields, cartLoaded]);

  useEffect(() => {
    apiFetch('/api/storefront/status').then(r=>r.ok?r.json():null).then(data=>{if(!data?.success)return;setMaintenanceMode(Boolean(data.maintenanceMode));setMaxQuantity(Number.isInteger(data.maxQuantity)&&data.maxQuantity>0?data.maxQuantity:20);if(data.maintenanceMode)setGlobalNotice('HIRO STORE is temporarily in maintenance. Checkout and account purchases are paused.');else if(data.announcement)setGlobalNotice(String(data.announcement));}).catch(()=>undefined);
    fetch(`${API}/me`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then(data => { setAuthenticated(Boolean(data?.authenticated)); if (data?.authenticated) { fetch(`${API}/api/account/rewards`, { credentials: 'include' }).then(r => r.ok ? r.json() : null).then(wallet => { setCoinBalance(Number(wallet?.coins?.balance || 0)); setCoinsEnabled(Boolean(wallet?.coins?.enabled)); }).catch(() => undefined); apiFetch('/api/account/wishlist', { credentials: 'include' }).then(r => r.ok ? r.json() : null).then(saved => { if (Array.isArray(saved?.items)) setWishlistItems(saved.items); }).catch(() => undefined); fetch(`${API}/api/account/game-accounts`, { credentials: 'include' }).then(r => r.ok ? r.json() : null).then(saved => { if (Array.isArray(saved?.accounts)) setSavedGameAccounts(saved.accounts); }).catch(() => undefined); } })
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
  const active = categories.find(category => category.id === activeCategory) || launchCategories[0];

  const selectedKey = selectedCategory && selectedProduct ? `${selectedCategory.id}:${selectedProduct.offerId}` : '';

  useEffect(() => {
    if (!selectedCategory || !cartLoaded) return;
    const storageKey = `hiro-player-details-v1:${selectedCategory.id}`;
    if (Object.values(selectedFields).some(value => value.trim())) sessionStorage.setItem(storageKey, JSON.stringify(selectedFields));
    else sessionStorage.removeItem(storageKey);
  }, [selectedFields, selectedCategory, cartLoaded]);

  async function verifyYanjiestoreIdentity(key: string, deliveryData: Record<string, string>) {
    setIdentityChecks(current => ({ ...current, [key]: { status: 'checking', message: 'Looking up your account nickname and country…' } }));
    try {
      const response = await apiFetch('/api/yanjiestore/player-check', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: deliveryData.player_id || '', serverId: deliveryData.server_id || deliveryData.server || '' })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Account identity lookup is temporarily unavailable.');
      const result: IdentityCheck = {
        status: data.checkStatus === 'found' ? 'found' : data.checkStatus === 'not_found' ? 'not_found' : 'unavailable',
        message: String(data.message || 'Account lookup complete.'),
        nickname: typeof data.nickname === 'string' ? data.nickname : null,
        accountCountry: typeof data.accountCountry === 'string' ? data.accountCountry : null
      };
      setIdentityChecks(current => ({ ...current, [key]: result }));
      if (result.status === 'found') toast({ title: 'Account details found', description: result.nickname + ' · ' + result.accountCountry, kind: 'success' });
      else toast({ title: result.status === 'not_found' ? 'Account not found' : 'Identity lookup unavailable', description: result.message, kind: 'info' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Account identity lookup is temporarily unavailable.';
      setIdentityChecks(current => ({ ...current, [key]: { status: 'error', message } }));
      toast({ title: 'Identity lookup unavailable', description: message, kind: 'info' });
    }
  }

  async function verifyPlayer(line: CartLine, deliveryData: Record<string, string> = cartFields[line.key] || {}) {
    const version = verificationVersion.current[line.category.id] || 0;
    // The storefront labels this input "Zone / Server ID"; Nexus names the same field "server".
    const nexusDeliveryData = { ...deliveryData, server: deliveryData.server || deliveryData.server_id || '' };
    setPlayerChecks(current => ({ ...current, [line.key]: { status: 'checking', message: 'Checking your game account with Nexus…' } }));
    try {
      const response = await apiFetch('/api/nexus/player-check', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: line.product.offerId, deliveryData: nexusDeliveryData })
      });
      const data = await response.json().catch(() => ({}));
      if ((verificationVersion.current[line.category.id] || 0) !== version) return;
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to verify this game account.');
      const allowedStatuses: PlayerCheck['status'][] = ['verified', 'not_verified', 'not_found', 'check_failed', 'unsupported', 'region_mismatch', 'region_unconfirmed'];
      const status: PlayerCheck['status'] = allowedStatuses.includes(data.checkStatus) ? data.checkStatus : 'unknown';
      const result = { status, message: String(data.message || 'Verification response received.'), playerName: data.playerName || null, region: data.region || null, verificationToken: data.verificationToken || null };
      setPlayerChecks(current => ({ ...current, [line.key]: result }));
      if (status === 'verified') toast({ title: 'Player ID verified', description: data.playerName ? `Account name: ${data.playerName}` : result.message, kind: 'success' });
      else if (status === 'not_found') toast({ title: 'Account not found', description: result.message, kind: 'error' });
      else toast({ title: status === 'check_failed' ? 'Check temporarily unavailable' : status === 'unsupported' ? 'Automatic check not supported' : 'Please double-check your details', description: result.message, kind: 'info' });
    } catch (error) {
      if ((verificationVersion.current[line.category.id] || 0) !== version) return;
      const message = error instanceof Error ? error.message : 'Unable to verify this game account.';
      setPlayerChecks(current => ({ ...current, [line.key]: { status: 'error', message } }));
      toast({ title: 'Verification failed', description: message, kind: 'error' });
    }
  }

  function openCheckout(product: Product) {
    const storageKey = `hiro-player-details-v1:${active.id}`;
    let remembered: Record<string, string> = {};
    try { const saved = sessionStorage.getItem(storageKey); if (saved) remembered = JSON.parse(saved); } catch { /* Ignore invalid session data. */ }
    setSelectedCategory(active);
    setSelectedProduct(product);
    setSelectedFields(remembered);
    setCartOpen(true);
    setNotice('');
  }

  function updateSelectedField(fieldKey: string, value: string) {
    if (selectedCategory) verificationVersion.current[selectedCategory.id] = (verificationVersion.current[selectedCategory.id] || 0) + 1;
    setSelectedFields(current => ({ ...current, [fieldKey]: value }));
    if (selectedCategory) setIdentityChecks(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== selectedKey)));
    if (selectedCategory) setPlayerChecks(current => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${selectedCategory.id}:`))));
  }

  function addSelectedToCart() {
    if (!selectedProduct || !selectedCategory || !selectedKey) return;
    if (selectedCategory.fields.some(field => field.key === 'player_id') && !['verified', 'not_verified', 'check_failed', 'unsupported'].includes(playerChecks[selectedKey]?.status || '')) return;
    const key = selectedKey;
    const requiresRegionalCheck = selectedCategory.id.startsWith('mobile_legends_') && !selectedCategory.id.endsWith('_global');
    if (requiresRegionalCheck && (playerChecks[selectedKey]?.status !== 'verified' || !playerChecks[selectedKey]?.verificationToken)) return;
    const line = { key, category: selectedCategory, product: selectedProduct, qty: 1, playerVerificationToken: playerChecks[selectedKey]?.verificationToken || undefined };
    setCart(current => {
      const existing = current.find(item => item.key === key);
      if (existing) return current.map(item => item.key === key ? { ...item, playerVerificationToken: line.playerVerificationToken, qty: selectedProduct.amountType?.type === 'one' ? 1 : Math.min(maxQuantity, item.qty + (selectedProduct.amountType?.step || 1)) } : item);
      return [...current, line];
    });
    setCartFields(current => ({ ...current, [key]: { ...selectedFields } }));
    setLastAddedOffer(selectedProduct.offerId);
    setCartFlight(true);
    window.setTimeout(() => { setLastAddedOffer(current => current === selectedProduct.offerId ? '' : current); setCartFlight(false); }, 850);
    toast({ title: 'Added to cart', description: selectedProduct.title, kind: 'success' });
    setSelectedProduct(null);
    setSelectedCategory(null);
    setSelectedFields({});
    setCouponCode('');
    setCoinsToRedeem(0);
    setNotice('');
    setCartOpen(true);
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
    const line = cart.find(item => item.key === lineKey);
    if (line) verificationVersion.current[line.category.id] = (verificationVersion.current[line.category.id] || 0) + 1;
    const account = savedGameAccounts.find(item => String(item.id) === accountId);
    setCartFields(values => ({ ...values, [lineKey]: account ? { ...account.fields } : {} }));
    setCart(lines => lines.map(line => line.key === lineKey ? { ...line, playerVerificationToken: undefined } : line));
    setPlayerChecks(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== lineKey)));
  }

  function updateCartField(lineKey: string, fieldKey: string, value: string) {
    const line = cart.find(item => item.key === lineKey);
    if (line) verificationVersion.current[line.category.id] = (verificationVersion.current[line.category.id] || 0) + 1;
    setCartFields(values => ({ ...values, [lineKey]: { ...(values[lineKey] || {}), [fieldKey]: value } }));
    setCart(lines => lines.map(line => line.key === lineKey ? { ...line, playerVerificationToken: undefined } : line));
    setPlayerChecks(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== lineKey)));
  }

  function reverifyCartLine(line: CartLine) {
    verificationVersion.current[line.category.id] = (verificationVersion.current[line.category.id] || 0) + 1;
    setPlayerChecks(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== line.key)));
    setCart(lines => lines.map(item => item.key === line.key ? { ...item, playerVerificationToken: undefined } : item));
    setSelectedCategory(line.category);
    setSelectedProduct(line.product);
    setSelectedFields({ ...(cartFields[line.key] || {}) });
    setCartOpen(true);
    setNotice('Verify the current player details again before checkout.');
  }

  function changeCartQuantity(key: string, qty: number) {
    setCart(lines => lines.map(line => {
      if (line.key !== key) return line;
      const rule = line.product.amountType;
      if (rule?.type === 'one') return { ...line, qty: 1 };
      const min = Math.max(1, Number(rule?.min || 1));
      const step = Math.max(1, Number(rule?.step || 1));
      const bounded = Math.max(min, Math.min(maxQuantity, Number.isFinite(qty) ? qty : min));
      const aligned = min + Math.round((bounded - min) / step) * step;
      return { ...line, qty: Math.max(min, Math.min(maxQuantity, aligned)) };
    }));
  }

  function removeCartLine(key: string) {
    const removed = cart.find(line => line.key === key);
    setCart(lines => lines.filter(line => line.key !== key));
    if (removed) toast({ title: 'Removed from cart', description: removed.product.title, kind: 'info' });
    setCartFields(fields => { const next = { ...fields }; delete next[key]; return next; });
  }

  async function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checkoutLoading || !cart.length) return;
    if (maintenanceMode) { setNotice('Checkout is paused while HIRO STORE is in maintenance.'); return; }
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
        signal: AbortSignal.timeout(25000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          items: cart.map(line => {
            const saved = { ...(cartFields[line.key] || {}) };
            if (!saved.server && saved.server_id) saved.server = saved.server_id;
            delete saved.server_id;
            return { categoryId: line.category.id, offerId: line.product.offerId, qty: line.qty, playerFields: saved, playerVerificationToken: line.playerVerificationToken };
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
      const timedOut = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
      const message = timedOut
        ? 'Checkout timed out. Check My orders before trying again to avoid a duplicate payment.'
        : error instanceof Error ? error.message : 'Secure checkout is temporarily unavailable.';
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
        <nav className="main-nav"><a href="#games">Games</a><a href="#regions">Regions</a><a href="/accounts">Game Accounts</a><a href="/sell-account">Sell an Account</a><a href="/support">Customer Support</a><a href="#why-hiro">Why Hiro</a></nav>
        <div className="top-actions"><span className="currency-pill">₦ NGN</span><button className="cart-link" onClick={() => { setSelectedProduct(null); setSelectedCategory(null); setCartOpen(true); }} aria-label={`Open cart with ${cart.reduce((sum, line) => sum + line.qty, 0)} items`}><span className="cart-link-icon" aria-hidden="true">🛒</span><span>Cart</span><b>{cart.reduce((sum, line) => sum + line.qty, 0)}</b></button><Link className="account-link" href="/account"><span className="account-icon">◉</span><span>{authenticated ? 'My account' : 'Sign in'}</span></Link></div>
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
            {visibleCategories.map((category, index) => <button key={category.id} className={`category-card ${activeCategory === category.id ? 'is-active' : ''} ${category.catalogueStatus === 'locked' ? 'is-locked' : ''}`} onClick={() => { setCatalogueTransition(true); setActiveCategory(category.id); window.setTimeout(() => { document.getElementById('offers')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); window.setTimeout(() => setCatalogueTransition(false), 520); }, 40); }} aria-label={`View ${category.name} catalogue`}>
              <span className="card-number">{String(index + 1).padStart(2, '0')}</span><span className={`game-symbol symbol-${category.id.split('_')[0]}`}>ML</span>
              <span className="category-name">{category.name}</span><span className="region-chip">{category.region}</span><span className="category-arrow">↗</span>
              <span className="category-family">{category.familySummary}</span>
              <span className="category-restriction"><b>REGION WARNING</b>{category.restriction}</span>
              <span className={`catalogue-status ${category.catalogueStatus}`}>{category.catalogueStatus === 'ready' ? 'CATALOGUE ACTIVE' : category.catalogueStatus === 'locked' ? 'NOT AVAILABLE TO BUY' : 'CATALOGUE SETUP'}</span>
            </button>)}
          </div>
          {visibleCategories.length === 0 && <div className="empty-state">No games match that search. Try another title or region.</div>}
        </section>

        <section className={`section offers-section ${catalogueTransition ? 'catalogue-transitioning' : ''}`} id="offers">
          <div className="section-heading compact"><div><div className="section-kicker">SHOP BY REGION / 02</div><h2>{active.name}<span className="region-chip heading-chip">{active.region}</span></h2><p className="restriction-note">REGION WARNING: {active.restriction}</p><p className="category-family-active">PRODUCT FAMILIES: {active.familySummary}</p></div><div className="offer-caption">PRICES DISPLAYED IN<br /><b>NIGERIAN NAIRA (₦)</b></div></div>
          <div className="offers-grid">
            {loadingProducts && <div className="empty-state">Loading available offers…</div>}
            {!loadingProducts && products.filter(product => active.purchaseEnabled && product.available && Number(product.retailPriceNgn) > 0).map(product => <article className="offer-card" key={`${product.categoryId}-${product.offerId}`}>
              <div className="offer-card-top"><span className="offer-tag">{active.region} REGION</span><span className="offer-spark">✦</span></div><h3>{product.title}</h3><p className="offer-restriction">{product.regionRestriction || product.supplierNote || active.restriction}</p><div className="offer-price">{money(Number(product.retailPriceNgn))}</div><div className="offer-actions"><button className="wishlist-btn" aria-label="Save to wishlist" aria-pressed={wishlistItems.some(item => item.categoryId === active.id && item.offerId === product.offerId)} onClick={() => toggleWishlist(product)}>{wishlistItems.some(item => item.categoryId === active.id && item.offerId === product.offerId) ? '♥' : '♡'}</button><button className={`buy-btn ${lastAddedOffer === product.offerId ? 'is-added' : ''}`} onClick={() => openCheckout(product)}>{lastAddedOffer === product.offerId ? 'Added ✓' : 'Choose pack'} <span>↗</span></button></div>
            </article>)}
            {!loadingProducts && products.filter(product => !(active.purchaseEnabled && product.available && Number(product.retailPriceNgn) > 0)).map(product => <article className="offer-card" key={`${product.categoryId}-${product.offerId}`}>
              <div className="offer-card-top"><span className="offer-tag">COMING SOON</span><span className="offer-spark">✦</span></div><h3>{product.title}</h3><p className="offer-restriction">{active.restriction}</p><div className="offer-price">Pricing and checks pending</div><div className="offer-actions"><button className="buy-btn" type="button" disabled>Not available yet</button></div>
            </article>)}
            {!loadingProducts && products.length === 0 && <div className="empty-state wide">No mapped products are loaded for this region yet. Load the Nexus catalogue in Admin, then return here to browse the offers.</div>}
          </div>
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
        {savedGameAccounts.some(account => account.categoryId === selectedCategory.id) && <label className="form-field saved-account-select">Use a saved game account<select defaultValue="" onChange={event => { const account = savedGameAccounts.find(item => String(item.id) === event.target.value); if (account) { verificationVersion.current[selectedCategory.id] = (verificationVersion.current[selectedCategory.id] || 0) + 1; setSelectedFields(account.fields); setPlayerChecks(current => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${selectedCategory.id}:`)))); setIdentityChecks(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== selectedKey))); } }}><option value="">Use entered details</option>{savedGameAccounts.filter(account => account.categoryId === selectedCategory.id).map(account => <option key={account.id} value={account.id}>{account.label}</option>)}</select></label>}
        {selectedCategory.fields.some(field => field.key === 'player_id') && <div className="player-validation">
          <div className="identity-check-panel">
            <div><b>Account identity check</b><small>Look up the in-game nickname and account-created country.</small></div>
            <button type="button" className="verify-player-btn identity-verify-btn" onClick={() => verifyYanjiestoreIdentity(selectedKey, selectedFields)} disabled={identityChecks[selectedKey]?.status === 'checking' || !selectedFields.player_id?.trim() || !(selectedFields.server_id || selectedFields.server)?.trim()}>
              {identityChecks[selectedKey]?.status === 'checking' ? 'Looking up…' : identityChecks[selectedKey]?.status === 'found' ? 'Refresh account details' : 'Check nickname & country'}
            </button>
          </div>
          {identityChecks[selectedKey] && <p className={`identity-check-result ${identityChecks[selectedKey].status}`} role="status">
            {identityChecks[selectedKey].message}
            {identityChecks[selectedKey].nickname && <strong> · {identityChecks[selectedKey].nickname}</strong>}
            {identityChecks[selectedKey].accountCountry && <span> · Account country: {identityChecks[selectedKey].accountCountry}</span>}
          </p>}
          <small>This is an identity lookup only. Confirm the nickname and country yourself; it does not guarantee that a region or top-up is eligible.</small>
          <div className="nexus-check-divider"/>
          <b className="nexus-check-label">Supplier product verification</b>
          <button type="button" className="verify-player-btn" onClick={() => verifyPlayer({ key: selectedKey, category: selectedCategory, product: selectedProduct, qty: 1 }, selectedFields)} disabled={playerChecks[selectedKey]?.status === 'checking' || selectedCategory.fields.some(field => field.required && !selectedFields[field.key]?.trim())}>
            {playerChecks[selectedKey]?.status === 'checking' ? 'Verifying account…' : playerChecks[selectedKey]?.status === 'verified' ? 'Verified ✓' : playerChecks[selectedKey]?.status === 'not_found' ? 'Account not found' : playerChecks[selectedKey]?.status === 'not_verified' ? 'Format check only' : playerChecks[selectedKey]?.status === 'check_failed' ? 'Check unavailable' : playerChecks[selectedKey]?.status === 'unsupported' ? 'Check unsupported' : 'Verify Player ID'}
          </button>
          {playerChecks[selectedKey] && <p className={`validation-message ${playerChecks[selectedKey].status}`} role="status">{playerChecks[selectedKey].message}{playerChecks[selectedKey].playerName ? <strong> · {playerChecks[selectedKey].playerName}</strong> : null}</p>}
          <small>Only “verified” confirms the account and displays the returned username. Regional products also require the verified player region to match the selected product region. Each product is checked separately.</small>
        </div>}
        <button type="button" className="primary-btn checkout-submit" onClick={addSelectedToCart} disabled={selectedCategory.fields.some(field => field.required && !selectedFields[field.key]?.trim()) || (selectedCategory.id.startsWith('mobile_legends_') && !selectedCategory.id.endsWith('_global') ? playerChecks[selectedKey]?.status !== 'verified' || !playerChecks[selectedKey]?.verificationToken : (selectedCategory.fields.some(field => field.key === 'player_id') && !['verified', 'not_verified', 'check_failed', 'unsupported'].includes(playerChecks[selectedKey]?.status || '')))}>{selectedCategory.id.startsWith('mobile_legends_') && !selectedCategory.id.endsWith('_global') && playerChecks[selectedKey]?.status !== 'verified' ? 'Verify player region to continue' : playerChecks[selectedKey]?.status === 'verified' ? 'Add verified pack to cart' : 'Continue to cart'}</button>
      </> : <>
        <div className="section-kicker">YOUR CART / MONNIFY SANDBOX</div><h2 id="checkout-title">Your selected packs.</h2>
        {cart.length === 0 ? <div className="empty-state">Your cart is empty. Choose a game offer to get started.</div> : <form onSubmit={checkout}>
          {cart.map(line => <div className="cart-line" key={line.key}><div className="cart-line-heading"><div><b>{line.product.title}</b><small>{line.category.name} · {line.category.restriction}</small><small className="cart-restriction">{line.product.regionRestriction || line.product.supplierNote || line.category.restriction}</small></div><button type="button" onClick={() => removeCartLine(line.key)}>Remove</button></div><button type="button" className="verify-player-btn" onClick={() => reverifyCartLine(line)}>Reverify player details</button>
            <div className="cart-line-bottom"><label className="form-field">Quantity<input type="number" min={line.product.amountType?.type === "multiple" ? line.product.amountType.min || 1 : 1} step={line.product.amountType?.type === "multiple" ? line.product.amountType.step || 1 : 1} max={maxQuantity} disabled={line.product.amountType?.type === "one"} value={line.qty} onChange={event => changeCartQuantity(line.key, Number(event.target.value))} /></label><b>{money(Number(line.product.retailPriceNgn) * line.qty)}</b></div>
          </div>)}
          <label className="form-field">Coupon code (optional)<input value={couponCode} onChange={event => setCouponCode(event.target.value.toUpperCase())} placeholder="Enter coupon code" /></label>
          {coinsEnabled && coinBalance > 0 && <label className="form-field">Hiro Coins to redeem (available: {coinBalance.toLocaleString('en-NG')})<input type="number" min="0" max={coinBalance} value={coinsToRedeem || ''} onChange={event => setCoinsToRedeem(Math.max(0, Math.min(coinBalance, Number(event.target.value) || 0)))} placeholder="0" /></label>}
          <div className="checkout-total"><span>Estimated total</span><b>{money(cart.reduce((sum, line) => sum + Number(line.product.retailPriceNgn) * line.qty, 0))}</b></div>
          {notice && <p className="form-notice" role="status">{notice}</p>}<button className="primary-btn checkout-submit" type="submit" disabled={checkoutLoading || cart.length === 0 || maintenanceMode}>{maintenanceMode ? "Checkout temporarily paused" : checkoutLoading ? "Connecting to Monnify…" : "Continue to secure payment"}</button><small className="checkout-disclaimer">Sandbox payment only. HIRO STORE confirms payment with Monnify before marking an order paid. Approved products are then submitted to Nexus sandbox when automatic fulfilment is enabled.</small>
        </form>}
      </>}
    </section></div>}
    {cartFlight && <div className="cart-flight" aria-hidden="true">✦</div>}
  </>;
}

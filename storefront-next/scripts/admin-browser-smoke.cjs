const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const artifacts = path.join(root, 'admin-browser-artifacts');
const port = 3101;
const baseUrl = 'http://127.0.0.1:' + port;
const app = spawn(process.execPath, [
  path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next'),
  'start', '-p', String(port), '-H', '127.0.0.1'
], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });

async function waitForServer() {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(baseUrl + '/admin/login');
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Next.js server did not become ready within 90 seconds.');
}

function mockResponse(pathname) {
  if (pathname === '/api/admin/session') {
    return { authenticated: true, user: { name: 'Browser QA Admin', email: 'qa@example.test' } };
  }
  if (pathname === '/api/admin/analytics') {
    return { success: true, analytics: { money: { totalRevenue: 1250000 } } };
  }
  if (pathname === '/api/admin/catalogue') {
    return { success: true, usdNgnRate: 1500, products: [{
      id: 501, nexusProductId: 'mlbb:diamonds-global:5', title: 'QA 5 Diamonds',
      offerId: 'mlbb:diamonds-global:5', categoryId: 10, supplierPriceUsd: 0.1,
      retailPriceNgn: 250, available: false, sourceAvailable: true,
      supplierAvailabilityConfirmed: false, regionConfirmed: false,
      fulfilmentConfirmed: false, countryPolicy: null
    }] };
  }
  if (pathname === '/api/admin/nexus/balance') return { success: true, balance: 500 };
  if (pathname === '/api/admin/store-settings/integrations') return { success: true, integrations: { nexus: { environment: 'production', environmentLocked: true, baseUrl: 'https://nexus.amadeustech.dev', apiKeyConfigured: true, webhookConfigured: true, webhookUrl: 'https://hirostore.site/api/webhooks/nexus/[secret-hidden]', webhookAuthentication: 'Nexus HMAC signature', ipAllowlist: { configured: false, enforced: false, note: 'No IP allowlist is enforced.' }, liveSwitchAvailable: false }, monnify: { environment: 'sandbox', environmentLocked: true, baseUrl: 'https://sandbox.monnify.com', apiKeyConfigured: true, secretKeyConfigured: true, contractCodeConfigured: true, webhookConfigured: true, webhookUrl: 'https://hirostore.site/api/webhooks/monnify/[secret-hidden]', webhookSignatureConfirmed: false, ipAllowlist: { configured: true, enforced: true, addresses: ['35.242.133.146'], note: 'Fixed source IP.' }, liveSwitchAvailable: false } } };
  if (pathname === '/api/admin/settings') return { success: true, maintenanceMode: false, storeAnnouncement: 'QA notice', storeAnnouncementEnabled: true, escrowHoldHours: 48, refundWindowHours: 24, refundPolicy: 'manual_review', storeDefaultCurrency: 'NGN', storeLocale: 'en-NG', usdNgnRate: 1500 };
  if (pathname === '/api/admin/capital-management') return { success: true, balances: { monnify: { balanceNgn: 100000, status: 'manual', updatedAt: new Date().toISOString() }, nexus: { balanceNgn: 500000, status: 'live', checkedAt: new Date().toISOString() }, otherProviders: [] }, planner: { refundReserveNgn: 25000, bufferDays: 2, projectedDailySalesNgn: 200000, effectiveDailySalesNgn: 200000, supplierCostRatio: 0.8, avgDailySupplierCostNgn: 50000, projectedDailySupplierFundingNgn: 160000, operatingFloatTargetNgn: 320000, historicalOrders: 30 }, totals: { totalKnownFloatNgn: 600000, netDeployableCapitalNgn: 255000, coverage: { monnifyConnected: false, monnifySnapshotPresent: true, nexusLive: true, otherProviderSnapshots: 0 } }, alerts: [] };
  if (pathname === '/api/admin/overview-queue') return { success: true, counts: { stuckTopups: 1, newEnquiries: 2, payoutHolds: 0 } };
  if (pathname === '/api/admin/overview-preferences') return { success: true, defaultCurrency: 'NGN', usdNgnRate: 1500 };
  if (pathname.startsWith('/api/admin/overview-revenue')) {
    return { success: true, usdNgnRate: 1500, revenue: { topupRevenueNgn: 45000, accountMarketplaceFeeNgn: 8500, resellerMarginNgn: 12000, uncostedUnits: 0 } };
  }
  if (pathname === '/api/admin/game-account-transactions') return { success: true, accounting: { sellerPendingNgn: 15000, escrowLockedNgn: 20000, availableSellerNgn: 9000, platformFeeAccruedNgn: 2000, payoutHoldCount: 1, payoutHoldNgn: 4000 }, transactions: [{ id: 12, publicRef: 'HIRO-TXN-0000012', listingId: 11, listingTitle: 'QA account', game: 'Mobile Legends', salePriceNgn: 20000, platformFeeNgn: 2000, sellerPayoutNgn: 18000, status: 'final_approved', refundStatus: 'none', buyer: { name: 'QA Buyer', email: 'buyer@example.test' }, seller: { name: 'QA Seller', email: 'seller@example.test' }, sellerBank: { bankName: 'QA Bank', accountName: 'QA Seller', accountLast4: '1234' }, sellerBankVerifiedAt: null, payoutApprovedAt: null, payoutHoldActive: false, events: [] }] };
  if (pathname === '/api/admin/coupons') return { success: true, coupons: [] };
  if (pathname === '/api/admin/rewards/settings') return { success: true, settings: { enabled: false, earnPer100Ngn: 0, valueNgn: 1, maxRedemptionPercent: 0, stackWithCoupons: false } };
  if (pathname === '/api/admin/customers') return { success: true, customers: [{ id: 4, name: 'QA Customer', email: 'customer@example.test', phone: '+2348000000000', role: 'customer', orderCount: 8, totalSpending: 125000, refundedOrders: 1, disputes: 1, refundDisputeRatio: 0.25, hiroCoinBalance: 400, walletFrozen: false, banned: false, shadowBanned: false, tier: 'Gold', linkedVirtualAccount: null, virtualAccountStatus: 'not_connected', lastOrder: null, createdAt: new Date().toISOString(), status: 'Verified' }] };
  if (pathname === '/api/admin/customers/4/details') return { success: true, customer: { id: 4, name: 'QA Customer' }, orders: [], notes: [], tags: [], activity: [] };
  if (pathname === '/api/admin/buyer-enquiries') return { success: true, slaMinutes: 15, enquiries: [{ id: 7, listingId: 11, productId: null, message: 'Can this account be transferred?', status: 'new', createdAt: new Date(Date.now() - 25 * 60000).toISOString(), updatedAt: new Date().toISOString(), publicRef: 'HGA-0011', listingTitle: 'QA MLBB account', game: 'Mobile Legends', accountRegion: 'Global', askingPriceNgn: 50000, buyerId: 9, buyerName: 'QA Buyer', buyerEmail: 'buyer@example.test', ageMinutes: 25, responseDueAt: new Date().toISOString(), slaState: 'overdue' }] };
  if (pathname === '/api/admin/orders') return { success: true, orders: [] };
  if (pathname === '/api/admin/payments') return { success: true, payments: [], summary: { total: 0, paid: 0, pending: 0, attention: 0, paidValue: 0 }, webhook: { signatureMode: 'unconfirmed', processed: 0, unprocessed: 0, virtualAccountSupported: false } };
  if (pathname === '/api/admin/command-center') {
    return { success: true, checkedAt: new Date().toISOString(), nexus: { status: 'healthy' }, webhook: { status: 'configured', mode: 'production' }, fulfillment: { averageMinutes: 3.2, sampleSize: 12 } };
  }
  return { success: true };
}

async function main() {
  fs.mkdirSync(artifacts, { recursive: true });
  await waitForServer();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/api/admin/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockResponse(pathname)) });
  });

  try {
    const sections = [
      { name: 'Overview', heading: 'Overview', content: 'Gross merchandise value' },
      { name: 'Catalogue & pricing', heading: 'Catalogue & pricing', content: 'QA 5 Diamonds' },
      { name: 'Orders & fulfilment', heading: 'Orders & fulfilment', content: 'Order queue' },
      { name: 'Payments & reconciliation', heading: 'Payments & reconciliation', content: 'Monnify receipts' },
      { name: 'Game accounts', heading: 'Game accounts', content: 'Marketplace listings' },
      { name: 'Buyer enquiries', heading: 'Buyer enquiries', content: 'Enquiry queue' },
      { name: 'Account transactions & payouts', heading: 'Account transactions & payouts', content: 'Escrow-locked funds' },
      { name: 'Customers', heading: 'Customers', content: 'Customer directory' },
      { name: 'Promotions & rewards', heading: 'Promotions & Rewards', content: 'Create promo code' },
      { name: 'Support & Inbox', heading: 'Support & Inbox', content: 'Unified queue' },
      { name: 'Reports', heading: 'Reports', content: 'SKU / provider performance' },
      { name: 'Capital management', heading: 'Capital management', content: 'Provider balances' },
      { name: 'Store settings', heading: 'Store settings', content: 'API connections & webhooks' },
      { name: 'Team & Payroll', heading: 'Team & Payroll', content: 'Manage team access' }
    ];
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const section of sections) {
        await page.goto(baseUrl + '/admin', { waitUntil: 'domcontentloaded' });
        await page.locator('.hiro-admin-shell').waitFor({ state: 'visible' });
        await page.locator('.hiro-admin-sidebar nav button').filter({ hasText: section.name }).click();
        try {
          await page.getByRole('heading', { name: section.heading, exact: true }).waitFor({ state: 'visible' });
        } catch (error) {
          const diagnostic = await page.locator('body').innerText().catch(() => '[body text unavailable]');
          const activeNav = await page.locator('.hiro-admin-sidebar nav button.active').allInnerTexts().catch(() => []);
          await page.screenshot({ path: path.join(artifacts, 'admin-navigation-failure-' + section.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + width + '.png'), fullPage: true }).catch(() => {});
          console.error(JSON.stringify({ failedSection: section.name, viewport: width, activeNav, pageErrors, bodyText: diagnostic.slice(0, 6000) }, null, 2));
          throw error;
        }
        await page.getByText(section.content, { exact: false }).first().waitFor({ state: 'visible' });

        if (section.name === 'Payments & reconciliation') {
          await page.getByText('Signature verification not confirmed', { exact: true }).waitFor({ state: 'visible' });
          await page.getByText('VIRTUAL ACCOUNT DEPOSITS', { exact: true }).waitFor({ state: 'visible' });
        }

        if (section.name === 'Orders & fulfilment') {
          await page.locator('.hiro-orders-livebar').getByText('Nexus production', { exact: false }).waitFor({ state: 'visible' });
          await page.getByText('Pending Payment', { exact: true }).waitFor({ state: 'visible' });
        }

        if (section.name === 'Catalogue & pricing') {
          await page.getByText('Backup provider', { exact: true }).waitFor({ state: 'visible' });
          await page.getByPlaceholder('Enter NGN price').waitFor({ state: 'visible' });
        }

        const metrics = await page.evaluate(() => {
          const shell = document.querySelector('.hiro-admin-shell');
          const sidebar = document.querySelector('.hiro-admin-sidebar');
          const stat = document.querySelector('.hiro-admin-overview-kpis article b');
          return {
            viewport: window.innerWidth,
            document: document.documentElement.scrollWidth,
            font: shell ? getComputedStyle(shell).fontFamily : '',
            sidebar: sidebar ? getComputedStyle(sidebar).backgroundColor : '',
            statText: stat ? getComputedStyle(stat).color : null,
            navCount: document.querySelectorAll('.hiro-admin-sidebar nav button').length
          };
        });
        if (metrics.document > metrics.viewport + 1) {
          throw new Error('Horizontal page overflow in ' + section.name + ' at ' + width + 'px: document ' + metrics.document + 'px.');
        }
        if (!metrics.font.toLowerCase().includes('inter')) throw new Error('Inter typography not applied in ' + section.name + ' at ' + width + 'px.');
        if (metrics.navCount !== 14) throw new Error('Expected fourteen admin sections including Team & Payroll; found ' + metrics.navCount + ' items.');
        if (section.name === 'Overview' && metrics.statText !== 'rgb(23, 43, 77)') {
          throw new Error('Overview KPI text lacks contrast at ' + width + 'px: ' + metrics.statText);
        }
        if (metrics.sidebar !== 'rgb(255, 255, 255)') throw new Error('Light admin sidebar not applied at ' + width + 'px: ' + metrics.sidebar);
        if (width === 1440 || width === 390) {
          const slug = section.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
          await page.screenshot({ path: path.join(artifacts, 'admin-' + slug + '-' + width + '.png'), fullPage: true });
        }
      }
    }

    await page.goto(baseUrl + '/admin/login', { waitUntil: 'domcontentloaded' });
    await page.locator('.hiro-admin-login-card').waitFor({ state: 'visible' });
    const loginStyles = await page.evaluate(() => ({
      card: getComputedStyle(document.querySelector('.hiro-admin-login-card')).backgroundColor,
      page: getComputedStyle(document.querySelector('.hiro-admin-login-page')).backgroundColor
    }));
    if (loginStyles.card !== 'rgb(255, 255, 255)') throw new Error('Admin login card is not light: ' + loginStyles.card);
    await page.screenshot({ path: path.join(artifacts, 'admin-login-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    const loginMobileWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    if (loginMobileWidth > 391) throw new Error('Admin login has horizontal overflow on mobile: ' + loginMobileWidth + 'px.');
    await page.screenshot({ path: path.join(artifacts, 'admin-login-mobile.png'), fullPage: true });

    for (const legacyPath of ['/admin/codes', '/admin/staff', '/admin/staff/finance']) {
      const response = await page.goto(baseUrl + legacyPath, { waitUntil: 'domcontentloaded' });
      if (response && response.status() !== 404) throw new Error('Obsolete admin route still exists: ' + legacyPath + ' (' + response.status() + ').');
    }

    if (pageErrors.length) throw new Error('Browser page errors: ' + pageErrors.join(' | '));
    console.log(JSON.stringify({ result: 'passed', activeSections: sections.map(section => section.name), viewports: [1440, 768, 390], removedRoutes: ['/admin/codes', '/admin/staff', '/admin/staff/finance'], loginStyles, screenshots: fs.readdirSync(artifacts) }, null, 2));
  } finally {
    await browser.close();
    app.kill('SIGTERM');
  }
}

main().catch(error => {
  console.error(error);
  app.kill('SIGTERM');
  process.exitCode = 1;
});

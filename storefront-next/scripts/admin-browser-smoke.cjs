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
    return { success: true, analytics: {
      money: { totalRevenue: 1250000, todayRevenue: 45000, monthRevenue: 620000, sevenDayRevenue: 210000, averageOrderValue: 12500, grossProfit: 190000, profitMargin: 15.2, refundedOrderValue: 0 },
      orders: { total: 100, pending: 4, paid: 88, processing: 3 },
      customers: { total: 72, newThisMonth: 12 },
      fulfillment: { successRate: 96, completed: 82, failed: 2 },
      dailySales: [{ day: '2026-12-18', orders: 8, revenue: 85000 }, { day: '2026-12-19', orders: 5, revenue: 52000 }]
    } };
  }
  if (pathname === '/api/admin/catalogue') return { success: true, usdNgnRate: 1500, products: [{ id: 501, nexusProductId: 'mlbb:diamonds-global:5', title: 'QA 5 Diamonds', offerId: 'mlbb:diamonds-global:5', sourceCategoryId: 'mlbb:diamonds-global', categoryId: 'mlbb:diamonds-global', supplierPriceUsd: 0.1, retailPriceNgn: 250, available: false, supplierAvailabilityConfirmed: false, sourceReleased: false }] };
  if (pathname === '/api/admin/orders') return { success: true, orders: [{ orderId: 'QA-ORDER-001', reference: 'QA-REF-001', customer: { name: 'QA Customer', email: 'qa.customer@example.test' }, email: 'qa.customer@example.test', amountCharged: 12500, orderTotal: 12500, paymentStatus: 'Paid', status: 'Paid', items: [{ fulfillmentStatus: 'Completed' }], createdAt: '2026-12-19T10:00:00.000Z' }] };
  if (pathname === '/api/admin/customers') return { success: true, customers: [{ id: 41, name: 'QA Customer', email: 'qa.customer@example.test', status: 'Verified', orderCount: 3, totalSpending: 38500, createdAt: '2026-11-20T10:00:00.000Z' }] };
  if (pathname.startsWith('/api/admin/game-account-listings')) return { success: true, listings: [{ id: 91, publicRef: 'HIRO-ACC-000001', sellerName: 'QA Seller', sellerEmail: 'seller@example.test', sellerPhone: '08000000000', sellerBankName: 'QA Bank', sellerBankAccountName: 'QA Seller', sellerBankAccountNumber: '0000000000', game: 'Mobile Legends', title: 'QA Account Listing', description: 'Sample listing for responsive browser checks.', askingPriceNgn: 85000, ownershipEvidence: 'Evidence reviewed in QA fixture.', status: 'pending', identityVerified: false, ownershipVerified: false, transferPolicyConfirmed: false, identityEvidenceRef: '', ownershipEvidenceRef: '', transferPolicyEvidenceRef: '', events: [] }] };
  if (pathname === '/api/admin/game-account-enquiries') return { success: true, enquiries: [] };
  if (pathname === '/api/admin/game-account-transactions') return { success: true, transactions: [{ id: 71, publicRef: 'HIRO-TX-000001', listingTitle: 'QA Account Listing', game: 'Mobile Legends', salePriceNgn: 85000, platformFeeNgn: 8500, sellerPayoutNgn: 76500, status: 'buyer_confirmed', transferReference: 'QA-BANK-REF', receiptEvidenceRef: 'QA-RECEIPT', sellerBank: { bankName: 'QA Bank', accountName: 'QA Seller', accountNumber: '0000000000' }, companyBank: { bankName: 'QA Bank', accountName: 'HIRO STORE', accountNumber: '0000000000' }, buyer: { name: 'QA Buyer', email: 'buyer@example.test', phone: '08000000001' }, seller: { name: 'QA Seller', email: 'seller@example.test', phone: '08000000002' }, events: [{ createdAt: '2026-12-19T10:00:00.000Z', actorRole: 'admin', action: 'qa_fixture', details: 'Browser-only sample data' }] }] };
  if (pathname === '/api/admin/game-account-bank-settings') return { success: true, bank: { bankName: 'QA Bank', accountName: 'HIRO STORE', accountNumber: '0000000000', confirmed: false } };
  if (pathname === '/api/admin/support/conversations') return { success: true, conversations: [{ id: 8, userId: 41, orderId: 'QA-ORDER-001', status: 'Open', refundStatus: 'none', customerName: 'QA Support Customer', customerEmail: 'support@example.test', lastMessage: 'I need help with my order.', createdAt: '2026-12-19T10:00:00.000Z', updatedAt: '2026-12-19T10:05:00.000Z' }] };
  if (/^\/api\/admin\/support\/conversations\/\d+\/messages$/.test(pathname)) return { success: true, messages: [{ sender_role: 'customer', sender_name: 'QA Support Customer', message: 'I need help with my order.', created_at: '2026-12-19T10:00:00.000Z' }] };
  if (pathname === '/api/admin/coupons') return { success: true, coupons: [{ id: 12, code: 'QA-SAVE', discountType: 'percent', discountValue: 10, redemptionCount: 4, active: true }] };
  if (pathname === '/api/admin/settings') return { success: true, maintenanceMode: false, autoFulfillmentEnabled: false, maxQuantity: 10, pendingOrderExpiryHours: 1, storeAnnouncement: '', notificationsEnabled: true };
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
    await page.goto(baseUrl + '/admin', { waitUntil: 'domcontentloaded' });
    await page.locator('.hiro-admin-shell').waitFor({ state: 'visible' });
    await page.getByRole('heading', { name: 'Overview' }).waitFor({ state: 'visible' });

    const expectedSections = [
      'Overview', 'Catalogue & pricing', 'Orders & fulfilment', 'Game accounts',
      'Buyer enquiries', 'Account transactions & payouts', 'Customers',
      'Promotions & rewards', 'Support inbox', 'Reports', 'Store settings'
    ];
    for (const section of expectedSections) {
      await page.locator('.hiro-admin-sidebar nav button').filter({ hasText: section }).click();
      await page.waitForTimeout(150);
      if (section === 'Support inbox') {
        await page.locator('.admin-support-page').waitFor({ state: 'visible' });
      } else {
        await page.getByRole('heading', { name: section, exact: true }).first().waitFor({ state: 'visible' });
      }
    }

    const visualSections = [
      ['Overview', 'Total revenue'],
      ['Catalogue & pricing', 'QA 5 Diamonds'],
      ['Orders & fulfilment', 'QA-ORDER-001'],
      ['Customers', 'qa.customer@example.test'],
      ['Buyer enquiries', 'No buyer enquiries have been received.'],
      ['Game accounts', 'HIRO-ACC-000001'],
      ['Account transactions & payouts', 'HIRO-TX-000001'],
      ['Support inbox', 'QA Support Customer'],
      ['Promotions & rewards', 'QA-SAVE'],
      ['Reports', 'Sales report'],
      ['Store settings', 'Store configuration']
    ];
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const [section, content] of visualSections) {
        await page.locator('.hiro-admin-sidebar nav button').filter({ hasText: section }).click();
        await page.waitForTimeout(250);
        const contentLocator = section === 'Support inbox'
          ? page.locator('.admin-support-page')
          : page.getByText(content, { exact: false }).first();
        await contentLocator.waitFor({ state: 'visible' });
        const metrics = await page.evaluate(() => {
          const shell = document.querySelector('.hiro-admin-shell');
          const sidebar = document.querySelector('.hiro-admin-sidebar');
          const stat = document.querySelector('.hiro-admin-stat-grid article b');
          return {
            viewport: window.innerWidth,
            document: document.documentElement.scrollWidth,
            font: shell ? getComputedStyle(shell).fontFamily : '',
            sidebar: sidebar ? getComputedStyle(sidebar).backgroundColor : '',
            statText: stat ? getComputedStyle(stat).color : null
          };
        });
        if (metrics.document > metrics.viewport + 1) {
          throw new Error('Horizontal page overflow in ' + section + ' at ' + width + 'px: document ' + metrics.document + 'px.');
        }
        if (!metrics.font.toLowerCase().includes('inter')) throw new Error('Inter typography not applied in ' + section + ' at ' + width + 'px.');
        if (section === 'Overview' && metrics.statText !== 'rgb(23, 43, 77)') throw new Error('Overview KPI text lacks contrast at ' + width + 'px: ' + metrics.statText);
        if (width >= 700 && metrics.sidebar !== 'rgb(255, 255, 255)') {
          throw new Error('Light sidebar not applied at ' + width + 'px: ' + metrics.sidebar);
        }
        if (width === 1440 || width === 390) {
          const slug = section.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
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

    if (pageErrors.length) throw new Error('Browser page errors: ' + pageErrors.join(' | '));
    console.log(JSON.stringify({ result: 'passed', sectionsReviewed: expectedSections.length, viewports: [1440, 768, 390], loginStyles, screenshots: fs.readdirSync(artifacts) }, null, 2));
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

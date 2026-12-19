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
  if (pathname === '/api/admin/catalogue') return { success: true, usdNgnRate: 1500, products: [] };
  if (pathname === '/api/admin/orders') return { success: true, orders: [] };
  if (pathname === '/api/admin/customers') return { success: true, customers: [] };
  if (pathname.startsWith('/api/admin/game-account-listings')) return { success: true, listings: [] };
  if (pathname === '/api/admin/game-account-enquiries') return { success: true, enquiries: [] };
  if (pathname === '/api/admin/game-account-transactions') return { success: true, transactions: [] };
  if (pathname === '/api/admin/game-account-bank-settings') return { success: true, bank: { bankName: 'QA Bank', accountName: 'HIRO STORE', accountNumber: '0000000000', confirmed: false } };
  if (pathname === '/api/admin/support/conversations') return { success: true, conversations: [] };
  if (/^\/api\/admin\/support\/conversations\/\d+\/messages$/.test(pathname)) return { success: true, messages: [] };
  if (pathname === '/api/admin/coupons') return { success: true, coupons: [] };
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

    await page.locator('.hiro-admin-sidebar nav button').filter({ hasText: 'Overview' }).click();
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.waitForTimeout(100);
      const metrics = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        font: getComputedStyle(document.querySelector('.hiro-admin-shell')).fontFamily,
        sidebar: getComputedStyle(document.querySelector('.hiro-admin-sidebar')).backgroundColor,
        heading: document.querySelector('.hiro-admin-heading h1')?.textContent?.trim()
      }));
      if (metrics.document > metrics.viewport + 1) {
        throw new Error('Horizontal page overflow at ' + width + 'px: document ' + metrics.document + 'px.');
      }
      if (!metrics.font.toLowerCase().includes('inter')) throw new Error('Inter typography not applied at ' + width + 'px.');
      if (width >= 700 && metrics.sidebar !== 'rgb(255, 255, 255)') {
        throw new Error('Light sidebar not applied at ' + width + 'px: ' + metrics.sidebar);
      }
      if (metrics.heading !== 'Overview') throw new Error('Overview heading missing at ' + width + 'px.');
      await page.screenshot({ path: path.join(artifacts, 'admin-overview-' + width + '.png'), fullPage: true });
    }

    await page.goto(baseUrl + '/admin/login', { waitUntil: 'domcontentloaded' });
    await page.locator('.hiro-admin-login-card').waitFor({ state: 'visible' });
    const loginStyles = await page.evaluate(() => ({
      card: getComputedStyle(document.querySelector('.hiro-admin-login-card')).backgroundColor,
      page: getComputedStyle(document.querySelector('.hiro-admin-login-page')).backgroundColor
    }));
    if (loginStyles.card !== 'rgb(255, 255, 255)') throw new Error('Admin login card is not light: ' + loginStyles.card);
    await page.screenshot({ path: path.join(artifacts, 'admin-login-desktop.png'), fullPage: true });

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

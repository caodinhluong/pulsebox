import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';

const API_URL = (process.env.E2E_API_URL || 'http://localhost:4000').replace(/\/$/, '');
const WEB_URL = (process.env.E2E_WEB_URL || 'http://localhost:5173').replace(/\/$/, '');

function resolveChromiumPath(): string | undefined {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].filter((p): p is string => Boolean(p));
  return candidates.find((p) => existsSync(p));
}

async function waitForHttp(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function run() {
  await waitForHttp(`${API_URL}/health`);
  await waitForHttp(WEB_URL);

  // Local hostile-CSS host page server + failing /api/broken-500 route
  const hostServer = http.createServer((req, res) => {
    if (req.url === '/api/broken-500') {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Downstream gateway 500' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Hostile CSS Sandbox</title>
          <style>
            * { font-size: 40px !important; font-family: "Comic Sans MS", cursive !important; }
            button { background: magenta !important; border: 5px solid yellow !important; }
          </style>
        </head>
        <body>
          <h1 id="host-h1">Hostile Host App</h1>
          <button id="host-pay-btn" type="button">Trigger Failed Checkout</button>
          <script
            src="${API_URL}/sdk/pulsebox.js"
            data-project-key="pb_live_shopflow_demo"
            data-api-url="${API_URL}"
            data-app-version="v2.4.0"
          ></script>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => hostServer.listen(0, '127.0.0.1', resolve));
  const hostPort = (hostServer.address() as AddressInfo).port;
  const hostUrl = `http://127.0.0.1:${hostPort}/`;

  const executablePath = resolveChromiumPath();
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    console.log('[E2E 1/3] Hostile-CSS host page + real <script src="/sdk/pulsebox.js"> Shadow DOM + PII shield...');
    const hostCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    await hostPage.goto(hostUrl, { waitUntil: 'networkidle' });

    await hostPage.waitForSelector('[data-pulsebox-host="true"]', { state: 'attached' });
    await hostPage.waitForFunction(() => {
      const host = document.querySelector('[data-pulsebox-host="true"]');
      const launcher = host?.shadowRoot?.querySelector('.pb-launcher');
      return Boolean(launcher && launcher.getBoundingClientRect().width > 40);
    });

    // Verify hostile CSS hit host H1 (40px), while Shadow DOM launcher stayed immune (13px)
    const cssCheck = await hostPage.evaluate(() => {
      const h1 = document.getElementById('host-h1')!;
      const host = document.querySelector('[data-pulsebox-host="true"]')!;
      const launcher = host.shadowRoot!.querySelector('.pb-launcher')!;
      return {
        hostFontSize: getComputedStyle(h1).fontSize,
        widgetFontSize: getComputedStyle(launcher).fontSize,
      };
    });
    assert.equal(cssCheck.hostFontSize, '40px');
    assert.equal(cssCheck.widgetFontSize, '13px');

    // Trigger real click + failed fetch 500 breadcrumb + identify()
    await hostPage.click('#host-pay-btn');
    await hostPage.evaluate(async () => {
      const pb = (window as unknown as {
        PulseBox: {
          identify: (u: Record<string, unknown>) => void;
          recordError: (m: string) => void;
        };
      }).PulseBox;
      pb.identify({ id: 'e2e_ent_user', email: 'e2e@enterprise.io', plan: 'enterprise' });
      pb.recordError('TypeError: Stripe confirmPayment failed in E2E');
      await fetch('/api/broken-500', { method: 'POST' });
    });

    // Open widget inside Shadow DOM and submit feedback containing a Luhn credit card
    const uniqueMarker = `E2E_MARKER_${Date.now()}`;
    await hostPage.evaluate((marker) => {
      const shadow = document.querySelector('[data-pulsebox-host="true"]')!.shadowRoot!;
      shadow.querySelector<HTMLButtonElement>('.pb-launcher')!.click();
      const ta = shadow.querySelector<HTMLTextAreaElement>('textarea[name="text"]')!;
      ta.value = `${marker} Checkout crashed with card 4532-0151-1283-0366 on payment`;
      shadow.querySelector<HTMLButtonElement>('.pb-submit')!.click();
    }, uniqueMarker);

    await hostPage.waitForFunction(() => {
      const shadow = document.querySelector('[data-pulsebox-host="true"]')?.shadowRoot;
      const msg = shadow?.querySelector('[data-msg]')?.textContent || '';
      return msg.includes('queued') || msg.includes('Thank you');
    });
    await hostCtx.close();
    console.log('  -> PASS: Shadow DOM immune to 40px hostile CSS, widget submitted & PII scrubbed.');

    console.log('[E2E 2/3] Dashboard Auth + Live SSE + Hybrid RRF Search + Cluster Comment...');
    const dashCtx = await browser.newContext();
    const dashPage = await dashCtx.newPage();
    await dashPage.goto(WEB_URL, { waitUntil: 'networkidle' });

    // Click 1-click Owner Demo Login
    await dashPage.getByRole('button', { name: /Owner Demo/i }).click();
    await dashPage.waitForSelector('[data-testid="live-sse-badge"]', { timeout: 15_000 });

    // Verify seeded clusters render and open first cluster drawer
    await dashPage.getByText(/AI Semantic Clusters/i).waitFor({ timeout: 10_000 });
    await dashPage.locator('div.divide-y > div.cursor-pointer').first().click();
    await dashPage.getByText(/Internal Engineering Notes/i).waitFor({ timeout: 10_000 });

    const noteText = `Playwright E2E note ${Date.now()}`;
    await dashPage.getByPlaceholder(/Add root cause note/i).fill(noteText);
    await dashPage.getByRole('button', { name: /^Post$/i }).click();
    await dashPage.getByText(noteText).waitFor({ timeout: 10_000 });

    // Close drawer and verify Hybrid Search shows PII-redacted E2E feedback
    await dashPage.getByRole('button', { name: /Close drawer/i }).click();
    await dashPage.getByRole('button', { name: /Hybrid Search & Export/i }).click();
    await dashPage.getByPlaceholder(/Search by exact error code/i).fill(uniqueMarker);
    await dashPage.getByText(/\[REDACTED_CARD\]/).waitFor({ timeout: 15_000 });
    const pageBody = await dashPage.textContent('body');
    assert.ok(!pageBody?.includes('4532-0151'), 'Raw credit card number must NEVER appear in dashboard!');
    assert.ok(pageBody?.includes('RRF '), 'Hybrid RRF score badge must be visible');
    await dashCtx.close();
    console.log('  -> PASS: Auth, LIVE SSE badge, Cluster Comment, Hybrid RRF & PII redaction verified.');

    console.log('[E2E 3/3] Incognito Public Roadmap Portal (/p/shopflow-web) + Upvote Persistence...');
    const pubCtx = await browser.newContext();
    const pubPage = await pubCtx.newPage();
    await pubPage.goto(`${WEB_URL}/p/shopflow-web`, { waitUntil: 'networkidle' });

    await pubPage.getByText(/Public Roadmap/i).waitFor({ timeout: 10_000 });
    const firstItem = pubPage.locator('[data-testid^="roadmap-item-"]').first();
    await firstItem.waitFor({ timeout: 10_000 });

    const countEl = firstItem.locator('[data-testid^="upvote-count-"]');
    const beforeCount = Number(await countEl.textContent());
    await firstItem.locator('button').first().click();

    await pubPage.waitForFunction(
      ([el, expected]) => Number(el.textContent) === expected,
      [await countEl.elementHandle(), beforeCount + 1] as const,
      { timeout: 8000 },
    );

    // Reload incognito page to prove vote persisted in Postgres
    await pubPage.reload({ waitUntil: 'networkidle' });
    const reloadedCount = Number(
      await pubPage.locator('[data-testid^="roadmap-item-"]').first().locator('[data-testid^="upvote-count-"]').textContent(),
    );
    assert.equal(reloadedCount, beforeCount + 1, 'Upvote must persist after full page reload');

    // Toggle vote back to clean up
    await pubPage.locator('[data-testid^="roadmap-item-"]').first().locator('button').first().click();
    await pubPage.waitForFunction(
      ([el, expected]) => Number(el.textContent) === expected,
      [
        await pubPage.locator('[data-testid^="roadmap-item-"]').first().locator('[data-testid^="upvote-count-"]').elementHandle(),
        beforeCount,
      ] as const,
      { timeout: 8000 },
    );

    await pubCtx.close();
    console.log('  -> PASS: Incognito Public Roadmap & DB-persisted upvote toggle verified!');
    console.log('\n[E2E ALL 3 BROWSER JOURNEYS PASSED!]');
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => hostServer.close(() => resolve()));
  }
}

run().catch((err) => {
  console.error('[E2E FAILED]', err);
  process.exit(1);
});

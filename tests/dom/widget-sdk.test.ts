// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BreadcrumbBuffer } from '../../apps/widget/src/breadcrumbs.js';
import { ErrorRingBuffer } from '../../apps/widget/src/error-capture.js';
import { OfflineQueue } from '../../apps/widget/src/offline-queue.js';
import { PulseBoxWidget } from '../../apps/widget/src/widget.js';

describe('Layer 2 — Widget SDK v2 Shadow DOM, Breadcrumbs, PII Shield & Offline Queue', () => {
  let origFetch: typeof fetch;
  let errorBuf: ErrorRingBuffer;
  let crumbBuf: BreadcrumbBuffer;
  let offlineQueue: OfflineQueue;
  let widget: PulseBoxWidget | null = null;

  beforeEach(() => {
    origFetch = window.fetch;
    localStorage.clear();
    document.body.innerHTML = '';
    errorBuf = new ErrorRingBuffer(5);
    crumbBuf = new BreadcrumbBuffer(10);
    offlineQueue = new OfflineQueue();
  });

  afterEach(() => {
    widget?.destroy();
    widget = null;
    crumbBuf.detach(window);
    errorBuf.detach(window);
    window.fetch = origFetch;
  });

  it('renders isolated Shadow DOM with i18n (vi), dark theme, ARIA dialog & Escape key close', () => {
    widget = new PulseBoxWidget(
      {
        projectKey: 'pb_live_test_key',
        apiUrl: 'http://localhost:4000',
        theme: 'dark',
        locale: 'vi',
        remoteConfig: false,
      },
      errorBuf,
      crumbBuf,
      offlineQueue,
    );
    widget.mount();

    const host = document.querySelector('[data-pulsebox-host="true"]');
    expect(host).not.toBeNull();
    const shadow = host!.shadowRoot!;
    expect(shadow.querySelector('style')?.textContent).toContain('--pb-bg: #0f172a');
    expect(shadow.querySelector('[data-title]')?.textContent).toBe('Gửi Phản Hồi');

    const panel = shadow.querySelector('.pb-panel')!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');

    const launcher = shadow.querySelector<HTMLButtonElement>('.pb-launcher')!;
    launcher.click();
    expect(panel.classList.contains('pb-open')).toBe(true);
    expect(launcher.getAttribute('aria-expanded')).toBe('true');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(panel.classList.contains('pb-open')).toBe(false);
    expect(launcher.getAttribute('aria-expanded')).toBe('false');
  });

  it('captures failed fetch breadcrumbs, attaches identify() plan, and scrubs PII before sending', async () => {
    const sentPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    window.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/failing-checkout')) {
        return new Response('Internal error', { status: 500 });
      }
      sentPayloads.push({ url, body: JSON.parse(String(init?.body || '{}')) });
      return new Response(
        JSON.stringify({ feedbackId: 'fb-123', status: 'queued', piiRedacted: false }),
        { status: 202, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    crumbBuf.attach(window, 'http://localhost:4000');

    // Simulate host app click and failed fetch 500
    const hostBtn = document.createElement('button');
    hostBtn.textContent = 'Pay Now';
    document.body.appendChild(hostBtn);
    hostBtn.click();
    await window.fetch('https://shop.test/api/failing-checkout', { method: 'POST' });

    const crumbs = crumbBuf.getAll();
    expect(crumbs.some((c) => c.type === 'click' && c.message.includes('Pay Now'))).toBe(true);
    expect(
      crumbs.some((c) => c.type === 'fetch' && c.status === 500 && c.message.includes('/api/failing-checkout')),
    ).toBe(true);

    widget = new PulseBoxWidget(
      {
        projectKey: 'pb_live_test_key',
        apiUrl: 'http://localhost:4000',
        remoteConfig: false,
      },
      errorBuf,
      crumbBuf,
      offlineQueue,
    );
    widget.identify({ id: 'ent_user_42', email: 'cto@acme.io', plan: 'enterprise' });
    widget.mount();

    const shadow = document.querySelector('[data-pulsebox-host="true"]')!.shadowRoot!;
    const textarea = shadow.querySelector<HTMLTextAreaElement>('textarea[name="text"]')!;
    textarea.value = 'Checkout failed for card 4532-0151-1283-0366 with Bearer secretToken999';
    shadow.querySelector<HTMLFormElement>('form.pb-body')!.dispatchEvent(new Event('submit', { cancelable: true }));

    await vi.waitFor(() => expect(sentPayloads.length).toBe(1));

    const payload = sentPayloads[0]!.body;
    expect(String(payload.text)).toContain('[REDACTED_CARD]');
    expect(String(payload.text)).toContain('Bearer [REDACTED_TOKEN]');
    expect(String(payload.text)).not.toContain('4532');
    expect((payload.endUser as { id: string; plan: string }).id).toBe('ent_user_42');
    expect((payload.endUser as { plan: string }).plan).toBe('enterprise');
    const ctx = payload.context as { breadcrumbs: Array<{ type: string }> };
    expect(ctx.breadcrumbs.length).toBeGreaterThanOrEqual(2);
  });

  it('queues feedback in localStorage when offline and auto-flushes to /v1/ingest/batch on online event', async () => {
    let online = false;
    const batchCalls: Array<Record<string, unknown>> = [];

    window.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!online) {
        throw new Error('Failed to fetch: offline');
      }
      if (url.endsWith('/v1/ingest/batch')) {
        batchCalls.push(JSON.parse(String(init?.body || '{}')));
        return new Response(JSON.stringify({ results: [{ status: 'queued' }] }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    widget = new PulseBoxWidget(
      {
        projectKey: 'pb_live_offline_key',
        apiUrl: 'http://localhost:4000',
        remoteConfig: false,
      },
      errorBuf,
      crumbBuf,
      offlineQueue,
    );
    widget.mount();

    const shadow = document.querySelector('[data-pulsebox-host="true"]')!.shadowRoot!;
    shadow.querySelector<HTMLTextAreaElement>('textarea[name="text"]')!.value =
      'Submitting while airplane mode is enabled';
    shadow.querySelector<HTMLFormElement>('form.pb-body')!.dispatchEvent(new Event('submit', { cancelable: true }));

    await vi.waitFor(() => expect(widget!.getOfflineQueueCount()).toBe(1));
    expect(shadow.querySelector('[data-msg]')?.textContent).toContain('Offline detected');

    // Network comes back online -> auto-flush via batch endpoint
    online = true;
    window.dispatchEvent(new Event('online'));

    await vi.waitFor(() => expect(batchCalls.length).toBe(1));
    expect(batchCalls[0]?.projectKey).toBe('pb_live_offline_key');
    expect((batchCalls[0]?.items as unknown[]).length).toBe(1);
    expect(widget.getOfflineQueueCount()).toBe(0);
  });
});

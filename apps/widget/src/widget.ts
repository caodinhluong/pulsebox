import { BreadcrumbBuffer, type CapturedBreadcrumb } from './breadcrumbs.js';
import { scrubClientPii } from './client-pii.js';
import { ErrorRingBuffer, type CapturedError } from './error-capture.js';
import { OfflineQueue } from './offline-queue.js';
import { buildWidgetStyles, type WidgetTheme } from './styles.js';

export type WidgetLocale = 'en' | 'vi';

export interface PulseBoxIdentity {
  id?: string;
  userId?: string;
  email?: string;
  plan?: 'free' | 'pro' | 'enterprise';
  traits?: Record<string, string | number | boolean>;
}

export interface PulseBoxConfig {
  projectKey: string;
  apiUrl: string;
  appVersion?: string;
  position?: 'bottom-right' | 'bottom-left';
  accentColor?: string;
  theme?: WidgetTheme;
  locale?: WidgetLocale;
  title?: string;
  inline?: boolean;
  target?: HTMLElement | null;
  remoteConfig?: boolean;
  captureBreadcrumbs?: boolean;
  scrubPii?: boolean;
  onSubmitted?: (payload: {
    feedbackId: string;
    status: string;
    offlineQueued?: boolean;
    piiRedacted?: boolean;
  }) => void;
}

const I18N = {
  en: {
    launcher: 'Feedback',
    title: 'Send Feedback',
    sub: 'Powered by PulseBox AI Triage',
    placeholder: 'Describe an issue, friction point, or feature idea...',
    experience: 'Experience (optional)',
    emailPh: 'Email for follow-up (optional)',
    submit: 'Submit Feedback',
    sending: 'Sending...',
    sent: 'Feedback queued for AI clustering. Thank you!',
    offline: 'Offline detected — saved locally and will auto-sync when online.',
    ctxBase: 'Auto-attach URL, errors & breadcrumbs',
    cats: { bug: 'Bug', feature: 'Feature', ux: 'UX', praise: 'Praise' },
  },
  vi: {
    launcher: 'Góp ý',
    title: 'Gửi Phản Hồi',
    sub: 'Phân loại tự động bằng PulseBox AI',
    placeholder: 'Mô tả lỗi gặp phải, điểm khó dùng hoặc ý tưởng tính năng...',
    experience: 'Đánh giá (tuỳ chọn)',
    emailPh: 'Email để nhận phản hồi (tuỳ chọn)',
    submit: 'Gửi Phản Hồi',
    sending: 'Đang gửi...',
    sent: 'Đã gửi phản hồi vào hệ thống phân tích AI. Cảm ơn bạn!',
    offline: 'Đang ngoại tuyến — đã lưu cục bộ và sẽ tự đồng bộ khi có mạng.',
    ctxBase: 'Đính kèm URL, lỗi & thao tác gần nhất',
    cats: { bug: 'Báo lỗi', feature: 'Tính năng', ux: 'UX', praise: 'Khen ngợi' },
  },
} as const;

const CAT_IDS = ['bug', 'feature', 'ux', 'praise'] as const;

function makeIdempotencyKey(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `pb_${Date.now().toString(36)}_${rand}`;
}

export class PulseBoxWidget {
  private hostEl: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private config: PulseBoxConfig;
  private errorBuffer: ErrorRingBuffer;
  private breadcrumbBuffer: BreadcrumbBuffer;
  private offlineQueue: OfflineQueue;
  private identity: PulseBoxIdentity | null = null;
  private unsubscribeErrors: (() => void) | null = null;
  private unsubscribeCrumbs: (() => void) | null = null;
  private onKeyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private onOnlineHandler: (() => void) | null = null;
  private isOpen = false;
  private selectedCategory = 'bug';
  private selectedRating = 0;
  private includeContext = true;
  private pendingIdempotencyKey = makeIdempotencyKey();

  constructor(
    config: PulseBoxConfig,
    errorBuffer: ErrorRingBuffer,
    breadcrumbBuffer: BreadcrumbBuffer,
    offlineQueue = new OfflineQueue(),
  ) {
    this.config = { ...config };
    this.errorBuffer = errorBuffer;
    this.breadcrumbBuffer = breadcrumbBuffer;
    this.offlineQueue = offlineQueue;
  }

  identify(identity: PulseBoxIdentity | null): void {
    this.identity = identity;
    if (identity?.email && this.shadow) {
      const emailEl = this.shadow.querySelector<HTMLInputElement>('input[name="email"]');
      if (emailEl && !emailEl.value) emailEl.value = identity.email;
    }
  }

  async flushOfflineQueue(): Promise<{ flushed: number; remaining: number }> {
    return this.offlineQueue.flush(this.config.apiUrl, this.config.projectKey);
  }

  getOfflineQueueCount(): number {
    return this.offlineQueue.size(this.config.projectKey);
  }

  mount(): void {
    if (this.hostEl) return;
    const host = document.createElement('div');
    host.setAttribute('data-pulsebox-host', 'true');
    const shadow = host.attachShadow({ mode: 'open' });
    this.hostEl = host;
    this.shadow = shadow;

    const style = document.createElement('style');
    this.styleEl = style;
    shadow.appendChild(style);

    const root = document.createElement('div');
    root.className = this.config.inline ? 'pb-root pb-inline' : 'pb-root';
    shadow.appendChild(root);

    this.renderContents(root);

    const mountTarget = this.config.target || document.body;
    mountTarget.appendChild(host);

    this.bindEvents();
    this.syncContextIndicator();
    this.unsubscribeErrors = this.errorBuffer.subscribe(() => this.syncContextIndicator());
    this.unsubscribeCrumbs = this.breadcrumbBuffer.subscribe(() => this.syncContextIndicator());

    this.onKeyDownHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && this.isOpen && !this.config.inline) {
        this.close();
        this.shadow?.querySelector<HTMLButtonElement>('.pb-launcher')?.focus();
      }
    };
    window.addEventListener('keydown', this.onKeyDownHandler);

    this.onOnlineHandler = () => {
      void this.flushOfflineQueue();
    };
    window.addEventListener('online', this.onOnlineHandler);

    if (this.config.inline) {
      this.open();
    }

    if (this.getOfflineQueueCount() > 0 && navigator.onLine !== false) {
      void this.flushOfflineQueue();
    }

    if (this.config.remoteConfig !== false) {
      void this.loadRemoteConfig();
    }
  }

  private renderContents(root: HTMLElement): void {
    const loc = this.config.locale || 'en';
    const t = I18N[loc] || I18N.en;
    if (this.styleEl) {
      this.styleEl.textContent = buildWidgetStyles(
        this.config.accentColor || '#10b981',
        this.config.position || 'bottom-right',
        this.config.theme || 'light',
      );
    }

    const title = this.config.title || t.title;
    root.innerHTML = `
      <div class="pb-panel ${this.isOpen ? 'pb-open' : ''}" role="dialog" aria-modal="true" aria-label="${title}">
        <div class="pb-header">
          <div>
            <div class="pb-title" data-title>${title}</div>
            <div class="pb-sub">${t.sub}</div>
          </div>
          <button type="button" class="pb-close" aria-label="Close">&times;</button>
        </div>
        <form class="pb-body">
          <div class="pb-cats">
            ${CAT_IDS.map(
              (id) =>
                `<button type="button" class="pb-cat ${id === this.selectedCategory ? 'pb-active' : ''}" aria-pressed="${id === this.selectedCategory}" data-cat="${id}">${t.cats[id]}</button>`,
            ).join('')}
          </div>
          <textarea class="pb-textarea" name="text" required minlength="3" maxlength="4000" placeholder="${t.placeholder}"></textarea>
          <div class="pb-rating-row">
            <span class="pb-label">${t.experience}</span>
            <div class="pb-stars">
              ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="pb-star ${n <= this.selectedRating ? 'pb-active' : ''}" aria-pressed="${n <= this.selectedRating}" data-rate="${n}">${n}</button>`).join('')}
            </div>
          </div>
          <input class="pb-input" type="email" name="email" value="${this.identity?.email || ''}" placeholder="${t.emailPh}" />
          <label class="pb-context-pill" data-ctx-pill>
            <span data-ctx-label>${t.ctxBase}</span>
            <input type="checkbox" ${this.includeContext ? 'checked' : ''} data-ctx-toggle />
          </label>
          <div class="pb-msg" role="status" aria-live="polite" data-msg></div>
          <button type="submit" class="pb-submit">${t.submit}</button>
          <div class="pb-footer">
            <span>Shadow DOM + PII Shield</span>
            <span>${this.config.appVersion ? `v: ${this.config.appVersion}` : 'SDK v2'}</span>
          </div>
        </form>
      </div>
      <button type="button" class="pb-launcher" aria-expanded="${this.isOpen}">
        <span class="pb-dot"></span>
        <span>${t.launcher}</span>
        <span class="pb-badge" data-err-badge style="display:none">0</span>
      </button>
    `;
  }

  private async loadRemoteConfig(): Promise<void> {
    try {
      const base = this.config.apiUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/v1/sdk/config/${encodeURIComponent(this.config.projectKey)}`);
      if (!res.ok) return;
      const body = (await res.json()) as {
        config?: {
          theme?: WidgetTheme;
          accentColor?: string;
          position?: 'bottom-right' | 'bottom-left';
          locale?: WidgetLocale;
          title?: string;
        };
      };
      if (!body.config || !this.shadow) return;
      let changed = false;
      if (!this.config.theme && body.config.theme) {
        this.config.theme = body.config.theme;
        changed = true;
      }
      if (!this.config.accentColor && body.config.accentColor) {
        this.config.accentColor = body.config.accentColor;
        changed = true;
      }
      if (!this.config.position && body.config.position) {
        this.config.position = body.config.position;
        changed = true;
      }
      if (!this.config.locale && body.config.locale) {
        this.config.locale = body.config.locale;
        changed = true;
      }
      if (!this.config.title && body.config.title) {
        this.config.title = body.config.title;
        changed = true;
      }
      if (changed) {
        const root = this.shadow.querySelector<HTMLElement>('.pb-root');
        if (root) {
          this.renderContents(root);
          this.bindEvents();
          this.syncContextIndicator();
        }
      }
    } catch {
      // Fail silently — local defaults keep widget working offline
    }
  }

  private bindEvents(): void {
    if (!this.shadow) return;
    const launcher = this.shadow.querySelector<HTMLButtonElement>('.pb-launcher');
    const closeBtn = this.shadow.querySelector<HTMLButtonElement>('.pb-close');
    const form = this.shadow.querySelector<HTMLFormElement>('form.pb-body');
    const ctxToggle = this.shadow.querySelector<HTMLInputElement>('[data-ctx-toggle]');

    launcher?.addEventListener('click', () => (this.isOpen ? this.close() : this.open()));
    closeBtn?.addEventListener('click', () => this.close());
    ctxToggle?.addEventListener('change', () => {
      this.includeContext = Boolean(ctxToggle.checked);
    });

    this.shadow.querySelectorAll<HTMLButtonElement>('.pb-cat').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedCategory = btn.dataset.cat || 'bug';
        this.shadow?.querySelectorAll<HTMLButtonElement>('.pb-cat').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('pb-active', active);
          b.setAttribute('aria-pressed', String(active));
        });
      });
    });

    this.shadow.querySelectorAll<HTMLButtonElement>('.pb-star').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.dataset.rate || 0);
        this.selectedRating = this.selectedRating === val ? 0 : val;
        this.shadow?.querySelectorAll<HTMLButtonElement>('.pb-star').forEach((b) => {
          const active = Number(b.dataset.rate) <= this.selectedRating;
          b.classList.toggle('pb-active', active);
          b.setAttribute('aria-pressed', String(active));
        });
      });
    });

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.handleSubmit(form);
    });
  }

  private syncContextIndicator(): void {
    if (!this.shadow) return;
    const errCount = this.errorBuffer.getAll().length;
    const crumbCount = this.breadcrumbBuffer.getAll().length;
    const badge = this.shadow.querySelector<HTMLElement>('[data-err-badge]');
    const pill = this.shadow.querySelector<HTMLElement>('[data-ctx-pill]');
    const label = this.shadow.querySelector<HTMLElement>('[data-ctx-label]');

    if (badge) {
      badge.textContent = String(errCount);
      badge.style.display = errCount > 0 ? 'inline-block' : 'none';
    }
    if (pill) {
      pill.classList.toggle('pb-has-err', errCount > 0);
    }
    if (label) {
      const t = I18N[this.config.locale || 'en'] || I18N.en;
      if (errCount > 0 || crumbCount > 0) {
        label.textContent = `Context: ${errCount} err · ${crumbCount} trail${crumbCount === 1 ? '' : 's'}`;
      } else {
        label.textContent = t.ctxBase;
      }
    }
  }

  private async handleSubmit(form: HTMLFormElement): Promise<void> {
    if (!this.shadow) return;
    const t = I18N[this.config.locale || 'en'] || I18N.en;
    const textEl = form.querySelector<HTMLTextAreaElement>('textarea[name="text"]');
    const emailEl = form.querySelector<HTMLInputElement>('input[name="email"]');
    const submitBtn = form.querySelector<HTMLButtonElement>('.pb-submit');
    const msgEl = form.querySelector<HTMLElement>('[data-msg]');

    const rawText = (textEl?.value || '').trim();
    if (rawText.length < 3) return;

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = t.sending;
    }
    if (msgEl) {
      msgEl.className = 'pb-msg';
      msgEl.textContent = '';
    }

    const doScrub = this.config.scrubPii !== false;
    const scrubbedText = doScrub ? scrubClientPii(rawText) : { text: rawText, redacted: false };
    let clientRedacted = scrubbedText.redacted;

    const errors: CapturedError[] = this.includeContext
      ? this.errorBuffer.getAll().map((e) => {
          if (!doScrub) return e;
          const s = scrubClientPii(e.message);
          if (s.redacted) clientRedacted = true;
          return { ...e, message: s.text };
        })
      : [];

    const breadcrumbs: CapturedBreadcrumb[] =
      this.includeContext && this.config.captureBreadcrumbs !== false
        ? this.breadcrumbBuffer.getAll().map((b) => {
            if (!doScrub) return b;
            const s = scrubClientPii(b.message);
            if (s.redacted) clientRedacted = true;
            return { ...b, message: s.text };
          })
        : [];

    const endUserId = this.identity?.id || this.identity?.userId;
    const endUser = endUserId
      ? {
          id: endUserId,
          email: this.identity?.email || emailEl?.value.trim() || undefined,
          plan: this.identity?.plan || 'free',
          traits: this.identity?.traits,
        }
      : undefined;

    const payload: Record<string, unknown> = {
      projectKey: this.config.projectKey,
      text: scrubbedText.text,
      hintCategory: this.selectedCategory,
      rating: this.selectedRating > 0 ? this.selectedRating : undefined,
      email: emailEl?.value.trim() || this.identity?.email || undefined,
      idempotencyKey: this.pendingIdempotencyKey,
      endUser,
      context: this.includeContext
        ? {
            url: window.location.href,
            pathname: window.location.pathname,
            userAgent: navigator.userAgent,
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            locale: navigator.language,
            appVersion: this.config.appVersion,
            consoleErrors: errors,
            breadcrumbs,
          }
        : undefined,
    };

    try {
      const baseUrl = this.config.apiUrl.replace(/\/$/, '');
      const res = await fetch(`${baseUrl}/v1/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.status >= 500) {
        throw new Error(`RETRYABLE_${res.status}`);
      }

      const data = (await res.json().catch(() => ({}))) as {
        feedbackId?: string;
        status?: string;
        piiRedacted?: boolean;
        error?: string;
      };
      if (!res.ok) {
        if (msgEl) {
          msgEl.className = 'pb-msg pb-err';
          msgEl.textContent = data.error || `HTTP ${res.status}`;
        }
        return;
      }

      if (msgEl) {
        msgEl.className = 'pb-msg pb-ok';
        msgEl.textContent = t.sent;
      }
      if (textEl) textEl.value = '';
      this.pendingIdempotencyKey = makeIdempotencyKey();
      this.config.onSubmitted?.({
        feedbackId: data.feedbackId || '',
        status: data.status || 'queued',
        piiRedacted: Boolean(data.piiRedacted || clientRedacted),
      });
    } catch {
      this.offlineQueue.enqueue(this.config.projectKey, payload);
      if (msgEl) {
        msgEl.className = 'pb-msg pb-warn';
        msgEl.textContent = t.offline;
      }
      if (textEl) textEl.value = '';
      this.pendingIdempotencyKey = makeIdempotencyKey();
      this.config.onSubmitted?.({
        feedbackId: '',
        status: 'offline_queued',
        offlineQueued: true,
        piiRedacted: clientRedacted,
      });
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = t.submit;
      }
    }
  }

  open(): void {
    this.isOpen = true;
    this.shadow?.querySelector('.pb-panel')?.classList.add('pb-open');
    this.shadow?.querySelector('.pb-launcher')?.setAttribute('aria-expanded', 'true');
    if (!this.config.inline) {
      this.shadow?.querySelector<HTMLTextAreaElement>('textarea[name="text"]')?.focus();
    }
  }

  close(): void {
    this.isOpen = false;
    this.shadow?.querySelector('.pb-panel')?.classList.remove('pb-open');
    this.shadow?.querySelector('.pb-launcher')?.setAttribute('aria-expanded', 'false');
  }

  destroy(): void {
    this.unsubscribeErrors?.();
    this.unsubscribeCrumbs?.();
    if (this.onKeyDownHandler) window.removeEventListener('keydown', this.onKeyDownHandler);
    if (this.onOnlineHandler) window.removeEventListener('online', this.onOnlineHandler);
    this.hostEl?.remove();
    this.hostEl = null;
    this.shadow = null;
    this.styleEl = null;
  }
}

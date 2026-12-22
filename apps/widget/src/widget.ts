import { ErrorRingBuffer, type CapturedError } from './error-capture.js';
import { buildWidgetStyles } from './styles.js';

export interface PulseBoxConfig {
  projectKey: string;
  apiUrl: string;
  appVersion?: string;
  position?: 'bottom-right' | 'bottom-left';
  accentColor?: string;
  inline?: boolean;
  target?: HTMLElement | null;
  onSubmitted?: (payload: { feedbackId: string; status: string }) => void;
}

const CATEGORIES = [
  { id: 'bug', label: 'Bug' },
  { id: 'feature', label: 'Feature' },
  { id: 'ux', label: 'UX' },
  { id: 'praise', label: 'Praise' },
] as const;

function makeIdempotencyKey(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `pb_${Date.now().toString(36)}_${rand}`;
}

export class PulseBoxWidget {
  private hostEl: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private config: PulseBoxConfig;
  private errorBuffer: ErrorRingBuffer;
  private unsubscribeErrors: (() => void) | null = null;
  private isOpen = false;
  private selectedCategory: string = 'bug';
  private selectedRating = 0;
  private includeContext = true;
  private pendingIdempotencyKey = makeIdempotencyKey();

  constructor(config: PulseBoxConfig, errorBuffer: ErrorRingBuffer) {
    this.config = config;
    this.errorBuffer = errorBuffer;
  }

  mount(): void {
    if (this.hostEl) return;
    const host = document.createElement('div');
    host.setAttribute('data-pulsebox-host', 'true');
    const shadow = host.attachShadow({ mode: 'open' });
    this.hostEl = host;
    this.shadow = shadow;

    const style = document.createElement('style');
    style.textContent = buildWidgetStyles(
      this.config.accentColor || '#10b981',
      this.config.position || 'bottom-right',
    );

    const root = document.createElement('div');
    root.className = this.config.inline ? 'pb-root pb-inline' : 'pb-root';
    root.innerHTML = `
      <div class="pb-panel" role="dialog" aria-label="Send feedback">
        <div class="pb-header">
          <div>
            <div class="pb-title">Send Feedback</div>
            <div class="pb-sub">Powered by PulseBox AI Triage</div>
          </div>
          <button type="button" class="pb-close" aria-label="Close">&times;</button>
        </div>
        <form class="pb-body">
          <div class="pb-cats">
            ${CATEGORIES.map(
              (c) =>
                `<button type="button" class="pb-cat ${c.id === 'bug' ? 'pb-active' : ''}" data-cat="${c.id}">${c.label}</button>`,
            ).join('')}
          </div>
          <textarea class="pb-textarea" name="text" required minlength="3" maxlength="4000" placeholder="Describe an issue, friction point, or feature idea..."></textarea>
          <div class="pb-rating-row">
            <span class="pb-label">Experience (optional)</span>
            <div class="pb-stars">
              ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="pb-star" data-rate="${n}">${n}</button>`).join('')}
            </div>
          </div>
          <input class="pb-input" type="email" name="email" placeholder="Email for follow-up (optional)" />
          <label class="pb-context-pill" data-ctx-pill>
            <span data-ctx-label>Auto-attach URL &amp; runtime errors (0)</span>
            <input type="checkbox" checked data-ctx-toggle />
          </label>
          <div class="pb-msg" data-msg></div>
          <button type="submit" class="pb-submit">Submit Feedback</button>
          <div class="pb-footer">
            <span>Shadow DOM isolated</span>
            <span>${this.config.appVersion ? `v: ${this.config.appVersion}` : 'live SDK'}</span>
          </div>
        </form>
      </div>
      <button type="button" class="pb-launcher" aria-expanded="false">
        <span class="pb-dot"></span>
        <span>Feedback</span>
        <span class="pb-badge" data-err-badge style="display:none">0</span>
      </button>
    `;

    shadow.appendChild(style);
    shadow.appendChild(root);

    const mountTarget = this.config.target || document.body;
    mountTarget.appendChild(host);

    this.bindEvents();
    this.syncErrorIndicator();
    this.unsubscribeErrors = this.errorBuffer.subscribe(() => this.syncErrorIndicator());
    if (this.config.inline) {
      this.open();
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
        this.shadow?.querySelectorAll('.pb-cat').forEach((b) => b.classList.remove('pb-active'));
        btn.classList.add('pb-active');
      });
    });

    this.shadow.querySelectorAll<HTMLButtonElement>('.pb-star').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.dataset.rate || 0);
        this.selectedRating = this.selectedRating === val ? 0 : val;
        this.shadow?.querySelectorAll<HTMLButtonElement>('.pb-star').forEach((b) => {
          b.classList.toggle('pb-active', Number(b.dataset.rate) <= this.selectedRating);
        });
      });
    });

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.handleSubmit(form);
    });
  }

  private syncErrorIndicator(): void {
    if (!this.shadow) return;
    const count = this.errorBuffer.getAll().length;
    const badge = this.shadow.querySelector<HTMLElement>('[data-err-badge]');
    const pill = this.shadow.querySelector<HTMLElement>('[data-ctx-pill]');
    const label = this.shadow.querySelector<HTMLElement>('[data-ctx-label]');

    if (badge) {
      badge.textContent = String(count);
      badge.style.display = count > 0 ? 'inline-block' : 'none';
    }
    if (pill) {
      pill.classList.toggle('pb-has-err', count > 0);
    }
    if (label) {
      label.textContent =
        count > 0
          ? `Attach URL + ${count} captured runtime error${count > 1 ? 's' : ''}`
          : 'Auto-attach URL & runtime context';
    }
  }

  private async handleSubmit(form: HTMLFormElement): Promise<void> {
    if (!this.shadow) return;
    const textEl = form.querySelector<HTMLTextAreaElement>('textarea[name="text"]');
    const emailEl = form.querySelector<HTMLInputElement>('input[name="email"]');
    const submitBtn = form.querySelector<HTMLButtonElement>('.pb-submit');
    const msgEl = form.querySelector<HTMLElement>('[data-msg]');

    const text = (textEl?.value || '').trim();
    if (text.length < 3) return;

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Sending...';
    }
    if (msgEl) {
      msgEl.className = 'pb-msg';
      msgEl.textContent = '';
    }

    const errors: CapturedError[] = this.includeContext ? this.errorBuffer.getAll() : [];
    const payload = {
      projectKey: this.config.projectKey,
      text,
      hintCategory: this.selectedCategory,
      rating: this.selectedRating > 0 ? this.selectedRating : undefined,
      email: emailEl?.value.trim() || undefined,
      idempotencyKey: this.pendingIdempotencyKey,
      context: this.includeContext
        ? {
            url: window.location.href,
            pathname: window.location.pathname,
            userAgent: navigator.userAgent,
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            locale: navigator.language,
            appVersion: this.config.appVersion,
            consoleErrors: errors,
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
      const data = (await res.json().catch(() => ({}))) as {
        feedbackId?: string;
        status?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (msgEl) {
        msgEl.className = 'pb-msg pb-ok';
        msgEl.textContent = 'Feedback queued for AI clustering. Thank you!';
      }
      if (textEl) textEl.value = '';
      this.pendingIdempotencyKey = makeIdempotencyKey();
      this.config.onSubmitted?.({
        feedbackId: data.feedbackId || '',
        status: data.status || 'queued',
      });
    } catch (err) {
      if (msgEl) {
        msgEl.className = 'pb-msg pb-err';
        msgEl.textContent = `Could not submit: ${err instanceof Error ? err.message : 'Network error'}`;
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit Feedback';
      }
    }
  }

  open(): void {
    this.isOpen = true;
    this.shadow?.querySelector('.pb-panel')?.classList.add('pb-open');
    this.shadow?.querySelector('.pb-launcher')?.setAttribute('aria-expanded', 'true');
  }

  close(): void {
    this.isOpen = false;
    this.shadow?.querySelector('.pb-panel')?.classList.remove('pb-open');
    this.shadow?.querySelector('.pb-launcher')?.setAttribute('aria-expanded', 'false');
  }

  destroy(): void {
    this.unsubscribeErrors?.();
    this.hostEl?.remove();
    this.hostEl = null;
    this.shadow = null;
  }
}

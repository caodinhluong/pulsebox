export interface CapturedBreadcrumb {
  type: 'click' | 'navigation' | 'fetch' | 'custom';
  message: string;
  status?: number;
  durationMs?: number;
  timestamp: string;
}

export class BreadcrumbBuffer {
  private entries: CapturedBreadcrumb[] = [];
  private readonly capacity: number;
  private attached = false;
  private listeners = new Set<() => void>();
  private origFetch: typeof fetch | null = null;
  private origPushState: History['pushState'] | null = null;
  private onClickHandler: ((e: MouseEvent) => void) | null = null;
  private onPopStateHandler: (() => void) | null = null;
  private ignoreBase = '';

  constructor(capacity = 10) {
    this.capacity = capacity;
  }

  push(entry: CapturedBreadcrumb): void {
    this.entries.push({
      ...entry,
      message: entry.message.slice(0, 280),
    });
    if (this.entries.length > this.capacity) {
      this.entries.shift();
    }
    for (const fn of this.listeners) fn();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getAll(): CapturedBreadcrumb[] {
    return [...this.entries];
  }

  clear(): void {
    this.entries = [];
    for (const fn of this.listeners) fn();
  }

  attach(win: Window = window, ignoreApiBase = ''): void {
    this.ignoreBase = ignoreApiBase.replace(/\/$/, '');
    if (this.attached) return;
    this.attached = true;

    // 1. Intercept failed fetch calls (>= 400 or network error), never logging headers/body
    if (typeof win.fetch === 'function') {
      const nativeFetch = win.fetch.bind(win);
      this.origFetch = win.fetch;
      win.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const rawUrl =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const method = (init?.method || (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
        const isPulseBoxCall =
          (this.ignoreBase && rawUrl.startsWith(this.ignoreBase)) ||
          rawUrl.includes('/v1/ingest') ||
          rawUrl.includes('/v1/sdk/config');

        const started = Date.now();
        try {
          const res = await nativeFetch(input, init);
          if (!isPulseBoxCall && res.status >= 400) {
            const path = this.safePathname(rawUrl, win);
            this.push({
              type: 'fetch',
              message: `${method} ${path} -> ${res.status}`,
              status: res.status,
              durationMs: Date.now() - started,
              timestamp: new Date().toISOString(),
            });
          }
          return res;
        } catch (err) {
          if (!isPulseBoxCall) {
            const path = this.safePathname(rawUrl, win);
            this.push({
              type: 'fetch',
              message: `${method} ${path} -> network error`,
              durationMs: Date.now() - started,
              timestamp: new Date().toISOString(),
            });
          }
          throw err;
        }
      }) as typeof fetch;
    }

    // 2. Capture user clicks on interactive controls outside the widget host
    this.onClickHandler = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.closest?.('[data-pulsebox-host]')) return;
      const el = target.closest?.('button, a, [role="button"]') as HTMLElement | null;
      if (!el) return;
      const label = (
        el.getAttribute('aria-label') ||
        el.textContent ||
        el.id ||
        el.tagName
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);
      if (label) {
        this.push({
          type: 'click',
          message: `Clicked ${el.tagName.toLowerCase()} "${label}"`,
          timestamp: new Date().toISOString(),
        });
      }
    };
    win.document?.addEventListener('click', this.onClickHandler, true);

    // 3. Capture SPA navigation (history.pushState + popstate)
    if (win.history && typeof win.history.pushState === 'function') {
      this.origPushState = win.history.pushState;
      const origPush = win.history.pushState.bind(win.history);
      win.history.pushState = ((data: unknown, unused: string, url?: string | URL | null) => {
        origPush(data, unused, url);
        this.push({
          type: 'navigation',
          message: `Navigated to ${win.location?.pathname || String(url || '/')}`,
          timestamp: new Date().toISOString(),
        });
      }) as History['pushState'];
    }

    this.onPopStateHandler = () => {
      this.push({
        type: 'navigation',
        message: `Navigated to ${win.location?.pathname || '/'}`,
        timestamp: new Date().toISOString(),
      });
    };
    win.addEventListener('popstate', this.onPopStateHandler);
  }

  detach(win: Window = window): void {
    if (!this.attached) return;
    this.attached = false;
    if (this.origFetch) {
      win.fetch = this.origFetch;
      this.origFetch = null;
    }
    if (this.origPushState && win.history) {
      win.history.pushState = this.origPushState;
      this.origPushState = null;
    }
    if (this.onClickHandler) {
      win.document?.removeEventListener('click', this.onClickHandler, true);
      this.onClickHandler = null;
    }
    if (this.onPopStateHandler) {
      win.removeEventListener('popstate', this.onPopStateHandler);
      this.onPopStateHandler = null;
    }
  }

  private safePathname(rawUrl: string, win: Window): string {
    try {
      const u = new URL(rawUrl, win.location?.href || 'http://localhost');
      return u.pathname;
    } catch {
      return rawUrl.slice(0, 120);
    }
  }
}

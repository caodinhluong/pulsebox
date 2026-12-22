export interface CapturedError {
  message: string;
  source?: string;
  line?: number;
  column?: number;
  timestamp: string;
  type: 'error' | 'unhandledrejection' | 'console.error';
}

export class ErrorRingBuffer {
  private entries: CapturedError[] = [];
  private readonly capacity: number;
  private attached = false;
  private origConsoleError: ((...args: unknown[]) => void) | null = null;
  private onErrorHandler: ((e: ErrorEvent) => void) | null = null;
  private onRejectionHandler: ((e: PromiseRejectionEvent) => void) | null = null;
  private listeners = new Set<() => void>();

  constructor(capacity = 5) {
    this.capacity = capacity;
  }

  push(entry: CapturedError): void {
    this.entries.push({
      ...entry,
      message: entry.message.slice(0, 600),
      source: entry.source?.slice(0, 300),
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

  getAll(): CapturedError[] {
    return [...this.entries];
  }

  clear(): void {
    this.entries = [];
    for (const fn of this.listeners) fn();
  }

  attach(win: Window = window): void {
    if (this.attached) return;
    this.attached = true;

    this.onErrorHandler = (ev: ErrorEvent) => {
      this.push({
        type: 'error',
        message: ev.message || String(ev.error || 'Uncaught script error'),
        source: ev.filename || undefined,
        line: ev.lineno || undefined,
        column: ev.colno || undefined,
        timestamp: new Date().toISOString(),
      });
    };

    this.onRejectionHandler = (ev: PromiseRejectionEvent) => {
      const reason = ev.reason;
      const message =
        reason instanceof Error
          ? `${reason.name}: ${reason.message}`
          : typeof reason === 'string'
            ? reason
            : 'Unhandled promise rejection';
      this.push({
        type: 'unhandledrejection',
        message,
        timestamp: new Date().toISOString(),
      });
    };

    win.addEventListener('error', this.onErrorHandler);
    win.addEventListener('unhandledrejection', this.onRejectionHandler);

    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      this.origConsoleError = console.error.bind(console);
      console.error = (...args: unknown[]) => {
        try {
          const msg = args
            .map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a)))
            .join(' ');
          if (!msg.startsWith('[PulseBox]')) {
            this.push({
              type: 'console.error',
              message: msg,
              timestamp: new Date().toISOString(),
            });
          }
        } catch {
          // Never break host logging
        }
        this.origConsoleError?.(...args);
      };
    }
  }

  detach(win: Window = window): void {
    if (!this.attached) return;
    this.attached = false;
    if (this.onErrorHandler) win.removeEventListener('error', this.onErrorHandler);
    if (this.onRejectionHandler) {
      win.removeEventListener('unhandledrejection', this.onRejectionHandler);
    }
    if (this.origConsoleError) {
      console.error = this.origConsoleError;
      this.origConsoleError = null;
    }
  }
}

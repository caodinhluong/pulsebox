import { BreadcrumbBuffer, type CapturedBreadcrumb } from './breadcrumbs.js';
import { scrubClientPii, luhnCheck } from './client-pii.js';
import { ErrorRingBuffer, type CapturedError } from './error-capture.js';
import { OfflineQueue } from './offline-queue.js';
import {
  PulseBoxWidget,
  type PulseBoxConfig,
  type PulseBoxIdentity,
  type WidgetLocale,
} from './widget.js';
import type { WidgetTheme } from './styles.js';

const sharedErrorBuffer = new ErrorRingBuffer(5);
const sharedBreadcrumbs = new BreadcrumbBuffer(10);
const sharedOfflineQueue = new OfflineQueue();
let activeWidget: PulseBoxWidget | null = null;
let pendingIdentity: PulseBoxIdentity | null = null;

export interface PulseBoxGlobal {
  init(config: PulseBoxConfig): void;
  open(): void;
  close(): void;
  destroy(): void;
  identify(identity: PulseBoxIdentity | null): void;
  trackBreadcrumb(type: CapturedBreadcrumb['type'], message: string, status?: number): void;
  getBreadcrumbs(): CapturedBreadcrumb[];
  clearBreadcrumbs(): void;
  flushOfflineQueue(): Promise<{ flushed: number; remaining: number }>;
  getOfflineQueueCount(): number;
  getCapturedErrors(): CapturedError[];
  clearCapturedErrors(): void;
  recordError(message: string, source?: string): void;
}

const api: PulseBoxGlobal = {
  init(config: PulseBoxConfig) {
    if (activeWidget) {
      activeWidget.destroy();
    }
    sharedErrorBuffer.attach(window);
    if (config.captureBreadcrumbs !== false) {
      sharedBreadcrumbs.attach(window, config.apiUrl);
    }
    activeWidget = new PulseBoxWidget(
      config,
      sharedErrorBuffer,
      sharedBreadcrumbs,
      sharedOfflineQueue,
    );
    if (pendingIdentity) {
      activeWidget.identify(pendingIdentity);
    }
    activeWidget.mount();
  },
  open() {
    activeWidget?.open();
  },
  close() {
    activeWidget?.close();
  },
  destroy() {
    activeWidget?.destroy();
    activeWidget = null;
    sharedBreadcrumbs.detach(window);
  },
  identify(identity: PulseBoxIdentity | null) {
    pendingIdentity = identity;
    activeWidget?.identify(identity);
  },
  trackBreadcrumb(type: CapturedBreadcrumb['type'], message: string, status?: number) {
    sharedBreadcrumbs.push({
      type,
      message,
      status,
      timestamp: new Date().toISOString(),
    });
  },
  getBreadcrumbs() {
    return sharedBreadcrumbs.getAll();
  },
  clearBreadcrumbs() {
    sharedBreadcrumbs.clear();
  },
  async flushOfflineQueue() {
    if (!activeWidget) return { flushed: 0, remaining: sharedOfflineQueue.size() };
    return activeWidget.flushOfflineQueue();
  },
  getOfflineQueueCount() {
    return activeWidget ? activeWidget.getOfflineQueueCount() : sharedOfflineQueue.size();
  },
  getCapturedErrors() {
    return sharedErrorBuffer.getAll();
  },
  clearCapturedErrors() {
    sharedErrorBuffer.clear();
  },
  recordError(message: string, source?: string) {
    sharedErrorBuffer.push({
      type: 'error',
      message,
      source,
      timestamp: new Date().toISOString(),
    });
  },
};

function autoBootFromScriptTag(): void {
  if (typeof document === 'undefined') return;
  const script =
    (document.currentScript as HTMLScriptElement | null) ||
    document.querySelector<HTMLScriptElement>('script[data-project-key]');
  if (!script) return;
  const projectKey = script.getAttribute('data-project-key');
  if (!projectKey) return;

  const inferredOrigin = (() => {
    try {
      return script.src ? new URL(script.src).origin : window.location.origin;
    } catch {
      return window.location.origin;
    }
  })();

  const boot = () => {
    const pos = script.getAttribute('data-position');
    const theme = script.getAttribute('data-theme') as WidgetTheme | null;
    const locale = script.getAttribute('data-locale') as WidgetLocale | null;
    api.init({
      projectKey,
      apiUrl: script.getAttribute('data-api-url') || inferredOrigin,
      appVersion: script.getAttribute('data-app-version') || undefined,
      position: pos === 'bottom-left' || pos === 'bottom-right' ? pos : undefined,
      accentColor: script.getAttribute('data-accent') || undefined,
      theme: theme === 'dark' || theme === 'light' || theme === 'auto' ? theme : undefined,
      locale: locale === 'en' || locale === 'vi' ? locale : undefined,
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
}

if (typeof window !== 'undefined') {
  (window as unknown as { PulseBox: PulseBoxGlobal }).PulseBox = api;
  autoBootFromScriptTag();
}

export const init = api.init;
export const open = api.open;
export const close = api.close;
export const destroy = api.destroy;
export const identify = api.identify;
export const trackBreadcrumb = api.trackBreadcrumb;
export const getBreadcrumbs = api.getBreadcrumbs;
export const clearBreadcrumbs = api.clearBreadcrumbs;
export const flushOfflineQueue = api.flushOfflineQueue;
export const getOfflineQueueCount = api.getOfflineQueueCount;
export const getCapturedErrors = api.getCapturedErrors;
export const clearCapturedErrors = api.clearCapturedErrors;
export const recordError = api.recordError;
export {
  ErrorRingBuffer,
  BreadcrumbBuffer,
  OfflineQueue,
  PulseBoxWidget,
  scrubClientPii,
  luhnCheck,
};
export type {
  PulseBoxConfig,
  PulseBoxIdentity,
  CapturedError,
  CapturedBreadcrumb,
  WidgetTheme,
  WidgetLocale,
};

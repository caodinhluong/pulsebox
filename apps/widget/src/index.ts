import { ErrorRingBuffer, type CapturedError } from './error-capture.js';
import { PulseBoxWidget, type PulseBoxConfig } from './widget.js';

const sharedErrorBuffer = new ErrorRingBuffer(5);
let activeWidget: PulseBoxWidget | null = null;

export interface PulseBoxGlobal {
  init(config: PulseBoxConfig): void;
  open(): void;
  close(): void;
  destroy(): void;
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
    activeWidget = new PulseBoxWidget(config, sharedErrorBuffer);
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
    api.init({
      projectKey,
      apiUrl: script.getAttribute('data-api-url') || inferredOrigin,
      appVersion: script.getAttribute('data-app-version') || undefined,
      position:
        script.getAttribute('data-position') === 'bottom-left'
          ? 'bottom-left'
          : 'bottom-right',
      accentColor: script.getAttribute('data-accent') || undefined,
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
export const getCapturedErrors = api.getCapturedErrors;
export const clearCapturedErrors = api.clearCapturedErrors;
export const recordError = api.recordError;
export { ErrorRingBuffer, PulseBoxWidget };
export type { PulseBoxConfig, CapturedError };

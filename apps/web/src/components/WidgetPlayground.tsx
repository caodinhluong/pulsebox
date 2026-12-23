import { useEffect, useRef, useState } from 'react';
import { Bug, Check, Copy, Flame, Footprints, ShieldAlert, Terminal, Zap } from 'lucide-react';
import { API_BASE, api, type CustomerPlan, type ProjectItem } from '../lib/api.js';

interface Props {
  project: ProjectItem;
  onActivity: () => void;
}

declare global {
  interface Window {
    PulseBox?: {
      init: (cfg: Record<string, unknown>) => void;
      destroy: () => void;
      identify: (id: Record<string, unknown> | null) => void;
      trackBreadcrumb: (type: string, msg: string, status?: number) => void;
      recordError: (msg: string, src?: string) => void;
      getCapturedErrors: () => Array<{ message: string }>;
      getBreadcrumbs: () => Array<{ message: string }>;
    };
  }
}

export function WidgetPlayground({ project, onActivity }: Props) {
  const [snippet, setSnippet] = useState('');
  const [copied, setCopied] = useState(false);
  const [appVersion, setAppVersion] = useState('v2.4.0');
  const [plan, setPlan] = useState<CustomerPlan>('enterprise');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [locale, setLocale] = useState<'en' | 'vi'>('en');
  const [chaosCss, setChaosCss] = useState(false);
  const [simLog, setSimLog] = useState<string[]>([]);
  const [bursting, setBursting] = useState(false);
  const mountRef = useRef<HTMLDivElement | null>(null);

  const pushLog = (line: string) =>
    setSimLog((prev) => [`[${new Date().toLocaleTimeString()}] ${line}`, ...prev].slice(0, 10));

  useEffect(() => {
    api.getEmbedSnippet(project.id).then((res) => setSnippet(res.snippet));
  }, [project.id, project.publicKey]);

  // Dynamically load the REAL compiled <10KB IIFE widget SDK served from /sdk/pulsebox.js
  useEffect(() => {
    const apiUrl = API_BASE || window.location.origin;
    const sdkUrl = `${apiUrl}/sdk/pulsebox.js`;

    const mountWidget = () => {
      if (!window.PulseBox || !mountRef.current) return;
      window.PulseBox.identify({
        id: `demo_${plan}_01`,
        email: `${plan}@acme.io`,
        plan,
      });
      window.PulseBox.init({
        projectKey: project.publicKey,
        apiUrl,
        appVersion,
        theme,
        locale,
        inline: true,
        remoteConfig: false,
        target: mountRef.current,
        accentColor: '#10b981',
        onSubmitted: ({
          feedbackId,
          offlineQueued,
          piiRedacted,
        }: {
          feedbackId: string;
          offlineQueued?: boolean;
          piiRedacted?: boolean;
        }) => {
          pushLog(
            offlineQueued
              ? 'Offline queue stored payload in localStorage'
              : `Submitted ${feedbackId.slice(0, 8)}... (${plan} plan${piiRedacted ? ', PII scrubbed' : ''})`,
          );
          setTimeout(onActivity, 1200);
        },
      });
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[data-pb-playground-sdk="true"]`,
    );
    if (existingScript && window.PulseBox) {
      mountWidget();
    } else {
      const script = document.createElement('script');
      script.src = sdkUrl;
      script.async = true;
      script.dataset.pbPlaygroundSdk = 'true';
      script.onload = mountWidget;
      document.head.appendChild(script);
    }

    return () => {
      window.PulseBox?.destroy();
    };
  }, [project.publicKey, appVersion, plan, theme, locale]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const simulateRuntimeCrash = () => {
    const msg = `TypeError: Cannot read properties of undefined (reading 'paymentIntent') [${appVersion}]`;
    window.PulseBox?.recordError(msg, 'https://host-app.local/checkout.bundle.js');
    pushLog('Injected JS TypeError into ErrorRingBuffer');
  };

  const simulateFailedFetch = () => {
    window.PulseBox?.trackBreadcrumb('fetch', 'POST /api/checkout/confirm -> 500', 500);
    pushLog('Recorded failed fetch 500 breadcrumb into BreadcrumbBuffer');
  };

  const simulateSpikeBurst = async () => {
    setBursting(true);
    const reports = [
      'OAuth SSO login keeps crashing with 500 error after latest deploy',
      'Sign in with Google SSO fails and throws unauthorized 401 token error',
      'Cannot login via SSO password screen, keeps throwing auth exception',
    ];
    try {
      for (let i = 0; i < reports.length; i++) {
        const res = await api.ingestFeedback({
          projectKey: project.publicKey,
          text: reports[i],
          rating: 1,
          hintCategory: 'bug',
          idempotencyKey: `burst_${Date.now()}_${i}`,
          endUser: { id: `burst_user_${i}`, plan: i === 0 ? 'enterprise' : 'pro' },
          context: {
            url: 'https://sandbox.pulsebox.local/login',
            pathname: '/login',
            viewport: '1440x900',
            appVersion,
            consoleErrors: [
              {
                type: 'error',
                message: 'AuthError: Invalid OAuth callback state (HTTP 500)',
                source: 'auth-client.js',
                line: 88,
              },
            ],
            breadcrumbs: [
              {
                type: 'fetch',
                message: 'POST /oauth/callback -> 500',
                status: 500,
                durationMs: 410,
                timestamp: new Date().toISOString(),
              },
            ],
          },
        });
        pushLog(`Burst #${i + 1} queued (${res.feedbackId.slice(0, 8)})`);
      }
      pushLog('BullMQ worker clustering via pgvector & evaluating Z-score alert rules...');
      setTimeout(onActivity, 1800);
    } catch (err) {
      pushLog(`Burst error: ${err instanceof Error ? err.message : 'failed'}`);
    } finally {
      setBursting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {chaosCss && (
        <style>{`
          .pb-chaos-zone, .pb-chaos-zone *:not([data-pulsebox-host]) {
            font-family: "Comic Sans MS", cursive !important;
            color: #ff00ff !important;
            letter-spacing: 3px !important;
          }
          .pb-chaos-zone button {
            background: yellow !important;
            font-size: 28px !important;
            border: 4px dashed red !important;
          }
        `}</style>
      )}

      {/* Left: Embed snippet + Simulator controls */}
      <div className="lg:col-span-7 space-y-5">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">
                1-Line Embed Snippet (&lt;10KB Shadow DOM v2)
              </h3>
              <p className="text-xs text-slate-400">
                Includes Breadcrumbs, Client PII Scrubber, Offline Queue, i18n, and Theme Tokens.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3.5 font-mono text-xs text-emerald-300">
            {snippet || 'Loading embed snippet...'}
          </pre>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Zap className="h-4 w-4 text-amber-400" />
              Live SDK v2 &amp; Pipeline Simulator
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Test Shadow DOM CSS immunity, `identify()` B2B plan weighting, breadcrumbs, PII
              redaction, and live SSE updates.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Host Version</label>
              <select
                value={appVersion}
                onChange={(e) => setAppVersion(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-amber-300"
              >
                <option value="v2.4.0">v2.4.0</option>
                <option value="v2.3.0">v2.3.0</option>
                <option value="v2.5.0-rc1">v2.5.0-rc1</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">identify() Plan</label>
              <select
                value={plan}
                onChange={(e) => setPlan(e.target.value as CustomerPlan)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-violet-300"
              >
                <option value="enterprise">Enterprise</option>
                <option value="pro">Pro</option>
                <option value="free">Free</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Widget Theme</label>
              <select
                value={theme}
                onChange={(e) => setTheme(e.target.value as 'light' | 'dark')}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200"
              >
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Locale</label>
              <select
                value={locale}
                onChange={(e) => setLocale(e.target.value as 'en' | 'vi')}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200"
              >
                <option value="en">English</option>
                <option value="vi">Tiếng Việt</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={simulateRuntimeCrash}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
            >
              <Bug className="h-3.5 w-3.5" /> Inject JS Error
            </button>

            <button
              type="button"
              onClick={simulateFailedFetch}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
            >
              <Footprints className="h-3.5 w-3.5" /> Inject Fetch 500 Trail
            </button>

            <button
              type="button"
              onClick={() => setChaosCss((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold ${
                chaosCss
                  ? 'border-fuchsia-500 bg-fuchsia-500/25 text-fuchsia-200'
                  : 'border-slate-700 bg-slate-800 text-slate-200'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {chaosCss ? 'Hostile CSS: ON' : 'Toggle Hostile Host CSS'}
            </button>

            <button
              type="button"
              disabled={bursting}
              onClick={() => void simulateSpikeBurst()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
            >
              <Flame className="h-3.5 w-3.5" />
              {bursting ? 'Dispatching...' : '3-Report Spike Burst'}
            </button>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 mb-2">
              <Terminal className="h-3.5 w-3.5" /> Event Log
            </div>
            {simLog.length === 0 ? (
              <p className="font-mono text-[11px] text-slate-500">
                Try pasting a fake card number or Bearer token in the widget to test PII scrubbing!
              </p>
            ) : (
              <div className="space-y-1 font-mono text-[11px] text-emerald-300/90">
                {simLog.map((l, idx) => (
                  <div key={idx}>{l}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right: Live Hostile-CSS Sandbox mounting the real Shadow DOM Widget */}
      <div className="lg:col-span-5">
        <div
          className={`${chaosCss ? 'pb-chaos-zone' : ''} rounded-xl border border-dashed border-emerald-500/40 bg-slate-900/40 p-5 h-full flex flex-col justify-between gap-4`}
        >
          <div>
            <span className="inline-flex items-center rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
              LIVE SHADOW DOM SANDBOX
            </span>
            <h3 className="mt-2 text-sm font-semibold text-white">
              Simulated Host Page {chaosCss ? '(CHAOS CSS ACTIVE!)' : ''}
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Toggle Hostile CSS on the left — host text breaks, while the Shadow DOM widget stays
              pixel-perfect.
            </p>
          </div>

          <div ref={mountRef} className="flex justify-center py-2" />
        </div>
      </div>
    </div>
  );
}

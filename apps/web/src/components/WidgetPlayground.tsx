import { useEffect, useRef, useState } from 'react';
import { Bug, Check, Copy, Flame, Terminal, Zap } from 'lucide-react';
import { API_BASE, api, type ProjectItem } from '../lib/api.js';

interface Props {
  project: ProjectItem;
  onActivity: () => void;
}

declare global {
  interface Window {
    PulseBox?: {
      init: (cfg: Record<string, unknown>) => void;
      destroy: () => void;
      recordError: (msg: string, src?: string) => void;
      getCapturedErrors: () => Array<{ message: string }>;
    };
  }
}

export function WidgetPlayground({ project, onActivity }: Props) {
  const [snippet, setSnippet] = useState('');
  const [copied, setCopied] = useState(false);
  const [appVersion, setAppVersion] = useState('v2.4.0');
  const [simLog, setSimLog] = useState<string[]>([]);
  const [bursting, setBursting] = useState(false);
  const mountRef = useRef<HTMLDivElement | null>(null);

  const pushLog = (line: string) =>
    setSimLog((prev) => [`[${new Date().toLocaleTimeString()}] ${line}`, ...prev].slice(0, 8));

  useEffect(() => {
    api.getEmbedSnippet(project.id).then((res) => setSnippet(res.snippet));
  }, [project.id]);

  // Dynamically load the REAL compiled <10KB IIFE widget SDK served from /sdk/pulsebox.js
  useEffect(() => {
    const apiUrl = API_BASE || window.location.origin;
    const sdkUrl = `${apiUrl}/sdk/pulsebox.js`;

    const mountWidget = () => {
      if (!window.PulseBox || !mountRef.current) return;
      window.PulseBox.init({
        projectKey: project.publicKey,
        apiUrl,
        appVersion,
        inline: true,
        target: mountRef.current,
        accentColor: '#10b981',
        onSubmitted: ({ feedbackId }: { feedbackId: string }) => {
          pushLog(`Widget submitted feedback ${feedbackId.slice(0, 8)}... -> queued in BullMQ`);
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
  }, [project.publicKey, appVersion]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const simulateRuntimeCrash = () => {
    const msg = `TypeError: Cannot read properties of undefined (reading 'paymentIntent') [${appVersion}]`;
    window.PulseBox?.recordError(msg, 'https://host-app.local/checkout.bundle.js');
    pushLog(`Injected runtime error into Widget ErrorRingBuffer`);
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
          },
        });
        pushLog(`Burst #${i + 1} queued (${res.feedbackId.slice(0, 8)})`);
      }
      pushLog('Waiting for BullMQ worker to cluster via pgvector & run Z-score spike check...');
      setTimeout(onActivity, 1800);
    } catch (err) {
      pushLog(`Burst error: ${err instanceof Error ? err.message : 'failed'}`);
    } finally {
      setBursting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: Embed snippet + Simulator controls */}
      <div className="lg:col-span-7 space-y-5">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-white">1-Line Embed Snippet (&lt;10KB Shadow DOM)</h3>
              <p className="text-xs text-slate-400">
                Drop into any React, Vue, Next.js, or plain HTML page. Zero CSS bleed.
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
              Live Pipeline Simulator
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Test runtime error capture, Shadow DOM CSS immunity, BullMQ async clustering, and Z-score spike alerts end-to-end.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs text-slate-400">Simulated Host Version:</label>
            <select
              value={appVersion}
              onChange={(e) => setAppVersion(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-amber-300"
            >
              <option value="v2.4.0">v2.4.0 (Latest Release)</option>
              <option value="v2.3.0">v2.3.0</option>
              <option value="v2.5.0-rc1">v2.5.0-rc1</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={simulateRuntimeCrash}
              className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
            >
              <Bug className="h-3.5 w-3.5" />
              Trigger Simulated JS TypeError
            </button>

            <button
              type="button"
              disabled={bursting}
              onClick={() => void simulateSpikeBurst()}
              className="inline-flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
            >
              <Flame className="h-3.5 w-3.5" />
              {bursting ? 'Dispatching burst...' : 'Send 3-Report SSO Bug Burst (Trigger Spike)'}
            </button>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 mb-2">
              <Terminal className="h-3.5 w-3.5" /> Event Log
            </div>
            {simLog.length === 0 ? (
              <p className="font-mono text-[11px] text-slate-500">
                Submit via the live widget on the right or trigger a simulation above...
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
        <div className="hostile-sandbox-zone rounded-xl border border-dashed border-emerald-500/40 bg-slate-900/40 p-5 h-full flex flex-col justify-between gap-4">
          <div>
            <span className="inline-flex items-center rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
              LIVE SHADOW DOM SANDBOX
            </span>
            <h3 className="mt-2 text-sm font-semibold text-white">
              Simulated Host Page (with aggressive CSS)
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Notice the widget below renders from <code className="text-emerald-300">/sdk/pulsebox.js</code> inside an isolated ShadowRoot, unaffected by host page styles.
            </p>
          </div>

          <div ref={mountRef} className="flex justify-center py-2" />
        </div>
      </div>
    </div>
  );
}

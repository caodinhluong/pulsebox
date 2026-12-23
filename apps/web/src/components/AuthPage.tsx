import { useState } from 'react';
import { Activity, Lock, ShieldCheck, Sparkles, UserPlus } from 'lucide-react';
import { api, tokenStore, type AuthUser } from '../lib/api.js';

interface Props {
  onAuthenticated: (user: AuthUser) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Owner Demo',
    role: 'Full Admin & Key Rotation',
    email: 'admin@pulsebox.dev',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  {
    label: 'Engineer Demo',
    role: 'Triage, Split & Comment',
    email: 'member@pulsebox.dev',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  {
    label: 'Viewer Demo',
    role: 'Read-Only RBAC Guard',
    email: 'viewer@pulsebox.dev',
    badge: 'bg-slate-700/60 text-slate-300 border-slate-600',
  },
] as const;

export function AuthPage({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('admin@pulsebox.dev');
  const [password, setPassword] = useState('pulsebox123');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const performLogin = async (targetEmail: string, targetPassword: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.login({ email: targetEmail, password: targetPassword });
      tokenStore.set(res.accessToken, res.refreshToken);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'login') {
      await performLogin(email, password);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.register({ name: name.trim(), email, password });
      tokenStore.set(res.accessToken, res.refreshToken);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex items-center justify-center p-5">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400">
            <Activity className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">PulseBox v2.0</h1>
          <p className="text-xs text-slate-400">
            Feedback Intelligence · Hybrid RRF Search · Live SSE · RBAC
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 space-y-5 shadow-2xl">
          <div className="grid grid-cols-2 rounded-xl bg-slate-950 p-1 border border-slate-800">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                mode === 'login' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                mode === 'register'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@pulsebox.dev"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={mode === 'register' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {mode === 'login' ? <Lock className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
              {busy ? 'Authenticating...' : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          <div className="border-t border-slate-800 pt-4 space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              1-Click Seeded RBAC Demo Accounts
            </div>
            <div className="grid grid-cols-1 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  disabled={busy}
                  onClick={() => void performLogin(acc.email, 'pulsebox123')}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 text-left hover:border-slate-700 hover:bg-slate-900 transition-colors disabled:opacity-50"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-100">{acc.label}</div>
                    <div className="font-mono text-[11px] text-slate-400">{acc.email}</div>
                  </div>
                  <span className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${acc.badge}`}>
                    {acc.role}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="text-center">
          <a
            href="/p/shopflow-web"
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-emerald-300"
          >
            <Sparkles className="h-3.5 w-3.5" />
            View Public Roadmap Portal (/p/shopflow-web) &rarr;
          </a>
        </div>
      </div>
    </div>
  );
}

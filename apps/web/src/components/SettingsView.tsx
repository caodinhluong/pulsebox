import { useCallback, useEffect, useState } from 'react';
import { History, KeyRound, Palette, Shield, Trash2, UserPlus, Users } from 'lucide-react';
import {
  api,
  canRole,
  type AuditLogItem,
  type MemberRole,
  type ProjectItem,
  type ProjectMember,
  type WidgetRemoteConfig,
} from '../lib/api.js';

interface Props {
  project: ProjectItem;
  onProjectUpdated: () => void;
}

const DEFAULT_WIDGET_CFG: WidgetRemoteConfig = {
  theme: 'dark',
  accentColor: '#10b981',
  position: 'bottom-right',
  locale: 'en',
  title: 'Send Feedback',
  captureBreadcrumbs: true,
};

export function SettingsView({ project, onProjectUpdated }: Props) {
  const [name, setName] = useState(project.name);
  const [originsText, setOriginsText] = useState((project.allowedOrigins || ['*']).join(', '));
  const [publicRoadmap, setPublicRoadmap] = useState(Boolean(project.publicRoadmapEnabled));
  const [widgetCfg, setWidgetCfg] = useState<WidgetRemoteConfig>({
    ...DEFAULT_WIDGET_CFG,
    ...(project.widgetConfig || {}),
  });
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<MemberRole>('member');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const canAdmin = canRole(project.myRole, 'admin');
  const isOwner = canRole(project.myRole, 'owner');

  useEffect(() => {
    setName(project.name);
    setOriginsText((project.allowedOrigins || ['*']).join(', '));
    setPublicRoadmap(Boolean(project.publicRoadmapEnabled));
    setWidgetCfg({ ...DEFAULT_WIDGET_CFG, ...(project.widgetConfig || {}) });
  }, [project]);

  const loadMeta = useCallback(async () => {
    const [mRes, lRes] = await Promise.all([
      api.listMembers(project.id),
      api.listAuditLogs(project.id),
    ]);
    setMembers(mRes.members);
    setLogs(lRes.logs);
  }, [project.id]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdmin) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const allowedOrigins = originsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await api.updateProject(project.id, {
        name: name.trim(),
        allowedOrigins: allowedOrigins.length > 0 ? allowedOrigins : ['*'],
        publicRoadmapEnabled: publicRoadmap,
        widgetConfig: widgetCfg,
      });
      setNotice('Project & remote widget configuration saved.');
      onProjectUpdated();
      await loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRotateKey = async (rotateWebhookSecret: boolean) => {
    if (!isOwner) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.rotateKey(project.id, rotateWebhookSecret);
      setNotice(
        `Public key rotated! Previous key stays valid for ${res.graceHours}h grace window.`,
      );
      onProjectUpdated();
      await loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rotation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !inviteEmail.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.addMember(project.id, { email: inviteEmail.trim(), role: inviteRole });
      setInviteEmail('');
      setNotice('Member role updated.');
      await loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update member');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!isOwner) return;
    setError(null);
    try {
      await api.removeMember(project.id, userId);
      await loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove member');
    }
  };

  return (
    <div className="space-y-5">
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* General + Remote Widget Config */}
        <form
          onSubmit={(e) => void handleSaveGeneral(e)}
          className="lg:col-span-7 rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Palette className="h-4 w-4 text-emerald-400" />
            Project &amp; Remote Widget SDK Config
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Project Name</label>
              <input
                type="text"
                disabled={!canAdmin}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                CORS Allowed Origins (comma-separated)
              </label>
              <input
                type="text"
                disabled={!canAdmin}
                value={originsText}
                onChange={(e) => setOriginsText(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white disabled:opacity-50"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              disabled={!canAdmin}
              checked={publicRoadmap}
              onChange={(e) => setPublicRoadmap(e.target.checked)}
            />
            Enable Public Roadmap Portal at{' '}
            <a
              href={`/p/${project.slug}`}
              className="font-mono text-emerald-400 underline hover:text-emerald-300"
            >
              /p/{project.slug}
            </a>
          </label>

          <div className="border-t border-slate-800 pt-3 grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Remote Theme</label>
              <select
                disabled={!canAdmin}
                value={widgetCfg.theme}
                onChange={(e) =>
                  setWidgetCfg({
                    ...widgetCfg,
                    theme: e.target.value as WidgetRemoteConfig['theme'],
                  })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              >
                <option value="light">Light</option>
                <option value="dark">Dark</option>
                <option value="auto">Auto (OS)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Locale</label>
              <select
                disabled={!canAdmin}
                value={widgetCfg.locale}
                onChange={(e) =>
                  setWidgetCfg({
                    ...widgetCfg,
                    locale: e.target.value as WidgetRemoteConfig['locale'],
                  })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              >
                <option value="en">English (en)</option>
                <option value="vi">Tiếng Việt (vi)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Accent Color</label>
              <input
                type="color"
                disabled={!canAdmin}
                value={widgetCfg.accentColor}
                onChange={(e) => setWidgetCfg({ ...widgetCfg, accentColor: e.target.value })}
                className="h-8 w-full rounded-lg border border-slate-700 bg-slate-950 p-1"
              />
            </div>
          </div>

          {canAdmin && (
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              Save Settings
            </button>
          )}
        </form>

        {/* Zero-Downtime Key Rotation */}
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <KeyRound className="h-4 w-4 text-amber-400" />
            Zero-Downtime API Key Rotation
          </div>

          <div className="space-y-2 text-xs">
            <div>
              <span className="text-slate-400">Active Public Key:</span>
              <div className="mt-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-emerald-300 break-all">
                {project.publicKey}
              </div>
            </div>
            {project.previousPublicKey && (
              <div>
                <span className="text-slate-400">Previous Key (24h grace window):</span>
                <div className="mt-1 rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2 font-mono text-amber-300 break-all">
                  {project.previousPublicKey}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!isOwner || busy}
              onClick={() => void handleRotateKey(false)}
              className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
            >
              Rotate Public Key (24h Grace)
            </button>
            <button
              type="button"
              disabled={!isOwner || busy}
              onClick={() => void handleRotateKey(true)}
              className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-40"
            >
              Rotate Key + Webhook Secret
            </button>
          </div>
          {!isOwner && (
            <p className="text-[11px] text-slate-500">Only Project Owners can rotate credentials.</p>
          )}
        </div>
      </div>

      {/* Team Members RBAC + Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Users className="h-4 w-4 text-sky-400" />
            Team RBAC Members ({members.length})
          </div>
          <div className="space-y-2">
            {members.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <div className="font-semibold text-white">{m.name}</div>
                  <div className="font-mono text-[11px] text-slate-400">{m.email}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] uppercase text-emerald-300">
                    <Shield className="h-3 w-3" /> {m.role}
                  </span>
                  {isOwner && m.role !== 'owner' && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveMember(m.id)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-950 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {isOwner && (
            <form
              onSubmit={(e) => void handleInvite(e)}
              className="flex flex-wrap gap-2 pt-2 border-t border-slate-800"
            >
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="Existing user email..."
                className="flex-1 min-w-[160px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as MemberRole)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              >
                <option value="viewer">viewer</option>
                <option value="member">member</option>
                <option value="admin">admin</option>
                <option value="owner">owner</option>
              </select>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
              >
                <UserPlus className="h-3.5 w-3.5" /> Set Role
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <History className="h-4 w-4 text-violet-400" />
            Security &amp; Triage Audit Trail ({logs.length})
          </div>
          <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
            {logs.map((l) => (
              <div
                key={l.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-emerald-300">{l.action}</span>
                  <span className="text-[10px] text-slate-500">
                    {new Date(l.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">by {l.actorEmail}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

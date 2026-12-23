import { useCallback, useEffect, useState } from 'react';
import { Bell, Check, Copy, Plus, RefreshCw, Send, Trash2, Webhook } from 'lucide-react';
import {
  api,
  canRole,
  type AlertRuleItem,
  type ProjectItem,
  type WebhookDeliveryItem,
  type WebhookFormat,
} from '../lib/api.js';

interface Props {
  project: ProjectItem;
  onProjectUpdated: () => void;
}

export function WebhooksAlertsView({ project, onProjectUpdated }: Props) {
  const [rules, setRules] = useState<AlertRuleItem[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryItem[]>([]);
  const [webhookUrl, setWebhookUrl] = useState(project.webhookUrl || '');
  const [webhookFormat, setWebhookFormat] = useState<WebhookFormat>(
    project.webhookFormat || 'generic',
  );
  const [ruleName, setRuleName] = useState('');
  const [minEvents, setMinEvents] = useState(3);
  const [zThreshold, setZThreshold] = useState(2.0);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const canAdmin = canRole(project.myRole, 'admin');

  useEffect(() => {
    setWebhookUrl(project.webhookUrl || '');
    setWebhookFormat(project.webhookFormat || 'generic');
  }, [project.id, project.webhookUrl, project.webhookFormat]);

  const loadData = useCallback(async () => {
    const [rulesRes, delRes] = await Promise.all([
      api.listAlertRules(project.id),
      api.listWebhookDeliveries(project.id),
    ]);
    setRules(rulesRes.rules);
    setDeliveries(delRes.deliveries);
  }, [project.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdmin) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.updateProject(project.id, {
        webhookUrl: webhookUrl.trim() || null,
        webhookFormat,
      });
      setStatusMsg('Webhook configuration saved.');
      onProjectUpdated();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save webhook');
    } finally {
      setBusy(false);
    }
  };

  const handleTestPing = async () => {
    if (!canAdmin) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.sendTestWebhook(project.id);
      setStatusMsg(`Signed HMAC test ping queued (delivery ${res.deliveryId.slice(0, 8)}...).`);
      setTimeout(() => void loadData(), 1000);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to dispatch test ping');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdmin || !ruleName.trim()) return;
    setBusy(true);
    try {
      await api.createAlertRule(project.id, {
        name: ruleName.trim(),
        enabled: true,
        categories: ['bug', 'performance'],
        windowMinutes: 180,
        minEvents,
        zThreshold,
      });
      setRuleName('');
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRule = async (rule: AlertRuleItem) => {
    if (!canAdmin) return;
    await api.updateAlertRule(project.id, rule.id, { enabled: !rule.enabled });
    await loadData();
  };

  const handleDeleteRule = async (ruleId: string) => {
    if (!canAdmin) return;
    await api.deleteAlertRule(project.id, ruleId);
    await loadData();
  };

  const handleRetryDelivery = async (deliveryId: string) => {
    if (!canAdmin) return;
    await api.retryWebhookDelivery(project.id, deliveryId);
    setStatusMsg(`Retry queued for delivery ${deliveryId.slice(0, 8)}...`);
    setTimeout(() => void loadData(), 1000);
  };

  const copySecret = async () => {
    if (!project.webhookSecret) return;
    await navigator.clipboard.writeText(project.webhookSecret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 1800);
  };

  return (
    <div className="space-y-5">
      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-200">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Webhook Config */}
        <form
          onSubmit={(e) => void handleSaveWebhook(e)}
          className="lg:col-span-6 rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Webhook className="h-4 w-4 text-emerald-400" />
              HMAC-SHA256 Signed Webhook Target
            </div>
            {canAdmin && (
              <button
                type="button"
                disabled={busy || !project.webhookUrl}
                onClick={() => void handleTestPing()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" /> Send Test Ping
              </button>
            )}
          </div>

          <div className="space-y-2">
            <label className="block text-xs text-slate-400">Endpoint URL</label>
            <input
              type="url"
              disabled={!canAdmin}
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://hooks.slack.com/services/... or custom HTTPS receiver"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Payload Format</label>
              <select
                disabled={!canAdmin}
                value={webhookFormat}
                onChange={(e) => setWebhookFormat(e.target.value as WebhookFormat)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
              >
                <option value="generic">Generic Signed JSON</option>
                <option value="slack">Slack Block Kit</option>
                <option value="discord">Discord Rich Embed</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Signing Header</label>
              <div className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-300">
                X-PulseBox-Signature
              </div>
            </div>
          </div>

          {project.webhookSecret && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2">
              <div className="truncate font-mono text-xs text-amber-300">
                Secret: {project.webhookSecret}
              </div>
              <button
                type="button"
                onClick={() => void copySecret()}
                className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
              >
                {copiedSecret ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copiedSecret ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}

          {canAdmin && (
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              Save Webhook Settings
            </button>
          )}
        </form>

        {/* Alert Rules */}
        <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Bell className="h-4 w-4 text-amber-400" />
            Anomaly Spike Alert Rules ({rules.length})
          </div>

          <div className="space-y-2">
            {rules.map((rule) => (
              <div
                key={rule.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/70 px-3.5 py-2.5"
              >
                <div>
                  <div className="text-xs font-semibold text-white">{rule.name}</div>
                  <div className="font-mono text-[11px] text-slate-400">
                    Z &ge; {rule.zThreshold} · min {rule.minEvents} events / {rule.windowMinutes}m ·{' '}
                    {rule.categories.join(', ')}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!canAdmin}
                    onClick={() => void handleToggleRule(rule)}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold disabled:opacity-50 ${
                      rule.enabled
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {rule.enabled ? 'Enabled' : 'Paused'}
                  </button>
                  {canAdmin && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(rule.id)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-950 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {canAdmin && (
            <form
              onSubmit={(e) => void handleCreateRule(e)}
              className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800"
            >
              <input
                type="text"
                required
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="Rule name (e.g. Checkout P0 Guard)"
                className="flex-1 min-w-[160px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
              />
              <input
                type="number"
                min={2}
                max={50}
                value={minEvents}
                onChange={(e) => setMinEvents(Number(e.target.value))}
                title="Min events"
                className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-white"
              />
              <input
                type="number"
                step={0.5}
                min={1}
                max={10}
                value={zThreshold}
                onChange={(e) => setZThreshold(Number(e.target.value))}
                title="Z-score threshold"
                className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-white"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Webhook Delivery Log Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <h3 className="text-sm font-semibold text-white">
            Webhook Delivery Audit Log (BullMQ Exponential Backoff)
          </h3>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/60 text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Event</th>
                <th className="px-4 py-2.5">Format</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">HTTP / Latency</th>
                <th className="px-4 py-2.5">Attempts</th>
                <th className="px-4 py-2.5">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {deliveries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No webhook deliveries yet. Configure a URL and click &quot;Send Test Ping&quot;.
                  </td>
                </tr>
              ) : (
                deliveries.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5 font-mono text-slate-200">{d.eventType}</td>
                    <td className="px-4 py-2.5 uppercase text-slate-400">{d.format}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          d.status === 'delivered'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : d.status === 'failed'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {d.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-300">
                      {d.httpStatus ?? '—'} {d.latencyMs != null ? `(${d.latencyMs}ms)` : ''}
                      {d.lastError && (
                        <div className="text-[10px] text-rose-400 truncate max-w-[220px]">
                          {d.lastError}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-400">{d.attempts}</td>
                    <td className="px-4 py-2.5">
                      {canAdmin && d.status !== 'delivered' && (
                        <button
                          type="button"
                          onClick={() => void handleRetryDelivery(d.id)}
                          className="rounded bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                        >
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

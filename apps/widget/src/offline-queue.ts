export interface QueuedFeedbackItem {
  projectKey: string;
  payload: Record<string, unknown>;
  queuedAt: string;
}

const STORAGE_KEY = 'pulsebox_offline_queue';
const MAX_ITEMS = 5;

export class OfflineQueue {
  private read(): QueuedFeedbackItem[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as QueuedFeedbackItem[]) : [];
    } catch {
      return [];
    }
  }

  private write(items: QueuedFeedbackItem[]): void {
    try {
      if (typeof localStorage === 'undefined') return;
      if (items.length === 0) {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(-MAX_ITEMS)));
      }
    } catch {
      // Ignore quota / private browsing errors
    }
  }

  enqueue(projectKey: string, payload: Record<string, unknown>): number {
    const items = this.read();
    const { projectKey: _ignored, ...rest } = payload;
    items.push({ projectKey, payload: rest, queuedAt: new Date().toISOString() });
    const trimmed = items.slice(-MAX_ITEMS);
    this.write(trimmed);
    return trimmed.length;
  }

  size(projectKey?: string): number {
    const items = this.read();
    return projectKey ? items.filter((i) => i.projectKey === projectKey).length : items.length;
  }

  clear(): void {
    this.write([]);
  }

  async flush(
    apiUrl: string,
    projectKey: string,
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ flushed: number; remaining: number }> {
    const all = this.read();
    const mine = all.filter((i) => i.projectKey === projectKey);
    if (mine.length === 0) return { flushed: 0, remaining: all.length };

    const base = apiUrl.replace(/\/$/, '');
    try {
      const res = await fetchImpl(`${base}/v1/ingest/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectKey,
          items: mine.map((m) => m.payload),
        }),
      });
      if (!res.ok) {
        return { flushed: 0, remaining: all.length };
      }
      const others = all.filter((i) => i.projectKey !== projectKey);
      this.write(others);
      return { flushed: mine.length, remaining: others.length };
    } catch {
      return { flushed: 0, remaining: all.length };
    }
  }
}

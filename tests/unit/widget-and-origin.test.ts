import { describe, expect, it } from 'vitest';
import { ErrorRingBuffer } from '../../apps/widget/src/error-capture.js';
import { BreadcrumbBuffer } from '../../apps/widget/src/breadcrumbs.js';
import { luhnCheck, scrubClientPii } from '../../apps/widget/src/client-pii.js';
import { isOriginAllowed } from '../../apps/api/src/lib/origin.js';

describe('Widget Buffers, Client PII Scrubber & Origin Allowlist', () => {
  it('retains only the latest N runtime errors in ring buffer order', () => {
    const buf = new ErrorRingBuffer(3);
    for (let i = 1; i <= 5; i++) {
      buf.push({
        type: 'error',
        message: `Error #${i}`,
        timestamp: new Date().toISOString(),
      });
    }
    const items = buf.getAll();
    expect(items).toHaveLength(3);
    expect(items.map((e) => e.message)).toEqual(['Error #3', 'Error #4', 'Error #5']);
  });

  it('retains only the latest N breadcrumbs and truncates oversized messages', () => {
    const buf = new BreadcrumbBuffer(3);
    for (let i = 1; i <= 5; i++) {
      buf.push({
        type: 'click',
        message: `Click #${i} ${'x'.repeat(350)}`,
        timestamp: new Date().toISOString(),
      });
    }
    const items = buf.getAll();
    expect(items).toHaveLength(3);
    expect(items[0]?.message.startsWith('Click #3')).toBe(true);
    expect(items[0]?.message.length).toBeLessThanOrEqual(280);
  });

  it('scrubs credit cards, JWTs, Bearer tokens, and API keys on the client side', () => {
    expect(luhnCheck('4532015112830366')).toBe(true);
    expect(luhnCheck('4532015112830367')).toBe(false);
    expect(luhnCheck('0000000000000000')).toBe(false);

    const res = scrubClientPii(
      'Card 4532 0151 1283 0366 failed with Bearer abc123xyz and key ghp_1234567890abcdef',
    );
    expect(res.redacted).toBe(true);
    expect(res.text).toContain('[REDACTED_CARD]');
    expect(res.text).toContain('Bearer [REDACTED_TOKEN]');
    expect(res.text).toContain('[REDACTED_KEY]');
  });

  it('validates exact, wildcard, and subdomain origins strictly', () => {
    expect(isOriginAllowed('https://app.example.com', ['*'])).toBe(true);
    expect(isOriginAllowed('https://app.example.com', ['https://app.example.com'])).toBe(true);
    expect(isOriginAllowed('https://sub.example.com', ['*.example.com'])).toBe(true);
    expect(isOriginAllowed('https://evil-example.com', ['*.example.com'])).toBe(false);
    expect(isOriginAllowed('https://attacker.io', ['https://app.example.com'])).toBe(false);
  });
});

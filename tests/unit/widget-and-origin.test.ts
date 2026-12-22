import { describe, expect, it } from 'vitest';
import { ErrorRingBuffer } from '../../apps/widget/src/error-capture.js';
import { isOriginAllowed } from '../../apps/api/src/lib/origin.js';

describe('Widget ErrorRingBuffer & Origin Allowlist', () => {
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

  it('validates exact, wildcard, and subdomain origins strictly', () => {
    expect(isOriginAllowed('https://app.example.com', ['*'])).toBe(true);
    expect(isOriginAllowed('https://app.example.com', ['https://app.example.com'])).toBe(true);
    expect(isOriginAllowed('https://sub.example.com', ['*.example.com'])).toBe(true);
    expect(isOriginAllowed('https://evil-example.com', ['*.example.com'])).toBe(false);
    expect(isOriginAllowed('https://attacker.io', ['https://app.example.com'])).toBe(false);
  });
});

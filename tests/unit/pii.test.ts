import { describe, expect, it } from 'vitest';
import { scrubPii } from '@pulsebox/shared';

describe('@pulsebox/shared PII & Secret Scrubber', () => {
  it('redacts Luhn-valid payment cards while preserving non-Luhn IDs/timestamps', () => {
    const res = scrubPii(
      'Payment failed with Visa 4532-0151-1283-0366 for order 17350000001234',
    );
    expect(res.redacted).toBe(true);
    expect(res.scrubbed).toContain('[REDACTED_CARD]');
    expect(res.scrubbed).not.toContain('4532');
    // 17350000001234 fails Luhn so it stays untouched
    expect(res.scrubbed).toContain('17350000001234');
  });

  it('redacts Bearer tokens, API keys, phone numbers, and inline emails', () => {
    const sample =
      'Auth failed with Bearer eyJhbGciOiJIUzI1NiJ9.abc.def and key sk_live_998877665544332211. Call 0912-345-678 or alice@acme.io.';
    const res = scrubPii(sample);

    expect(res.redacted).toBe(true);
    expect(res.scrubbed).toContain('Bearer [REDACTED_TOKEN]');
    expect(res.scrubbed).toContain('[REDACTED_API_KEY]');
    expect(res.scrubbed).toContain('[REDACTED_PHONE]');
    expect(res.scrubbed).toContain('[REDACTED_EMAIL]');
    expect(res.scrubbed).not.toContain('eyJhbGciOi');
    expect(res.scrubbed).not.toContain('sk_live_');
    expect(res.scrubbed).not.toContain('0912-345-678');
    expect(res.scrubbed).not.toContain('alice@acme.io');
    expect(res.totalHits).toBe(4);
  });

  it('respects scrubEmails: false option and avoids false positives on clean text', () => {
    const keepEmail = scrubPii('Contact support@pulsebox.dev for help', { scrubEmails: false });
    expect(keepEmail.redacted).toBe(false);
    expect(keepEmail.scrubbed).toBe('Contact support@pulsebox.dev for help');

    const clean = scrubPii('Dark mode toggle looks great on v2.4.0 after release 2026!');
    expect(clean.redacted).toBe(false);
    expect(clean.totalHits).toBe(0);
    expect(clean.scrubbed).toBe('Dark mode toggle looks great on v2.4.0 after release 2026!');
  });
});

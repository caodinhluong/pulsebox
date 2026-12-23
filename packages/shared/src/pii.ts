export interface PiiRedactionHit {
  type: 'credit_card' | 'bearer_token' | 'api_key' | 'email' | 'phone';
  count: number;
}

export interface PiiScrubResult {
  scrubbed: string;
  redacted: boolean;
  totalHits: number;
  hits: PiiRedactionHit[];
}

function luhnCheck(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (doubleNext) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

const BEARER_RE = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const API_KEY_RE =
  /\b(?:sk_live_|sk_test_|pk_live_|ghp_|gho_|AIza|xoxb-|xoxp-|pb_live_|whsec_)[A-Za-z0-9_\-]{10,}\b/g;
const CARD_CANDIDATE_RE = /\b(?:\d[ -]*?){13,19}\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?<!\d)(?:\+84|0)(?:3|5|7|8|9)\d{2}[\s.-]?\d{3}[\s.-]?\d{3}(?!\d)|(?<!\d)\+\d{1,3}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?!\d)/g;

/**
 * Redacts sensitive PII & secrets (Luhn-validated payment cards, Bearer JWTs,
 * provider API keys, phone numbers, and inline emails) before persistence or LLM dispatch.
 */
export function scrubPii(input: string, options?: { scrubEmails?: boolean }): PiiScrubResult {
  let out = input;
  const counts = new Map<PiiRedactionHit['type'], number>();
  const bump = (type: PiiRedactionHit['type']) => {
    counts.set(type, (counts.get(type) ?? 0) + 1);
  };

  // 1. Bearer tokens / JWTs
  out = out.replace(BEARER_RE, () => {
    bump('bearer_token');
    return 'Bearer [REDACTED_TOKEN]';
  });

  // 2. Known API keys & secret prefixes
  out = out.replace(API_KEY_RE, () => {
    bump('api_key');
    return '[REDACTED_API_KEY]';
  });

  // 3. Payment card numbers verified via Luhn checksum (avoids redacting normal timestamps/UUID numbers)
  out = out.replace(CARD_CANDIDATE_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (luhnCheck(digits)) {
      bump('credit_card');
      return '[REDACTED_CARD]';
    }
    return match;
  });

  // 4. Phone numbers (VN & E.164 international)
  out = out.replace(PHONE_RE, () => {
    bump('phone');
    return '[REDACTED_PHONE]';
  });

  // 5. Inline emails (enabled by default in free-form feedback/stack traces)
  if (options?.scrubEmails !== false) {
    out = out.replace(EMAIL_RE, () => {
      bump('email');
      return '[REDACTED_EMAIL]';
    });
  }

  const hits: PiiRedactionHit[] = Array.from(counts.entries()).map(([type, count]) => ({
    type,
    count,
  }));
  const totalHits = hits.reduce((acc, h) => acc + h.count, 0);

  return {
    scrubbed: out,
    redacted: totalHits > 0,
    totalHits,
    hits,
  };
}

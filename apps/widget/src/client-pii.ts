const CARD_RE = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const API_KEY_RE =
  /\b(?:sk_live|sk_test|pk_live|pk_test|rk_live|ghp|gho|github_pat|pb_live|whsec|AIza|AKIA)[A-Za-z0-9_-]{8,}\b/g;

export function luhnCheck(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19 || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function scrubClientPii(input: string): { text: string; redacted: boolean } {
  let redacted = false;
  let out = input.replace(BEARER_RE, () => {
    redacted = true;
    return 'Bearer [REDACTED_TOKEN]';
  });
  out = out.replace(JWT_RE, () => {
    redacted = true;
    return '[REDACTED_JWT]';
  });
  out = out.replace(API_KEY_RE, () => {
    redacted = true;
    return '[REDACTED_KEY]';
  });
  out = out.replace(CARD_RE, (m) => {
    const digits = m.replace(/\D/g, '');
    if (luhnCheck(digits)) {
      redacted = true;
      return '[REDACTED_CARD]';
    }
    return m;
  });
  return { text: out, redacted };
}

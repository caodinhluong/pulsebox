export type WidgetTheme = 'light' | 'dark' | 'auto';

const LIGHT_VARS = `
  --pb-bg: #ffffff;
  --pb-surface: #f8fafc;
  --pb-border: #e2e8f0;
  --pb-text: #0f172a;
  --pb-muted: #475569;
  --pb-input-bg: #ffffff;
  --pb-input-border: #cbd5e1;
  --pb-header-bg: #0f172a;
  --pb-header-fg: #f8fafc;
  --pb-cat-active-bg: #0f172a;
  --pb-cat-active-fg: #ffffff;
`;

const DARK_VARS = `
  --pb-bg: #0f172a;
  --pb-surface: #1e293b;
  --pb-border: #334155;
  --pb-text: #f1f5f9;
  --pb-muted: #94a3b8;
  --pb-input-bg: #020617;
  --pb-input-border: #334155;
  --pb-header-bg: #020617;
  --pb-header-fg: #f8fafc;
  --pb-cat-active-bg: #f8fafc;
  --pb-cat-active-fg: #0f172a;
`;

export function buildWidgetStyles(
  accentColor: string,
  position: 'bottom-right' | 'bottom-left',
  theme: WidgetTheme = 'light',
): string {
  const side = position === 'bottom-left' ? 'left: 20px;' : 'right: 20px;';
  const themeBlock =
    theme === 'dark'
      ? `:host { ${DARK_VARS} }`
      : theme === 'auto'
        ? `:host { ${LIGHT_VARS} } @media (prefers-color-scheme: dark) { :host { ${DARK_VARS} } }`
        : `:host { ${LIGHT_VARS} }`;

  return `
    ${themeBlock}
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      color: var(--pb-text);
      font-size: 14px;
      line-height: 1.45;
    }
    *, *::before, *::after { box-sizing: border-box; }
    button:focus-visible, textarea:focus-visible, input:focus-visible {
      outline: 2px solid ${accentColor};
      outline-offset: 2px;
    }
    .pb-root {
      position: fixed;
      bottom: 20px;
      ${side}
      z-index: 2147483000;
      display: flex;
      flex-direction: column;
      align-items: ${position === 'bottom-left' ? 'flex-start' : 'flex-end'};
      gap: 12px;
    }
    .pb-root.pb-inline {
      position: relative;
      bottom: auto;
      left: auto;
      right: auto;
      z-index: 10;
    }
    .pb-launcher {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: #0f172a;
      color: #ffffff;
      border: 1px solid rgba(255,255,255,0.14);
      border-radius: 999px;
      padding: 10px 16px;
      font-family: inherit;
      font-weight: 600;
      font-size: 13px;
      line-height: 1;
      cursor: pointer;
      box-shadow: 0 10px 25px rgba(15, 23, 42, 0.25);
      transition: transform 0.16s ease, background 0.16s ease;
    }
    .pb-launcher:hover { transform: translateY(-1px); background: #1e293b; }
    .pb-dot {
      width: 8px; height: 8px; border-radius: 999px; background: ${accentColor};
      box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.25);
    }
    .pb-badge {
      background: #ef4444; color: #fff; font-size: 11px; font-weight: 700;
      border-radius: 999px; padding: 2px 6px; margin-left: 2px;
    }
    .pb-panel {
      width: 352px;
      max-width: calc(100vw - 32px);
      background: var(--pb-bg);
      color: var(--pb-text);
      border: 1px solid var(--pb-border);
      border-radius: 14px;
      box-shadow: 0 20px 45px rgba(15, 23, 42, 0.24);
      overflow: hidden;
      display: none;
      animation: pb-pop 0.16s ease-out;
    }
    .pb-panel.pb-open { display: block; }
    @keyframes pb-pop {
      from { opacity: 0; transform: translateY(8px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .pb-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 13px 16px;
      background: var(--pb-header-bg);
      color: var(--pb-header-fg);
    }
    .pb-title { font-weight: 700; font-size: 14px; letter-spacing: -0.01em; }
    .pb-sub { font-size: 11px; color: #94a3b8; margin-top: 2px; }
    .pb-close {
      background: transparent; border: none; color: #94a3b8; cursor: pointer;
      font-size: 18px; line-height: 1; padding: 4px 6px; border-radius: 6px;
    }
    .pb-close:hover { color: #fff; background: rgba(255,255,255,0.1); }
    .pb-body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 10px; }
    .pb-cats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .pb-cat {
      border: 1px solid var(--pb-border); background: var(--pb-surface); color: var(--pb-text);
      border-radius: 8px; padding: 7px 4px; font-family: inherit; font-weight: 600; font-size: 11.5px; line-height: 1;
      cursor: pointer; text-align: center; transition: all 0.12s ease;
    }
    .pb-cat.pb-active {
      background: var(--pb-cat-active-bg); color: var(--pb-cat-active-fg); border-color: var(--pb-cat-active-bg);
    }
    .pb-textarea, .pb-input {
      width: 100%; border: 1px solid var(--pb-input-border); border-radius: 8px;
      padding: 9px 11px; font-family: inherit; font-weight: 400; font-size: 13px; line-height: 1.45; color: var(--pb-text);
      background: var(--pb-input-bg); outline: none;
    }
    .pb-textarea { min-height: 86px; resize: vertical; }
    .pb-textarea:focus, .pb-input:focus {
      border-color: ${accentColor}; box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.16);
    }
    .pb-rating-row { display: flex; align-items: center; justify-content: space-between; }
    .pb-label { font-size: 12px; font-weight: 600; color: var(--pb-muted); }
    .pb-stars { display: flex; gap: 4px; }
    .pb-star {
      width: 28px; height: 28px; border-radius: 7px; border: 1px solid var(--pb-border);
      background: var(--pb-surface); color: var(--pb-muted); cursor: pointer; font-family: inherit; font-weight: 600; font-size: 12px; line-height: 1;
    }
    .pb-star.pb-active { background: ${accentColor}; color: #fff; border-color: ${accentColor}; }
    .pb-context-pill {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      font-size: 11.5px; color: var(--pb-muted); background: var(--pb-surface);
      border: 1px solid var(--pb-border); border-radius: 8px; padding: 7px 10px;
    }
    .pb-context-pill.pb-has-err {
      background: rgba(239, 68, 68, 0.12); border-color: rgba(239, 68, 68, 0.35); color: #ef4444;
    }
    .pb-submit {
      width: 100%; border: none; border-radius: 9px; padding: 10px 14px;
      background: ${accentColor}; color: #ffffff; font-family: inherit; font-weight: 600; font-size: 13px; line-height: 1;
      cursor: pointer; transition: opacity 0.15s ease;
    }
    .pb-submit:hover { opacity: 0.92; }
    .pb-submit:disabled { opacity: 0.55; cursor: not-allowed; }
    .pb-msg {
      font-size: 12px; padding: 8px 10px; border-radius: 8px; display: none;
    }
    .pb-msg.pb-ok { display: block; background: rgba(16,185,129,0.14); color: #10b981; border: 1px solid rgba(16,185,129,0.3); }
    .pb-msg.pb-warn { display: block; background: rgba(245,158,11,0.14); color: #d97706; border: 1px solid rgba(245,158,11,0.3); }
    .pb-msg.pb-err { display: block; background: rgba(239,68,68,0.12); color: #ef4444; border: 1px solid rgba(239,68,68,0.3); }
    .pb-footer {
      display: flex; justify-content: space-between; align-items: center;
      font-size: 10.5px; color: var(--pb-muted); padding-top: 2px;
    }
  `;
}

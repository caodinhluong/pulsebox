export function buildWidgetStyles(accentColor: string, position: 'bottom-right' | 'bottom-left'): string {
  const side = position === 'bottom-left' ? 'left: 20px;' : 'right: 20px;';
  return `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      color: #0f172a;
      font-size: 14px;
      line-height: 1.45;
    }
    *, *::before, *::after { box-sizing: border-box; }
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
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 999px;
      padding: 10px 16px;
      font: 600 13px/1 inherit;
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
      width: 348px;
      max-width: calc(100vw - 32px);
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      box-shadow: 0 20px 45px rgba(15, 23, 42, 0.18);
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
      background: #0f172a;
      color: #f8fafc;
    }
    .pb-title { font-weight: 700; font-size: 14px; letter-spacing: -0.01em; }
    .pb-sub { font-size: 11px; color: #94a3b8; margin-top: 2px; }
    .pb-close {
      background: transparent; border: none; color: #94a3b8; cursor: pointer;
      font-size: 18px; line-height: 1; padding: 4px; border-radius: 6px;
    }
    .pb-close:hover { color: #fff; background: rgba(255,255,255,0.08); }
    .pb-body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 11px; }
    .pb-cats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .pb-cat {
      border: 1px solid #e2e8f0; background: #f8fafc; color: #334155;
      border-radius: 8px; padding: 7px 4px; font: 600 11.5px/1 inherit;
      cursor: pointer; text-align: center; transition: all 0.12s ease;
    }
    .pb-cat:hover { border-color: #cbd5e1; background: #f1f5f9; }
    .pb-cat.pb-active {
      background: #0f172a; color: #fff; border-color: #0f172a;
    }
    .pb-textarea, .pb-input {
      width: 100%; border: 1px solid #cbd5e1; border-radius: 8px;
      padding: 9px 11px; font: 400 13px/1.45 inherit; color: #0f172a;
      background: #fff; outline: none;
    }
    .pb-textarea { min-height: 88px; resize: vertical; }
    .pb-textarea:focus, .pb-input:focus {
      border-color: ${accentColor}; box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.15);
    }
    .pb-rating-row { display: flex; align-items: center; justify-content: space-between; }
    .pb-label { font-size: 12px; font-weight: 600; color: #475569; }
    .pb-stars { display: flex; gap: 4px; }
    .pb-star {
      width: 28px; height: 28px; border-radius: 7px; border: 1px solid #e2e8f0;
      background: #f8fafc; color: #64748b; cursor: pointer; font: 600 12px/1 inherit;
    }
    .pb-star.pb-active { background: ${accentColor}; color: #fff; border-color: ${accentColor}; }
    .pb-context-pill {
      display: flex; align-items: center; justify-content: space-between;
      font-size: 11.5px; color: #475569; background: #f8fafc;
      border: 1px solid #e2e8f0; border-radius: 8px; padding: 7px 10px;
    }
    .pb-context-pill.pb-has-err {
      background: #fef2f2; border-color: #fecaca; color: #991b1b;
    }
    .pb-submit {
      width: 100%; border: none; border-radius: 9px; padding: 10px 14px;
      background: ${accentColor}; color: #ffffff; font: 600 13px/1 inherit;
      cursor: pointer; transition: opacity 0.15s ease;
    }
    .pb-submit:hover { opacity: 0.92; }
    .pb-submit:disabled { opacity: 0.55; cursor: not-allowed; }
    .pb-msg {
      font-size: 12px; padding: 8px 10px; border-radius: 8px; display: none;
    }
    .pb-msg.pb-ok { display: block; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; }
    .pb-msg.pb-err { display: block; background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
    .pb-footer {
      display: flex; justify-content: space-between; align-items: center;
      font-size: 10.5px; color: #94a3b8; padding-top: 2px;
    }
  `;
}

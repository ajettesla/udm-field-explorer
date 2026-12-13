/* toast.js — toast notification system */
const Toast = (() => {
  let container = null;

  function init() {
    if (container) return;
    container = document.createElement("div");
    container.id = "toast-container";
    container.style.cssText = `
      position: fixed; top: 16px; right: 16px; z-index: 10000;
      display: flex; flex-direction: column; gap: 8px; pointer-events: none;
    `;
    document.body.appendChild(container);
  }

  function show(message, type = "info", duration = 3000, onAction = null) {
    init();
    const el = document.createElement("div");
    el.className = `toast toast-${type}`;
    el.style.cssText = `
      background: var(--card); border: 1px solid var(--border);
      border-radius: 8px; padding: 12px 16px; min-width: 280px; max-width: 400px;
      box-shadow: var(--shadow); display: flex; align-items: center; gap: 10px;
      animation: slideIn 0.3s ease; pointer-events: auto; cursor: ${onAction ? "pointer" : "default"};
    `;
    const icons = { ok: "✓", err: "✕", info: "ℹ", warn: "⚠" };
    let content = `<span style="font-weight:600;font-size:1.1rem;">${icons[type] || "ℹ"}</span><span>${escHtml(message)}</span>`;
    if (onAction) {
      content += `<button class="toast-action" style="margin-left:auto;padding:4px 10px;background:var(--accent2);color:#fff;border:none;border-radius:4px;font-size:.8rem;cursor:pointer;">Undo</button>`;
    }
    el.innerHTML = content;
    if (onAction) {
      el.querySelector(".toast-action").addEventListener("click", (e) => {
        e.stopPropagation();
        onAction();
        el.style.animation = "slideOut 0.3s ease forwards";
        setTimeout(() => el.remove(), 300);
      });
    }
    container.appendChild(el);
    setTimeout(() => {
      el.style.animation = "slideOut 0.3s ease forwards";
      setTimeout(() => el.remove(), 300);
    }, duration);
  }

  function ok(msg, duration, onAction) { show(msg, "ok", duration, onAction); }
  function err(msg, duration) { show(msg, "err", duration || 5000); }
  function info(msg, duration) { show(msg, "info", duration); }
  function warn(msg, duration) { show(msg, "warn", duration); }

  return { init, show, ok, err, info, warn };
})();

/* CSS for toast animations (inject if not in stylesheet) */
(function injectToastCSS() {
  if (document.getElementById("toast-css")) return;
  const style = document.createElement("style");
  style.id = "toast-css";
  style.textContent = `
    @keyframes slideIn {
      from { opacity: 0; transform: translateX(100%); }
      to { opacity: 1; transform: translateX(0); }
    }
    @keyframes slideOut {
      from { opacity: 1; transform: translateX(0); }
      to { opacity: 0; transform: translateX(100%); }
    }
    .toast { pointer-events: auto; }
    .toast-ok { border-left: 4px solid var(--accent); }
    .toast-err { border-left: 4px solid var(--danger); }
    .toast-info { border-left: 4px solid var(--accent2); }
    .toast-warn { border-left: 4px solid var(--accent2); }
  `;
  document.head.appendChild(style);
})();

/* Allow pure logic to be unit-tested in Node */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { Toast };
}
// Shared Build Stamp (single source of truth for Portal & standalone games)

export const BUILD_TIMESTAMP = '2026-12-26 13:41';

export function mountBuildStamp() {
  try {
    if (window.self !== window.top) return; // Rendered once by Portal host when embedded
  } catch {
    return;
  }
  if (!document.body || document.getElementById('cabinet-build-stamp')) return;

  const el = document.createElement('div');
  el.id = 'cabinet-build-stamp';
  el.setAttribute('aria-hidden', 'true');
  el.textContent = `BUILD ${BUILD_TIMESTAMP}`;
  el.style.cssText =
    'position:fixed;' +
    'top:calc(12px + env(safe-area-inset-top, 0px));' +
    'right:calc(16px + env(safe-area-inset-right, 0px));' +
    'z-index:62;' +
    'pointer-events:none;' +
    'user-select:none;' +
    'font-family:ui-monospace,"Cascadia Mono","Consolas","Courier New",monospace;' +
    'font-size:10px;' +
    'font-weight:600;' +
    'letter-spacing:0.1em;' +
    'color:rgba(215,230,255,0.72);' +
    'text-shadow:0 1px 3px rgba(0,0,0,0.9);' +
    'white-space:nowrap;';
  document.body.appendChild(el);
}

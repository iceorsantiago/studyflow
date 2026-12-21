/* Brand marks as inline SVG strings, for screens drawn by JavaScript (welcome, About, empty states).
   window.SFBrand.logo(kind, { size = 64, label })  kind: 'sleeping' (L2, welcome + app icon), 'laptop' (L1, tray + favicon),
                                                      'screen' (L3, About page). Drawn with currentColor, so the caller's CSS colour
                                                      (e.g. var(--sf-accent)) sets the stroke. label omitted = decorative (aria-hidden).
   window.SFBrand.wordmark({ label })   "StudyFlow" in text with a cyan wave under it (HTML string). */
(function () {
  'use strict';
  const PATHS = {
    laptop: "<path d='M14 18 H50 V40 H14Z'/><path d='M8 44 H56 L52 51 H12Z'/><path d='M14 18 L14 8 L23 15'/><path d='M50 18 L50 8 L41 15'/><path d='M56 47 Q63 44 59 36'/>",
    sleeping: "<path d='M6 48 H58 V55 H6Z'/><path d='M16 48 Q14 33 32 33 Q50 33 48 48'/><path d='M20 37 L20 27 L28 33'/><path d='M44 37 L44 27 L36 33'/><path d='M26 41 Q29 44 32 41 M33 41 Q36 44 39 41'/><path d='M58 51 Q63 54 59 60'/>",
    screen: "<rect x='11' y='9' width='42' height='33' rx='3'/><path d='M5 47 H59 L55 55 H9Z'/><path d='M22 24 L22 15 L29 20'/><path d='M42 24 L42 15 L35 20'/><path d='M22 24 Q32 20 42 24 Q44 36 32 38 Q20 36 22 24Z'/><circle cx='28' cy='29' r='1.5' fill='currentColor' stroke='none'/><circle cx='36' cy='29' r='1.5' fill='currentColor' stroke='none'/>"
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  window.SFBrand = {
    logo(kind = 'sleeping', opts = {}) {
      const size = opts.size || 64;
      const a11y = opts.label ? `role="img" aria-label="${esc(opts.label)}"` : 'aria-hidden="true" focusable="false"';
      return `<svg class="sf-logo sf-logo-${esc(kind)}" viewBox="0 0 64 64" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${PATHS[kind] || PATHS.sleeping}</svg>`;
    },
    wordmark(opts = {}) {
      return `<span class="sf-wordmark"${opts.label ? ` aria-label="${esc(opts.label)}"` : ''}>StudyFlow</span>`;
    }
  };
})();

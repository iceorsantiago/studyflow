// Accessibility helpers that need no knowledge of the app's state: the skip link and the info-tip popup.
(() => {
  if (typeof document === 'undefined') return;
  const content = document.getElementById('content');
  document.getElementById('skipLink')?.addEventListener('click', (e) => { e.preventDefault(); content?.focus(); });

  // Info tips are real buttons (focusable). Hover or focus shows the text; Escape hides it without moving focus.
  const tip = document.createElement('div'); tip.id = 'sfTip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.append(tip);
  let current = null;
  function show(btn) {
    const text = btn.dataset.tip; if (!text) return;
    current = btn; tip.textContent = text; tip.hidden = false; btn.setAttribute('aria-describedby', 'sfTip');
    const r = btn.getBoundingClientRect(), t = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(window.innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2))}px`;
    tip.style.top = `${r.bottom + 8 + t.height > window.innerHeight ? Math.max(8, r.top - t.height - 8) : r.bottom + 8}px`;
  }
  function hide() { if (current) current.removeAttribute('aria-describedby'); current = null; tip.hidden = true; }
  document.addEventListener('mouseover', (e) => { const b = e.target.closest?.('.info-dot'); if (b) show(b); else if (current) hide(); });
  document.addEventListener('focusin', (e) => { const b = e.target.closest?.('.info-dot'); if (b) show(b); else if (current) hide(); });
  document.addEventListener('focusout', hide);
  document.addEventListener('click', (e) => { const b = e.target.closest?.('.info-dot'); if (b) { e.preventDefault(); e.stopPropagation(); show(b); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) { hide(); } }, true);
  new MutationObserver(() => { if (current && !current.isConnected) hide(); }).observe(content || document.body, { childList: true, subtree: true });
})();

// An inline error disappears as soon as the field is edited.
if (typeof document !== 'undefined') document.addEventListener('input', (e) => {
  const el = e.target; if (!el.matches?.('[aria-invalid="true"]')) return;
  const note = document.getElementById(el.getAttribute('aria-describedby') || ''); if (note?.classList.contains('field-error')) note.remove();
  el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby');
});

// ---- Dialogs -------------------------------------------------------------------------------------------------
// 1) The focused field must never sit under the sticky header or footer of a dialog (WCAG 2.4.11), at any text size.
// 2) When the dialog is short (large text, small window) the footer stops being sticky: data-footer="static" on #modal
//    (the scrolling below works without a CSS hook).
// 3) While a dialog is open the toast buttons (Dismiss / Undo) are not tab stops; the toast text is still announced.
const MODAL_MARGIN = 12;
/** How far a dialog must scroll so an element clears its sticky header and footer (negative: scroll up). 0 when it already does. */
function modalClearance(elRect, boxRect, headBottom, footTop) {
  const top = Math.max(boxRect.top, headBottom) + MODAL_MARGIN, bottom = Math.min(boxRect.bottom, footTop) - MODAL_MARGIN;
  if (elRect.bottom > bottom) return Math.min(elRect.bottom - bottom, Math.max(0, elRect.top - top));
  if (elRect.top < top) return elRect.top - top;
  return 0;
}
/** The loading line for the content pane while the data opens. The main process waits at most about 8 s for the keyring (2.5 s for the secondary keyring checks). */
function loadingMessage(ms) {
  if (ms < 2500) return { text: 'Opening your data…', slow: false };
  if (ms < 12000) return { text: 'Still opening your data…', slow: true, detail: 'Your system keyring is slow to answer. StudyFlow waits only a few seconds for it (it gives up after about 8), and nothing is changed meanwhile.' };
  return { text: 'This is taking longer than expected.', slow: true, detail: 'If nothing appears, close StudyFlow and open it again. Your data has not been changed.' };
}
if (typeof module === 'object' && module.exports) module.exports = { modalClearance, loadingMessage };
(() => {
  if (typeof document === 'undefined') return;
  const modal = document.getElementById('modal'), backdrop = document.getElementById('modalBackdrop');
  if (!modal || !backdrop) return;
  function keepClear(el) {
    if (!el || !modal.contains(el) || el.closest('.modal-actions,.modal-head')) return;
    const head = modal.querySelector('.modal-head'), foot = modal.querySelector('.modal-actions');
    const stuck = (n) => n && getComputedStyle(n).position === 'sticky';
    const headBottom = stuck(head) ? head.getBoundingClientRect().bottom : -Infinity, footTop = stuck(foot) ? foot.getBoundingClientRect().top : Infinity;
    const by = modalClearance(el.getBoundingClientRect(), modal.getBoundingClientRect(), headBottom, footTop);
    if (by) modal.scrollTop += by;
  }
  document.addEventListener('focusin', (e) => { if (modal.contains(e.target)) requestAnimationFrame(() => keepClear(e.target)); });
  const isShort = () => modal.clientHeight < 460 || (modal.querySelector('.modal-actions')?.offsetHeight || 0) > modal.clientHeight * 0.28;
  function layout() {
    if (backdrop.classList.contains('hidden')) { modal.removeAttribute('data-footer'); return; }
    modal.setAttribute('data-footer', isShort() ? 'static' : 'sticky');
  }
  window.addEventListener('resize', layout);
  function syncToasts() {
    const open = !backdrop.classList.contains('hidden');
    document.querySelectorAll('#toastRegion button').forEach((b) => { if (open) b.setAttribute('tabindex', '-1'); else b.removeAttribute('tabindex'); });
  }
  new MutationObserver(() => { layout(); syncToasts(); }).observe(backdrop, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(syncToasts).observe(document.getElementById('toastRegion') || document.body, { childList: true });
  new MutationObserver(() => { if (!backdrop.classList.contains('hidden')) layout(); }).observe(modal, { childList: true });
  window.SFA11y = { keepClear };

  // The document itself must never scroll: only #content does. A stray scrollIntoView or focus jump would shift the whole shell.
  const reset = () => { const d = document.scrollingElement; if (d && (d.scrollTop || d.scrollLeft)) { d.scrollTop = 0; d.scrollLeft = 0; } };
  document.addEventListener('scroll', reset, { passive: true }); window.addEventListener('scroll', reset, { passive: true });
})();

// An info button inside a <label> would become part of the field's accessible name ("Other names More information"). Keep the
// button where it is on screen, but name the field from its label text alone (aria-labelledby on a span around the text).
if (typeof document !== 'undefined') {
  let tipSeq = 0;
  const fixLabels = (root) => {
    root.querySelectorAll?.('label:has(.info-dot):not([data-tip-split])').forEach((label) => {
      const id = label.getAttribute('for'), field = (id && document.getElementById(id)) || label.querySelector('input,select,textarea');
      label.setAttribute('data-tip-split', '');
      if (!field) return;
      const span = document.createElement('span'); span.id = `lblText${++tipSeq}`;
      [...label.childNodes].filter((n) => !(n.nodeType === 1 && n.matches('.info-dot,input,select,textarea'))).forEach((n) => span.append(n));
      label.prepend(span); field.setAttribute('aria-labelledby', span.id);
    });
  };
  const watch = (el) => el && new MutationObserver(() => fixLabels(el)).observe(el, { childList: true, subtree: true });
  watch(document.getElementById('content')); watch(document.getElementById('modal'));
  fixLabels(document);
}

// Tabs follow the ARIA tabs pattern: only the selected tab is a tab stop, the arrow keys, Home and End move between tabs and select them.
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    const tab = e.target.closest?.('[role="tab"]'); if (!tab || e.altKey || e.ctrlKey || e.metaKey) return;
    const tabs = [...tab.closest('[role="tablist"]').querySelectorAll('[role="tab"]')], i = tabs.indexOf(tab);
    const to = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault(); tabs[to].focus(); tabs[to].click();
  });
}

// From the first paint until the app is ready the content pane says so, instead of showing an empty shell.
if (typeof document !== 'undefined') {
  const content = document.getElementById('content');
  if (content && !content.firstElementChild) {
    const box = document.createElement('div'); box.id = 'sfLoading'; box.className = 'loading-state'; box.setAttribute('role', 'status');
    let last = '';
    const t0 = Date.now(), paint = () => {
      const m = loadingMessage(Date.now() - t0);
      if (m.text === last) return; last = m.text;
      box.innerHTML = `<p><strong>${m.text}</strong></p>${m.detail ? `<p class="muted-line">${m.detail}</p>` : ''}`;
    };
    paint(); content.append(box);
    const timer = setInterval(() => { if (!box.isConnected || window.SFApp?.ready || document.getElementById('blockingScreen')) { clearInterval(timer); box.remove(); return; } paint(); }, 500);
  }
}

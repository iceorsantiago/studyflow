// "Your computer" panel for the AI setup dialog and Settings. Shows what the main process detected (read-only, nothing
// is downloaded or sent) in plain words. Works with no GPU and with no Ollama: the app is fully usable without an AI.
(() => {
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const gb = (b) => (Number(b) > 0 ? `${(b / 1073741824).toFixed(1)} GB` : 'unknown');
  const known = (v) => v && v !== 'unknown';
  const FIT = { gpu: 'Runs on the graphics card', partial: 'Runs partly on the graphics card, partly on the processor', cpu: 'Runs on the processor (slower)', no: 'Too large for this computer', unknown: 'Fit not known' };
  const TIER = {
    Basic: 'Small models only. Planning, tasks and tracking work fully; AI answers are best kept short, or use a cloud AI.',
    Standard: 'A 4 to 10 billion parameter local model should work well for the Day Journal.',
    Advanced: 'This computer can run larger local models comfortably.'
  };
  function html(r) {
    if (!r || !r.detected) return '<p class="muted-line">This computer could not be checked. Everything except the AI still works.</p>';
    const d = r.detected, gpus = (d.gpus || []).filter((g) => g && g.name);
    const gpuText = gpus.length ? gpus.map((g) => `${esc(g.name)}${g.vramTotalBytes ? ` (${gb(g.vramTotalBytes)} graphics memory)` : ''}`).join(', ') : 'No graphics card found. A local AI would run on the processor: slower, but it works.';
    const o = d.ollama || {}, models = o.models || [], fit = r.modelFit || [];
    const tier = r.tier || {};
    const rows = [
      ['Processor', `${esc(d.cpu?.model || 'unknown')}${d.cpu?.logicalCores ? ` · ${d.cpu.logicalCores} threads` : ''}`],
      ['Memory', `${gb(d.ram?.totalBytes)} total, ${gb(d.ram?.availableBytes)} free`],
      ['Graphics', gpuText],
      ['Free disk', gb(d.disk?.freeBytes)],
      ['Local AI (Ollama)', o.running ? `Running${o.version ? ` (${esc(o.version)})` : ''}` : o.installed ? 'Installed, not running' : 'Not installed']
    ].map(([k, v]) => `<div class="list-row"><div class="list-main"><strong>${k}</strong><span>${v}</span></div></div>`).join('');
    const modelHtml = models.length
      ? `<h4 class="hw-head">Installed models</h4>${models.map((m) => { const name = typeof m === 'string' ? m : m.name; const f = fit.find((x) => x.name === name); return `<div class="list-row"><div class="list-main"><strong>${esc(name)}</strong><span>${esc(f ? `${FIT[f.fit] || f.fit}. ${f.reason || ''}` : 'Fit not checked')}</span></div></div>`; }).join('')}`
      : `<p class="muted-line">${o.running ? 'No model is installed yet.' : 'No local model found.'} StudyFlow never downloads one by itself.</p>`;
    const verified = r.verifiedRuntime || {};
    const seen = verified.ollamaResponding ? (verified.gpuUsedByOllama === true ? 'Seen working: Ollama is answering and using the graphics card.' : verified.gpuUsedByOllama === false ? 'Seen working: Ollama is answering, on the processor.' : 'Seen working: Ollama is answering. Whether it uses the graphics card is not known until a model is loaded.') : 'Not checked while running: Ollama is not answering.';
    return `<div class="hw-panel"><p class="muted-line">Read on this computer only. Nothing is downloaded or sent.</p><div class="list-rows">${rows}</div>
      <p class="insight-line"><strong>${esc(tier.tier || 'Unknown')} level.</strong> ${esc(TIER[tier.tier] || 'The level could not be worked out.')}${known(tier.confident) && tier.confident === false ? ' (a rough estimate)' : ''}</p>
      ${(tier.reasons || []).length ? `<ul class="hw-reasons">${tier.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${modelHtml}<p class="muted-line">${esc(seen)}</p>
      <p class="muted-line">No graphics card or no Ollama? You can still plan, track and use tasks. The Day Journal then needs a cloud AI with your own key, or you can skip it.</p></div>`;
  }
  /** One short sentence for screen readers; the full panel is read on demand. */
  function summary(r) {
    if (!r || !r.detected) return 'This computer could not be checked. Everything except the AI still works.';
    const t = r.tier || {}, o = r.detected.ollama || {};
    return `Computer checked: ${t.tier || 'unknown'} level. Local AI: ${o.running ? 'running' : o.installed ? 'installed, not running' : 'not installed'}. Details are below.`;
  }
  async function load(targetId) {
    const box = document.getElementById(targetId); if (!box) return;
    // The result is announced through a status region that already exists when its text changes (a node inserted with role=status is often missed).
    box.innerHTML = '<div class="sr-only" role="status" id="hwStatus"></div><div id="hwBody"><p class="muted-line">Checking this computer…</p></div>';
    setTimeout(() => { const st = document.getElementById('hwStatus'); if (st) st.textContent = 'Checking this computer…'; }, 50);
    let r = null; try { r = await window.studyflow?.detectHardware?.({ ollamaUrl: window.SFApp?.state?.()?.settings?.ollamaUrl }); } catch { r = null; }
    const again = document.getElementById(targetId); if (!again) return;
    const body = again.querySelector('#hwBody') || again; body.innerHTML = html(r);
    const st = again.querySelector('#hwStatus'); if (st) st.textContent = summary(r);
  }
  window.SFHwPanel = { html, load, summary };
})();

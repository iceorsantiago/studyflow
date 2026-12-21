// Priorities page: every open task ranked by risk with the reason, a realistic plan for today and a workload check.
// All of it is plain code in priority.js (unit-tested); the AI is not involved in ranking.
(function () {
  'use strict';
  const A = window.SFApp, P = window.SFPriority;
  if (!A || !P) return;
  const { safe, heading, toast, audit, persist } = A;
  const S = () => A.state(), today = () => A.today();
  const short = (t) => (String(t).length > 48 ? `${String(t).slice(0, 45).trimEnd()}…` : String(t));
  const friendly = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : d);
  const RISKS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

  function ctx() {
    const s = S(), study = Number(s.settings?.dailyMaxStudyHours) || 4;
    return { today: today(), now: new Date(), mode: s.mode || 'academic', subjects: s.subjects || [], tasks: s.tasks || [], carryOver: (s.carryOver || []).filter((c) => !c.resolved), freeHoursPerDay: Math.max(1, Math.min(8, study)), objectives: (s.objectives || []).filter((o) => o.status === 'active').map((o) => ({ title: o.title, track: o.area })) };
  }
  function render() {
    const s = S(), c = ctx(), open = (s.tasks || []).filter((t) => !t.done && !t.cancelled);
    const ranked = P.rankTasks(open, c), wl = P.workload(open, c), plan = P.dailyPlan(ranked, { today: today(), availableHours: c.freeHoursPerDay + 1, dailyMaxFocusHours: c.freeHoursPerDay });
    const byId = new Map(ranked.map((r) => [r.id, r]));
    const rows = ranked.slice(0, 40).map((r) => `<div class="sv-rank"><span class="sv-risk ${r.risk}">${r.risk}</span><div class="list-main"><strong>${r.rank}. ${safe(r.title)}</strong><span>${r.due ? `due ${safe(friendly(r.due))}${r.daysLeft != null ? ` (${r.daysLeft < 0 ? `${-r.daysLeft} d overdue` : `${r.daysLeft} d left`})` : ''}` : 'no deadline'} · about ${r.effortHours} h${r.flags && r.flags.estimated ? ' (estimate)' : ''}</span><details><summary>Why this rank</summary><div class="sv-small">${r.reasons.map((x) => `<div>• ${safe(x)}</div>`).join('')}</div></details></div>
      <select data-pr-risk="${safe(r.id)}" aria-label="Override risk for ${safe(r.title)}"><option value="">Auto</option>${RISKS.map((k) => `<option ${((s.tasks || []).find((t) => t.id === r.id) || {}).riskOverride === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>`).join('');
    const blocks = plan.blocks.map((b) => b.type === 'break' ? `<div class="list-row"><div class="list-main"><span>Break · ${b.hours} h</span></div></div>` : `<div class="list-row"><div class="list-main"><strong>${safe((byId.get(b.taskId) || {}).title || b.taskId)}</strong><span>${b.hours} h · ${safe(b.why || '')}</span></div></div>`).join('');
    return `${heading('Priorities', 'Ranked by deadline, consequences, dependencies and your time. Estimates are labelled; you can override any risk.')}
      <div class="page-grid sv-grid">
      <div class="panel-card"><div class="card-title"><div><h2 class="card-h">Today's realistic plan</h2><div class="card-note">At most ${c.freeHoursPerDay} focused hours, with breaks. Nothing impossible is scheduled.</div></div></div>${blocks || '<div class="empty-state">Nothing to plan.</div>'}${plan.deferred.length ? `<p class="sv-small"><strong>Moved later:</strong> ${plan.deferred.map((d) => `${safe(short((byId.get(d.taskId) || {}).title || d.taskId))}${d.suggestedDate ? ` → ${safe(friendly(d.suggestedDate))}` : ''}`).join('; ')}</p>` : ''}${[...plan.warnings, ...wl.warnings].map((w) => `<p class="sv-warn">${safe(w)}</p>`).join('')}</div>
      <div class="panel-card"><div class="card-title"><div><h2 class="card-h">All open tasks</h2><div class="card-note">${open.length} open · ${P.workloadSummary(wl)}</div></div></div>${rows || '<div class="empty-state"><strong>No open tasks.</strong>Say what you have to do in the Day Journal and track it.</div>'}</div></div>`;
  }
  document.addEventListener('change', (e) => {
    const r = e.target.closest('[data-pr-risk]'); if (!r) return;
    const t = (S().tasks || []).find((x) => x.id === r.dataset.prRisk); if (!t) return;
    if (r.value) t.riskOverride = r.value; else delete t.riskOverride;
    audit('Risk overridden', `${t.title}: ${r.value || 'auto'}`, t.id); persist(); A.renderPage(); toast('Saved', r.value ? `Risk set to ${r.value} by you.` : 'Back to automatic.');
  });
  A.registerViews({ Priorities: render });
})();

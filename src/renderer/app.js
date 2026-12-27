(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const C = window.SFCore;
  const { isoDay, addDays } = C;
  const PT = C.platformText(window.studyflow?.platform); // text that depends on the operating system
  // Every displayed date and time follows the app's locale (the same one the date and time pickers use), so a screen never mixes formats.
  const fmtDate = (value, options = { weekday: 'short', month: 'short', day: 'numeric' }) => new Intl.DateTimeFormat(undefined, options).format(new Date(value));
  const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const dayName = () => new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date());
  // datetime-local fields need LOCAL time; toISOString() is UTC and shifted every default and every edit.
  const localInput = (value = new Date()) => { const d = new Date(value); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  // Separate date + time inputs: a datetime-local year segment swallows typed digits and makes the hours hard to edit.
  const dtField = (id, value) => { const v = value ? localInput(value) : ''; return `<div class="dt-pair"><input id="${id}Date" type="date" value="${v.slice(0,10)}" aria-label="Date"><input id="${id}Time" type="time" value="${v.slice(11,16)}" aria-label="Time"></div>`; };
  const readDT = (id) => { const d = document.getElementById(id + 'Date')?.value, t = document.getElementById(id + 'Time')?.value; return d && t ? `${d}T${t}` : ''; };
  const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'; };
  const freshState = () => ({
    schema: 1,
    settings: { startup: false, startupAsked: false, folder: '', watch: true, ollamaUrl: 'http://localhost:11434', ollamaModel: 'qwen2.5:7b', autoModels: true, ollamaEnabled: true, remoteEnabled: false, geminiFallback: false, modules: { academic: true, fitness: false, career: false, technical: false, personal: true, tasks: true }, modulesChosen: false, quietStart: '22:30', quietEnd: '07:00', llmProvider: 'ollama', llmDefaultsV2: true, voiceAutoProcess: false, voiceDefaultsV2: true, voiceLanguage: 'auto', claudeModel: 'claude-opus-5-5', geminiModel: 'gemini-3.8-flash', weeklyTarget: 13.5, sleepTarget: 7, dailyMaxStudyHours: 4, collapsedNav: false, pinnedContext: false, categories: [...C.DEFAULT_CATEGORIES], briefs: true, briefTime: '08:00', checkinTime: '21:00', compactConfirm: true, spacedReview: true, weeklyReviewAuto: true, encryptAtRest: false },
    subjects: [],
    sessions: [], activeSessionId: null, tasks: [], plans: [], assessments: [], goals: [], documents: [], ignoredSources: [], aiQueue: [], meetings: [], journals: [], wellbeing: [], reflections: [], profile: { facts: [] }, journalTab: 'log', reflectDraft: '', journalDraft: '', journalDate: '', scheduleSeeded: false, audit: [], currentPage: 'Home', selectedSubjectId: null, contextOpen: false, contextPinned: false, recoveryNotice: null, pendingQuestions: [], weeklyReviews: [], weeklyDraft: null, cleanExit: false
  });

  let state = freshState();
  const core = C.createCore({ getState: () => state });
  const cats = () => core.categories();
  window.SFApp = { state: () => state, fieldError: (...a) => fieldError(...a), core, today: () => isoDay(), uid, safe: (t) => safe(t), heading: (...a) => heading(...a), section: (...a) => section(...a), openModal: (h) => openModal(h), closeModal: () => closeModal(), toast: (...a) => toast(...a), audit: (...a) => audit(...a), persist: () => persist(), renderPage: () => renderPage(), modalShell: (...a) => modalShell(...a), openSupport: () => openSupportDialog(), registerViews: (v) => { Object.assign(extraViews, v); }, callLLM: (...a) => callLLM(...a) };
  let saveTimer;
  let lastPersisted = 0;
  let idlePromptFor = '';
  let pageStack=['Home'];
  let pageStackIndex=0;
  let bootId = '';
  const idlePromptThresholdSeconds = 300;
  // Pages merged or renamed by the beta audit; saved navigation from older versions lands on the new home of each.
  const PAGE_MOVES = { 'Your Day': 'Your Week', 'Activity Now': 'Activity', 'Study Library': 'Your Subjects', Insights: 'Reports' };

  // Set when the data file exists but cannot be used. Nothing is saved then, and a blocking screen explains why.
  let blocked = null;
  // What the main process had to leave out when it loaded the file (shown once on Home).
  let loadRepairs = null;
  // Set at load when a timer has been running longer than the threshold (Settings), so the recovery dialog opens.
  let staleTimer = null;
  async function load() {
    let loaded = null;
    if (window.studyflow?.desktop) {
      let result;
      try { result = await window.studyflow.load(); } catch (error) { result = { status: 'blocked', kind: 'damaged', message: cleanError(error) }; }
      if (result?.status === 'blocked') { blocked = result; return false; }
      loaded = result?.status === 'ok' ? result.data : null;
      if (result?.repairs?.problems?.length) loadRepairs = result.repairs;
      try { bootId = await window.studyflow.bootId(); } catch {}
    } else {
      const raw = localStorage.getItem('studyflow-data');
      try { loaded = JSON.parse(raw || 'null'); } catch { blocked = { status: 'blocked', kind: 'damaged', message: 'The saved data could not be read.' }; return false; }
      if (loaded && loaded.schema === 1) { const r = C.validateState(loaded, { repair: true }); if (r.problems.length) { loadRepairs = { problems: r.problems, kept: null }; loaded = r.data; } }
      if (loaded && loaded.schema !== 1) { blocked = { status: 'blocked', kind: loaded.schema > 1 ? 'newer-schema' : 'unknown-schema', message: `Saved data has format ${JSON.stringify(loaded.schema ?? null)}.` }; return false; }
    }
    if (!loaded && window.studyflow?.envDefaults) { try { const env = await window.studyflow.envDefaults(); if (env.ollamaUrl) state.settings.ollamaUrl = env.ollamaUrl; } catch {} }
    if (loaded) {
      const defaults = freshState();
      state = { ...defaults, ...loaded, settings: { ...defaults.settings, ...(loaded.settings || {}) } };
      if (!Array.isArray(state.subjects) || !state.subjects.length) state.subjects = defaults.subjects;
      try { window.SFLifecycle?.ensureLifecycle(state, { today: isoDay() }); } catch (e) { console.warn('lifecycle', e); }
      // The recovery banner is for a crash or a reboot, not for every normal quit with a timer running.
      const running = activeSession();
      const crashed = loaded.cleanExit === false || (bootId && loaded.bootId && loaded.bootId !== bootId);
      const staleHours = Number(state.settings.staleTimerHours) > 0 ? Number(state.settings.staleTimerHours) : 8;
      if (running && running.status === 'running' && crashed) {
        state.recoveryNotice = `Recovered "${running.activity}" from its saved start time. Confirm the actual end time if the computer was off.`;
      } else if (state.recoveryNotice && !crashed) state.recoveryNotice = null;
      // A timer left running across a normal quit and found much later: ask when it really ended.
      if (running && running.status === 'running' && activeSeconds(running) > staleHours * 3600) {
        staleTimer = { lastSeen: loaded.updatedAt && loaded.updatedAt > running.startedAt ? loaded.updatedAt : null };
        state.recoveryNotice = `"${running.activity}" has been running for ${formatDuration(activeSeconds(running), false)}. Confirm when it actually ended.`;
      }
      // A profile that never stored a choice keeps everything it had; one that never chose (all off) gets the new defaults.
      window.SFModules?.upgradeLoaded(state.settings);
      if (loaded.settings?.geminiFallback === undefined) state.settings.geminiFallback = true;
      if (loaded.settings?.voiceAutoProcess === undefined) state.settings.voiceAutoProcess = true;
      migrate(loaded);
      try { window.SFTour?.migrateOnboarding(state.settings, state); } catch (e) { console.warn('onboarding migration', e); }
    } else {
      // A first run has no saved file: it still needs its mode and semester lists (the Vacation page read an empty mode).
      try { window.SFLifecycle?.ensureLifecycle(state, { today: isoDay() }); } catch (e) { console.warn('lifecycle', e); }
    }
    state.cleanExit = false; state.bootId = bootId;
    state.currentPage = PAGE_MOVES[state.currentPage] || state.currentPage;
    state.settings.weeklyTarget = Number(state.settings.weeklyTarget) || 13.5;
    await Promise.race([refreshKeyStatus(), new Promise((r) => setTimeout(r, 2500))]);
    if (state.settings.llmProvider === 'claude' && !keys.claude && !keys.gemini) state.settings.llmProvider = 'gemini';
    if (!state.settings.geminiModel) state.settings.geminiModel = 'gemini-3.8-flash';
    // Voice now works from every tab and goes straight to the review, so processing on stop is the default.
    if (!state.settings.voiceDefaultsV2) { state.settings.voiceAutoProcess = true; state.settings.voiceDefaultsV2 = true; }
    // The old default "en" made the engine write Spanish speech in English (whisper -l en): move it to auto once.
    if (!state.settings.voiceDefaultsV3) { if (!state.settings.voiceLanguage || state.settings.voiceLanguage === 'en') state.settings.voiceLanguage = 'auto'; state.settings.voiceDefaultsV3 = true; }
    // One-time switch to the AI that passed live testing. Saved cloud keys stay available in Settings.
    if (!state.settings.llmDefaultsV2) { Object.assign(state.settings, { llmProvider: 'ollama', ollamaEnabled: true, ollamaModel: state.settings.ollamaModel || 'qwen2.5:7b', llmDefaultsV2: true }); persist(); }
    // No folder is stored until the person picks one (no absolute home path in the data file). A Windows path left in older data is dropped.
    if (/^[A-Za-z]:[\\/]/.test(state.settings.folder || '')) state.settings.folder = '';
    return !!loaded;
  }
  // One-time upgrades of data saved by earlier versions.
  function migrate(loaded) {
    const s = state.settings;
    if (!state.profile || typeof state.profile !== 'object' || !Array.isArray(state.profile.facts)) state.profile = { facts: [] };
    state.profile.facts = state.profile.facts.filter((f) => f && typeof f.text === 'string' && f.text.trim());
    // Domains (once): every tracked thing gets its domain, and the Social items are added to data saved by an older version (a new profile starts empty).
    if (!s.domainsV1) {
      s.domainsV1 = true;
      if (!Array.isArray(s.domains) || !s.domains.length) s.domains = C.DEFAULT_DOMAINS.map((d) => ({ ...d }));
      for (const x of state.subjects || []) if (!x.domain) x.domain = core.domainOf(x);
      if (Array.isArray(loaded.subjects) && loaded.subjects.length) for (const it of C.DEFAULT_ITEMS) if (!(state.subjects || []).some((x) => C.plain(x.name) === C.plain(it.name))) state.subjects.push({ id: uid(), name: it.name, short: it.name, aliases: [...it.aliases], kind: 'project', projectKind: 'item', domain: it.domain, role: '', color: PALETTE[state.subjects.length % PALETTE.length], symbol: it.name[0], priority: 'Steady', target: 0, gradeMode: 'none', earned: null, pass: null });
    }
    // Open deadlines saved without a subject whose title clearly names one get it, once (recorded in the audit).
    if (!s.taskSubjectsV1) {
      s.taskSubjectsV1 = true;
      for (const t of state.tasks || []) { if (t.done || t.subjectId || !t.title) continue; const sub = core.subjectIn(t.title); if (sub) { t.subjectId = sub.id; audit('Subject added to a task', `${t.title} → ${sub.name}`, t.id); } }
    }
    // Categories became editable: start from the defaults plus anything already used, so no record loses its category.
    if (!Array.isArray(loaded.settings?.categories)) {
      const used = [...new Set((state.sessions || []).map((x) => x.category).filter(Boolean))];
      s.categories = [...C.DEFAULT_CATEGORIES, ...used.filter((c) => !C.DEFAULT_CATEGORIES.includes(c))];
    }
    // Objective and habit time that an older version filed under "Study" gets its own category back (the old one is kept as categoryWas).
    try { const fixed = OBJ()?.repairCategories?.(state) || 0; if (fixed) audit('Categories corrected', `${fixed} objective or habit record(s) were filed under Study and no longer count as study time`); } catch { /* leave the data as it is */ }
    state.goals = state.goals || [];
    for (const g of state.goals) {
      if (g.metric) continue;
      if (g.id === 'pass-all') { g.metric = { kind: 'subjects-passing' }; g.target = '6/10 or higher in each'; }
      else if (g.id === 'study-target') { g.metric = { kind: 'study-week' }; g.target = 'Weekly study target'; }
      else g.metric = { kind: 'manual' };
      g.createdAt = g.createdAt || new Date().toISOString();
    }
    // Autostart used to switch itself on at first launch. Ask once instead (the answer replaces the old default).
    if (loaded.settings && loaded.settings.startupAsked === undefined) s.startupAsked = false;
    state.pendingQuestions = (state.pendingQuestions || []).filter((q) => q.date >= isoDay());
  }

  function persist() {
    if (blocked) return;
    state.updatedAt = new Date().toISOString();
    const snapshot = JSON.stringify(state);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        if (window.studyflow?.desktop) await window.studyflow.save(state);
        else localStorage.setItem('studyflow-data', snapshot);
        lastPersisted = Date.now();
        setSaveProblem(null);
      } catch (error) { setSaveProblem(C.saveErrorText(error)); }
      scheduleExports();
    }, 100);
  }
  // One persistent banner while saving fails (not a toast per save); it goes away after the next good save.
  let saveProblem = null;
  function setSaveProblem(reason) {
    if (reason === saveProblem) return;
    saveProblem = reason;
    let banner = $('#saveBanner');
    if (!reason) { banner?.remove(); return; }
    if (!banner) { banner = document.createElement('div'); banner.id = 'saveBanner'; banner.className = 'save-banner'; banner.setAttribute('role', 'alert'); $('#content').before(banner); }
    banner.innerHTML = `<strong>Changes are not being saved.</strong> <span>${safe(reason)}</span> <button class="secondary-button small-button" data-action="retry-save">Retry</button>`;
  }
  // The calendar file and the bar status follow the data; both are written by the main process.
  let exportTimer, calendarPath = '';
  function scheduleExports() {
    clearTimeout(exportTimer);
    exportTimer = setTimeout(() => {
      if (!window.studyflow?.desktop) return;
      window.studyflow.writeCalendar?.(core.buildIcs()).then((p) => { calendarPath = p || calendarPath; }).catch(() => {});
      writeBarStatus();
    }, 1500);
  }
  function writeBarStatus() { try { window.studyflow?.writeStatus?.(JSON.stringify(core.barStatus(activeSession()))); } catch {} }

  function activeSession() { return state.sessions.find(s => s.id === state.activeSessionId) || null; }
  function activeSeconds(session, at = Date.now()) {
    if (!session) return 0;
    const end = session.endedAt ? new Date(session.endedAt).getTime() : at;
    let ms = Math.max(0, end - new Date(session.startedAt).getTime());
    for (const pause of session.pauses || []) {
      const pauseEnd = pause.endedAt ? new Date(pause.endedAt).getTime() : at;
      ms -= Math.max(0, pauseEnd - new Date(pause.startedAt).getTime());
    }
    return Math.max(0, Math.floor(ms / 1000));
  }
  function formatDuration(seconds, withHours = true) {
    const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
    return withHours ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${h}h ${String(m).padStart(2, '0')}m`;
  }
  const isStudy = core.isStudy;
  const activeSecondsInRange = core.activeSecondsInRange;
  const hoursInRange = core.hoursInRange;
  function subjectHoursInRange(subjectId, start, end, studyOnly = false) {
    return hoursInRange(start, end, session => sessionSubjectIds(session).includes(subjectId) && (!studyOnly || isStudy(session)));
  }
  const thisWeekRange = () => core.weekRange();
  const holidayOn = core.holidayOn, cancelledOn = core.cancelledOn, plansOn = core.plansOn;
  function availableStudyHours(dateString) {
    const sleep=Math.min(12,Math.max(4,Number(state.settings.sleepTarget)||7));const commitments=plansOn(dateString).filter(p=>p.category!=='Study'&&p.category!=='Sleep');
    const ranges=commitments.filter(p=>p.time).map(p=>{const start=Number(p.time.slice(0,2))*60+Number(p.time.slice(3,5));return [start,start+Number(p.duration||1)*60];}).sort((a,b)=>a[0]-b[0]);let occupied=0,latest=-1;for(const [start,end] of ranges){if(end<=latest)continue;occupied+=end-Math.max(start,latest);latest=Math.max(latest,end);}occupied+=commitments.filter(p=>!/^\d{1,2}:\d{2}$/.test(p.time||'')&&!p.allDay).reduce((n,p)=>n+(Number(p.duration)||1)*60,0);
    const studyAlready=plansOn(dateString).filter(p=>p.category==='Study').reduce((n,p)=>n+(Number(p.duration)||0),0);const waking=24-sleep-occupied/60;return Math.max(0,Math.min(Number(state.settings.dailyMaxStudyHours)||4,waking)-studyAlready);
  }
  function weekStudyHours() { const [a,b] = thisWeekRange(); return hoursInRange(a,b,isStudy); }
  function safe(text) { return String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function isLoopbackEndpoint(value) { try { return ['localhost','127.0.0.1','[::1]','::1'].includes(new URL(value).hostname); } catch { return false; } }
  // A toast can carry one action ("Undo"). Problems (errors) use role=alert, stay until dismissed and say so;
  // other toasts pause their timer while the pointer or keyboard focus is on them.
  const ERROR_TITLE = /^(not |could not|couldn.?t|can.?t|cannot|failed|error|that did not|restore (failed|stopped)|no ai|connect an ai|key not|still |write |tell me|paste |set up voice|check |only |setup file could not|please|pick |choose |enter |add a |too |result not|voice setup failed|that is not|this is not|nothing to)/i;
  function toast(title, detail = '', { action = null, error = ERROR_TITLE.test(String(title)) } = {}) {
    const node = document.createElement('div'); node.className = `toast${error ? ' is-error' : ''}`; node.setAttribute('role', error ? 'alert' : 'status');
    node.innerHTML = `<strong>${safe(title)}</strong>${detail ? `<small>${safe(detail)}</small>` : ''}`;
    if (action) { const b = document.createElement('button'); b.className = 'toast-action'; b.textContent = action.label; b.addEventListener('click', () => { node.remove(); action.run(); }); node.append(b); }
    if (error) { const x = document.createElement('button'); x.className = 'toast-close'; x.textContent = 'Dismiss'; x.addEventListener('click', () => node.remove()); node.append(x); }
    const region = $('#toastRegion'); region.append(node); while (region.children.length > 3) region.firstElementChild.remove();
    // Errors stay on screen longer (and stay announced as alerts) but still leave by themselves; Dismiss and hover/focus pause remain.
    // The timer waits (2 s at a time) while the pointer is over the toast or focus is inside it, so it is never taken away mid-read.
    const wait = error ? 14000 : action ? 9000 : 3800;
    const tick = () => { if (!node.isConnected) return; if (node.matches(':hover,:focus-within')) setTimeout(tick, 2000); else node.remove(); };
    setTimeout(tick, wait);
  }
  function audit(action, detail, entityId = '') { state.audit.unshift({ id: uid(), at: new Date().toISOString(), action, detail, entityId }); state.audit = state.audit.slice(0, 500); }
  function removeIndexedSource(filePath, sourceName='source file', ignorePath=true) {
    state.aiQueue=state.aiQueue.filter(q=>q.entityId!==filePath);
    state.assessments=state.assessments.filter(a=>a.sourcePath!==filePath);
    for(const subject of state.subjects){subject.units=(subject.units||[]).map(u=>typeof u==='string'?{id:uid(),name:u,topics:[]}:u).map(u=>({...u,topics:(u.topics||[]).filter(t=>t.sourcePath!==filePath&&!(t.evidence||[]).some(e=>e.sourcePath===filePath)).map(t=>({...t,evidence:(t.evidence||[]).filter(e=>e.sourcePath!==filePath)}))})).filter(u=>!(u.sourcePath===filePath&&!(u.topics||[]).length));}
    state.documents=state.documents.filter(d=>d.path!==filePath);
    if(ignorePath&&!state.ignoredSources.includes(filePath))state.ignoredSources.push(filePath);
    audit('Indexed source removed',`${sourceName}; extracted text and linked records removed. Original file kept.`,filePath);
  }
  // Explanations live in tooltips (and on the Help page) so the screen is for the records themselves.
  const info = (text) => text ? `<button type="button" class="info-dot" data-tip="${safe(text)}" aria-label="More information" aria-description="${safe(text)}">i</button>` : '';
  function heading(title, subtitle = '', actions = '') {
    return `<div class="page-heading"><div class="heading-title"><h1>${title}</h1>${info(subtitle)}</div><div class="heading-actions">${actions}</div></div>`;
  }
  function section(title, subtitle = '', action = '') {
    return `<div class="section-header"><div class="heading-title"><h2 class="section-title">${title}</h2>${info(subtitle)}</div>${action}</div>`;
  }
  function cardTitle(title, note = '', action = '') { return `<div class="card-title"><div><h2 class="card-h">${title}</h2>${note ? `<div class="card-note">${note}</div>` : ''}</div>${action}</div>`; }
  const subjectById = core.subjectById;
  const sessionSubjectIds = core.sessionSubjectIds;
  function sessionSubjectLabel(session) { return sessionSubjectIds(session).map(nameForSubject).join(' + '); }
  const gradePoints = core.gradePoints;
  const nameForSubject = core.nameForSubject;
  const belowPass = () => core.activeSubjects().filter((s) => { const p = gradePoints(s); return p != null && p < core.passOf(s); });
  const grade = (v, o) => core.formatGrade(v, o);
  // The categories the person actually uses most (last 60 days), topped up from the list in Settings.
  function topCategories(n = 5) {
    const since = Date.now() - 60 * 86400000, count = {};
    for (const s of state.sessions) if (s.startedAt && new Date(s.startedAt).getTime() >= since && cats().includes(s.category)) count[s.category] = (count[s.category] || 0) + 1;
    return [...new Set([...Object.entries(count).sort((a, b) => b[1] - a[1]).map(([c]) => c), ...cats()])].slice(0, n);
  }
  // The single next thing with a date: a task, an assessment or a goal.
  // A task's subject: the saved one, or the subject its title names (typos included), so a deadline saved without a
  // subject still lands with its class. Display only; nothing is changed in the data.
  const taskSubjectId = (t) => t.subjectId || core.subjectIn(t.title || '')?.id || '';
  // The class a deadline belongs to that day: same subject, at its time (or any time when it has none); a lab
  // deadline prefers the lab session.
  function classFor(task, date) {
    const sid = taskSubjectId(task); if (!sid) return null;
    const own = plansOn(date).filter((p) => p.category === 'Class' && p.subjectId === sid && /^\d{1,2}:\d{2}$/.test(p.time || ''));
    if (!own.length) return null;
    const timed = task.time && /^\d\d:\d\d$/.test(task.time) ? own.filter((p) => task.time >= p.time.padStart(5, '0') && task.time < addHours(p.time, Number(p.duration) || 1)) : own;
    if (!timed.length) return null;
    const lab = /\b(lab|laboratorio)\b/i.test(task.title || '');
    return timed.find((p) => /lab/i.test(`${p.title} ${p.sub || ''}`) === lab) || timed[0];
  }
  // Every dated thing still ahead (open tasks and deadlines, ungraded assessments, goals), soonest first.
  function upcomingDeadlines(days = 3650) {
    const today = isoDay(), last = addDays(today, days);
    const items = [
      ...state.tasks.filter((t) => !t.done && t.due && t.due >= today && t.due <= last).map((t) => ({ title: t.title, due: t.due, time: t.time || '', endTime: t.endTime || '', label: C.KIND_LABEL[t.kind] || 'Due', kind: t.kind || 'other', priority: t.priority || 'normal', details: t.details || '', subjectId: t.subjectId || '', sub: t.subjectId ? nameForSubject(t.subjectId) : 'Task', type: 'task', id: t.id })),
      ...state.assessments.filter((a) => a.due && a.due >= today && a.due <= last && (a.points == null || a.points === '')).map((a) => ({ title: a.title, due: a.due, time: '', label: 'Exam', kind: 'exam', priority: 'high', details: '', subjectId: a.subjectId || '', sub: `${nameForSubject(a.subjectId)} · assessment`, type: 'assessment', id: a.id })),
      ...state.goals.filter((g) => g.due && g.due >= today && g.due <= last && g.status !== 'Done').map((g) => ({ title: g.title, due: g.due, time: '', label: 'Goal', kind: 'goal', priority: 'normal', details: '', subjectId: '', sub: 'Goal', type: 'goal', id: g.id }))
    ];
    return items.sort((a, b) => a.due.localeCompare(b.due) || (a.time || '99').localeCompare(b.time || '99') || (a.priority === 'high' ? -1 : 0) - (b.priority === 'high' ? -1 : 0));
  }
  function nextDeadline() { return upcomingDeadlines()[0] || null; }
  const timeRange = (t) => (t?.time ? `${t.time}${t.endTime ? `–${t.endTime}` : ''}` : '');
  const daysUntil = (iso) => Math.round((new Date(`${iso}T12:00:00`) - new Date(`${isoDay()}T12:00:00`)) / 86400000);
  const whenText = (x) => { const d = daysUntil(x.due); return `${d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d < 7 ? fmtDate(`${x.due}T12:00:00`, { weekday: 'long' }) : `${fmtDate(`${x.due}T12:00:00`, { weekday: 'short', month: 'short', day: 'numeric' })}`}${x.time ? ` ${timeRange(x)}` : ''}${d >= 2 ? ` · in ${d} days` : ''}`; };
  // Exams, quizzes and presentations today or tomorrow, and anything important due today: shown above everything on Home.
  function deadlineAlerts() { return upcomingDeadlines(1).filter((x) => (['exam', 'quiz', 'presentation'].includes(x.kind) || (x.priority === 'high' && daysUntil(x.due) === 0))); }
  // Home: the next seven days in small, classes by time and deadlines, so the week is visible without leaving Home.
  function homeWeekStrip() {
    const today = isoDay(), days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
    if (!state.plans.length && !state.tasks.some((t) => !t.done && t.due)) return '';
    const cols = days.map((d) => {
      const items = [];
      for (const p of plansOn(d).filter((x) => /^\d{1,2}:\d{2}$/.test(x.time || '')).sort((a, b) => a.time.padStart(5, '0').localeCompare(b.time.padStart(5, '0')))) {
        const due = state.tasks.filter((t) => !t.done && t.due === d && classFor(t, d)?.id === p.id);
        items.push(`<li style="--item-color:${p.color || subjectById(p.subjectId)?.color || '#83a7d6'}"><i>${safe(p.time.padStart(5, '0'))}–${safe(addHours(p.time, Number(p.duration) || 1))}</i><span>${safe(p.title)}</span>${due.map((t) => `<b class="mini-due${t.priority === 'high' ? ' is-high' : ''}">${t.time ? `${safe(timeRange(t))} ` : ''}${safe(C.KIND_LABEL[t.kind] || 'Due')}: ${safe(t.title)}</b>`).join('')}</li>`);
      }
      for (const t of state.tasks.filter((x) => !x.done && x.due === d && !classFor(x, d))) items.push(`<li class="is-due${t.priority === 'high' ? ' is-high' : ''}"><i>${safe(t.time ? `${timeRange(t)} · ${C.KIND_LABEL[t.kind] || 'Due'}` : C.KIND_LABEL[t.kind] || 'Due')}</i><span>${safe(t.title)}</span></li>`);
      const more = items.length > 5 ? `<li class="more">+${items.length - 4} more</li>` : '';
      return `<button class="wk-col${d === today ? ' is-today' : ''}" data-nav="Your Week"><span class="wk-col-head">${d === today ? 'Today' : safe(fmtDate(`${d}T12:00:00`, { weekday: 'short' }))} <small>${new Date(`${d}T12:00:00`).getDate()}</small><span class="sr-only">, ${safe(fmtDate(`${d}T12:00:00`, { weekday: 'long', month: 'long', day: 'numeric' }))}</span></span><ul>${items.length ? (items.length > 5 ? items.slice(0, 4).join('') + more : items.join('')) : '<li class="free">Free</li>'}</ul></button>`;
    }).join('');
    return `<div class="home-week" aria-label="This week">${cols}</div>`;
  }
  // Modules (see modules.js): a new profile starts with none on; Home says so once instead of showing everything.
  const modOn = (key) => { const M = window.SFModules; if (!M) return true; return key === 'objectives' ? ['fitness', 'career', 'technical', 'personal'].some((k) => M.isOn(state.settings, k)) : M.isOn(state.settings, key); };
  function modulesNotice() {
    const M = window.SFModules; if (!M || M.anyOn(state.settings)) return '';
    return `<div class="notice-line" id="modulesNotice"><strong>No parts of StudyFlow are switched on.</strong> Home, Day Journal, Activity, Goals and Reports always work. Switch on what you use: Academic (subjects, Planner, Semester, Priorities, Vacation), Tasks and calendar (Tasks, Your Week, Calendar), Well-being and personal growth (the Well-being page), or Fitness, Career and Technical learning objectives. <button class="primary-button small-button" data-action="open-modules">Choose modules</button></div>`;
  }
  // A page of a module that is off, reached through a cross-link or a remembered page: say so and offer to switch it on.
  function moduleGate(page) {
    const M = window.SFModules; if (!M || M.pageVisible(state.settings, page)) return '';
    const need = M.PAGE_MODULES[page] || [], labels = need.map((k) => M.MODULES.find((m) => m.key === k)?.label || k);
    const buttons = need.map((k, i) => `<button class="primary-button" data-action="enable-module" data-module="${safe(k)}">Turn on ${safe(labels[i])}</button>`).join(' ');
    return `${heading(page === 'Subject' ? 'Your Subjects' : page, 'This page is switched off')}<div class="panel-card" id="moduleGate" role="region" aria-label="Module is off"><strong>${safe(page === 'Subject' ? 'Your Subjects' : page)} belongs to ${need.length > 1 ? 'these modules' : 'the'} ${safe(labels.join(' or '))}${need.length > 1 ? '' : ' module'}, which ${need.length > 1 ? 'are' : 'is'} off.</strong><p>Turn ${need.length > 1 ? 'one' : 'it'} on to use this page. Your records are not touched either way, and you can change it again in Settings.</p><div class="modal-actions" style="justify-content:flex-start">${buttons} <button class="secondary-button" data-nav="Home">Not now</button></div></div>`;
  }
  function applyNav() {
    const M = window.SFModules; if (!M) return;
    $$('.nav-item[data-page]').forEach((b) => { b.hidden = !M.pageVisible(state.settings, b.dataset.page); });
    $$('.nav-group').forEach((g) => { g.hidden = ![...g.querySelectorAll('.nav-item[data-page]')].some((b) => !b.hidden); });
  }
  function modulesSettingsHtml() {
    const M = window.SFModules, cur = M.current(state.settings);
    return `${section('Modules', 'Switch on only what you use. Pages and Home cards of a module that is off are hidden; your records stay.')}<div class="panel-card" id="modulesCard">${M.MODULES.map((m) => toggleRow(`mod_${m.key}`, m.label, m.text, cur[m.key])).join('')}</div>`;
  }
  function comingUpCard() {
    const items = upcomingDeadlines(14).slice(0, 4);
    const rows = items.map((x) => { const d = daysUntil(x.due); return `<li class="due-row${d <= 1 ? ' is-soon' : ''}${x.priority === 'high' ? ' is-high' : ''}"><span class="due-kind">${safe(x.label)}</span><div><strong>${safe(x.title)}</strong><small>${safe(whenText(x))}${x.subjectId ? ` · ${safe(nameForSubject(x.subjectId))}` : ''}</small></div></li>`; }).join('');
    return `<section class="panel-card stat-card coming-up" id="homeDeadline"><span class="stat-label">Coming up</span>${items.length ? `<ul class="due-list">${rows}</ul>` : '<strong>Nothing dated</strong><small>Say "I have a quiz on Thursday at 10" or "the project is due Friday".</small>'}<button class="text-button" data-nav="Your Week">Your week →</button></section>`;
  }

  // ---- Objectives and tasks on Home and Your Week: every number comes from SFObjectives.progress, never recomputed here.
  const OBJ = () => window.SFObjectives || null;
  const objSubject = (o) => o?.subject || o || {};
  function objectiveList() { try { return (OBJ()?.listObjectives?.(state) || []).map(objSubject).filter((s) => s.id && s.objective?.active !== false && !s.archived); } catch { return []; } }
  function objProgress(id) { try { return OBJ()?.progress?.(state, id, isoDay())?.week || null; } catch { return null; } }
  function objOccurrences(from, to) { try { return OBJ()?.occurrences?.(state, from, to) || []; } catch { return []; } }
  const hrs = (n) => `${(Math.round((Number(n) || 0) * 10) / 10).toString()}`;
  // Done / Skip (or the result and an Undo) for one session = planId + date.
  function objButtons(planId, date, status) {
    const key = safe(`${planId}|${date}`);
    if (status === 'done') return `<span class="obj-state is-done">✓ Done</span><button class="text-button" data-obj-undo="${key}">Undo</button>`;
    if (status === 'skipped') return `<span class="obj-state is-skipped">Skipped</span><button class="text-button" data-obj-undo="${key}">Undo</button>`;
    return `<button class="small-button primary-button" data-obj-done="${key}" aria-label="Mark session done">Done</button><button class="text-button" data-obj-skip="${key}">Skip</button>`;
  }
  const taskDueText = (t, today) => { if (!t.due) return 'No date'; const d = daysUntil(t.due); return d < 0 ? `Overdue · ${fmtDate(`${t.due}T12:00:00`, { month: 'short', day: 'numeric' })}` : d === 0 ? `Today${t.time ? ` ${t.time}` : ''}` : d === 1 ? `Tomorrow${t.time ? ` ${t.time}` : ''}` : fmtDate(`${t.due}T12:00:00`, { weekday: 'short', month: 'short', day: 'numeric' }); };
  function homeObjectivesCard() {
    const today = isoDay(), objs = objectiveList();
    const sessions = objOccurrences(today, today).filter((o) => o.status !== 'moved');
    const rows = objs.map((s) => {
      const w = objProgress(s.id), mine = sessions.filter((o) => o.objectiveId === s.id);
      const goal = w ? w.target : Number(s.timesPerWeek) || 0;
      const line = w ? `${w.done}/${goal} sessions · ${hrs(w.hoursDone)}/${hrs(w.hoursTarget)} h` : 'Not scheduled yet';
      return `<div class="obj-row" data-objective-row="${safe(s.id)}" style="--item-color:${safe(s.color || '#83a7d6')}"><div class="obj-head"><strong>${safe(s.name)}</strong><small>${safe(line)}</small></div>${w ? `<div class="subject-progress" role="progressbar" aria-label="${safe(s.name)} this week" aria-valuenow="${Math.round(w.pct || 0)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${Math.min(100, w.pct || 0).toFixed(0)}%"></span></div>` : `<button class="text-button" data-nav="Objectives">Schedule it →</button>`}${mine.map((o) => `<div class="obj-session"><span>Today${o.time ? ` ${safe(o.time)}` : ''} · ${hrs(o.hours)} h</span>${objButtons(o.planId, o.date || today, o.status)}</div>`).join('')}</div>`;
    }).join('');
    const empty = `<div class="empty-state"><strong>No objectives yet.</strong>Something you want to do every week, like the gym five days a week, shows up here and in Your Week.<br><button class="primary-button small-button" style="margin-top:11px" data-obj-new>Create an objective</button></div>`;
    return `<section class="panel-card home-objectives" id="homeObjectives">${cardTitle('Objectives', 'This week', '<button class="text-button" data-nav="Objectives">All →</button>')}${rows || empty}${rows ? '<button class="text-button" data-obj-new>+ New objective</button>' : ''}</section>`;
  }
  // This week's progress of an objective (the one number every view shows), or null for ordinary subjects.
  const objectiveWeek = (s) => { try { return s && s.objective ? (OBJ()?.progress?.(state, s.id, isoDay())?.week || null) : null; } catch { return null; } };
  function openTasksRanked() {
    const today = isoDay(), open = state.tasks.filter((t) => !t.done && !t.cancelled);
    const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.priority === 'high' ? -1 : 0) - (b.priority === 'high' ? -1 : 0);
    // Overdue first, then today, upcoming and undated; inside a group the priority ranking decides when it is available.
    let order = new Map();
    try { const r = window.SFPriority?.rankTasks?.(open, { today }) || []; r.forEach((x, i) => order.set(x.id, i)); } catch { order = new Map(); }
    const group = (t) => (!t.due ? 3 : t.due < today ? 0 : t.due === today ? 1 : 2);
    return open.sort((a, b) => group(a) - group(b) || (order.has(a.id) && order.has(b.id) ? order.get(a.id) - order.get(b.id) : byDue(a, b)));
  }
  function homeTasksCard() {
    const today = isoDay(), all = openTasksRanked(), list = all.slice(0, 8);
    const rows = list.map((t) => `<div class="task-row${t.priority === 'high' ? ' is-high' : ''}${t.due && t.due < today ? ' is-overdue' : ''}" data-task-row="${safe(t.id)}"><button class="wk-check" data-complete-task="${safe(t.id)}" aria-label="Complete ${safe(t.title)}">○</button><div class="list-main"><strong>${safe(t.title)}</strong><span>${t.priority === 'high' ? 'Important · ' : ''}${safe(taskDueText(t, today))}${t.estimateHours ? ` · ${hrs(t.estimateHours)} h` : ''}${t.subjectId ? ` · ${safe(nameForSubject(t.subjectId))}` : ''}</span></div><button class="wk-x" data-edit-task="${safe(t.id)}" title="Edit or delete" aria-label="Edit ${safe(t.title)}">✎</button></div>`).join('');
    const empty = `<div class="empty-state"><strong>Nothing to do.</strong>Type a task below and press Enter.</div>`;
    return `<section class="panel-card home-tasks" id="homeTasks">${cardTitle('Tasks', all.length ? `${all.length} open` : 'All clear', '<button class="text-button" data-open="addTask">+ Task</button>')}${rows || empty}${all.length > list.length ? `<small class="muted-line">+${all.length - list.length} more in Your Week</small>` : ''}<input id="homeQuickTask" class="quick-task" placeholder="Add a task and press Enter" aria-label="Add a task" maxlength="140"></section>`;
  }
  // Today for every mode: objective sessions, other plans and tasks due today (Home in vacation mode shows it too).
  function homeTodayList() {
    const today = isoDay();
    let items = null;
    try { items = OBJ()?.todayItems?.(state, today) || null; } catch { items = null; }
    if (!items) items = [...plansOn(today).map((p) => ({ type: p.objectiveId ? 'objective' : 'plan', id: p.id, planId: p.id, title: p.title, time: p.time, hours: p.duration, status: 'planned', date: today })), ...state.tasks.filter((t) => !t.done && !t.cancelled && t.due && t.due <= today).map((t) => ({ type: 'task', id: t.id, title: t.title, time: t.time, date: today }))];
    const rows = items.map((x) => {
      if (x.type === 'objective') return `<div class="list-row obj-today"><div class="list-main"><strong>${safe(x.title)}</strong><span>${x.time ? `${safe(x.time)} · ` : ''}${hrs(x.hours)} h · objective</span></div>${objButtons(x.planId || x.id, x.date || today, x.status)}</div>`;
      if (x.type === 'task') return `<div class="list-row${x.status === 'done' ? ' is-done' : ''}"><button class="wk-check" data-complete-task="${safe(x.id)}" aria-label="${x.status === 'done' ? 'Reopen' : 'Complete'} ${safe(x.title)}">${x.status === 'done' ? '✓' : '○'}</button><div class="list-main"><strong>${safe(x.title)}</strong><span>${x.time ? `${safe(x.time)} · ` : ''}task due today</span></div></div>`;
      return `<div class="list-row"><div class="list-main"><strong>${safe(x.title)}</strong><span>${x.time ? `${safe(x.time)}${x.hours ? `–${safe(addHours(x.time, Number(x.hours) || 1))}` : ''}` : 'Any time'}</span></div></div>`;
    }).join('');
    return `<div class="home-today-list" id="homeTodayList"><h3 style="margin:16px 0 6px">Today</h3>${rows ? `<div class="list-rows">${rows}</div>` : '<div class="empty-state">Nothing planned today. Add a task or objective below.</div>'}</div>`;
  }
  window.SFHome = { todayList: () => homeTodayList() };
  document.addEventListener('click', (e) => {
    const bt = e.target.closest?.('[data-obj-done],[data-obj-skip],[data-obj-undo],[data-obj-new]'); if (!bt) return;
    if (bt.hasAttribute('data-obj-new')) { if (window.SFObjectivesPage?.openNew) window.SFObjectivesPage.openNew(); else setPage('Objectives'); return; }
    const kind = bt.hasAttribute('data-obj-done') ? 'done' : bt.hasAttribute('data-obj-skip') ? 'skipped' : 'undo';
    const [planId, date] = String(bt.dataset.objDone || bt.dataset.objSkip || bt.dataset.objUndo).split('|');
    const O = OBJ(); if (!O) return toast('Objectives are not available');
    const plan = state.plans.find((p) => p.id === planId), name = plan?.title || 'Session';
    let result = null;
    withUndo(kind === 'done' ? 'Session done' : kind === 'skipped' ? 'Session skipped' : 'Session reset', name, () => { result = kind === 'undo' ? O.undoLog(state, planId, date) : O.logSession(state, planId, date, kind, { today: isoDay(), now: new Date(), uid }); });
    if (result && result.ok === false) toast('Could not update the session', result.error || '');
    else if (kind === 'done') catEvent(plan?.objectiveId ? 'goal-done' : 'task-done');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target?.id !== 'homeQuickTask') return;
    e.preventDefault();
    const title = e.target.value.trim(); if (!title) return;
    const T = window.SFTaskOps, r = T ? T.createTask(state, { title }, { today: isoDay(), uid }) : (state.tasks.unshift({ id: uid(), title, subjectId: '', due: null, kind: 'other', time: '', endTime: '', priority: 'normal', done: false, createdAt: new Date().toISOString() }), { ok: true });
    if (!r.ok) return toast('Not added', r.error);
    audit('Task added', title); persist(); renderPage(); toast('Task added', title);
    $('#homeQuickTask')?.focus();
  });
  // Week header: "Gym 2/5 this week" per objective, from the same progress numbers as Home.
  function weekObjectiveHeader() {
    const rows = objectiveList().map((s) => { const w = objProgress(s.id); return w ? `<span class="obj-chip${w.done >= w.target ? ' is-met' : ''}" style="--item-color:${safe(s.color || '#83a7d6')}"><b>${safe(s.name)}</b> ${w.done}/${w.target} this week · ${hrs(w.hoursDone)}/${hrs(w.hoursTarget)} h</span>` : ''; }).join('');
    return rows ? `<div class="obj-week" id="weekObjectives">${rows}</div>` : '';
  }

  // ---- Home: one screen, no scrolling. Today, the speak box, the next deadline and the week's study hours.
  // Shown until setup is finished or explicitly skipped; the tour button is always there. The support line stays visible.
  function setupBanner() {
    const tour = '<button class="text-button tour-link" data-action="start-tour">Take the tour</button>';
    if (state.settings.onboarded) return `<div class="notice-line setup-banner" id="tourRow">${tour}</div>`;
    return `<div class="notice-line setup-banner" id="setupBanner" role="region" aria-label="Finish setting up"><strong>Finish setting up.</strong> <span>StudyFlow is still empty. Answer a few quick questions to add your subjects and timetable.</span> <button class="primary-button small-button" data-action="open-onboarding">Finish setting up</button> <button class="secondary-button small-button" data-action="skip-onboarding">Skip setup</button>${tour}<span class="muted-line" style="flex-basis:100%">If you are struggling right now, <button class="text-button" data-action="open-support">open support options</button>.</span></div>`;
  }
  function renderHome() {
    warmModel(); meaningWarm();
    const week = weekStudyHours(), target = Number(state.settings.weeklyTarget) || 13.5, pct = Math.min(100, week / target * 100);
    const below = belowPass(), alerts = deadlineAlerts();
    const vac = state.mode !== 'academic' && window.SFPages?.homeVacation ? window.SFPages.homeVacation() : null;
    return `${loadRepairs ? `<div class="notice-line" id="repairNotice"><strong>Some saved records could not be read and were left out.</strong> ${safe(loadRepairs.problems.slice(0, 3).join(' '))}${loadRepairs.problems.length > 3 ? ` (and ${loadRepairs.problems.length - 3} more)` : ''}${loadRepairs.kept ? ` The file as it was is kept as ${safe(loadRepairs.kept)}.` : ''} <button class="text-button" data-action="dismiss-repairs">Got it</button></div>` : ''}${state.recoveryNotice ? `<div class="notice-line" id="recoveryNotice"><strong>Timer recovered after a crash or restart.</strong> ${safe(state.recoveryNotice)} <button class="text-button" data-open="confirmRecovery">Review</button></div>` : ''}
      <h1 class="sr-only">Home</h1>
      ${setupBanner()}
      <div class="home-hero-wrap"><div class="home-hero" id="homeHero"></div><button class="pet-btn" id="petCat" type="button" data-action="pet-cat" aria-label="Pet the cat" hidden>Pet the cat</button></div>
      ${alerts.length ? `<div class="deadline-alert" role="status">${alerts.slice(0, 2).map((x) => `<div><span class="due-kind">${safe(x.label)}</span> <strong>${safe(x.title)}</strong> ${safe(whenText(x).toLowerCase())}${x.details ? ` · ${safe(x.details)}` : ''}</div>`).join('')}<button class="text-button" data-nav="Your Week">See the week →</button></div>` : ''}
      ${modulesNotice()}<div class="home-extra">${modOn('objectives') ? homeObjectivesCard() : ''}${modOn('tasks') ? homeTasksCard() : ''}</div>
      <div class="home-grid">
        ${vac ? vac.main : `<section class="panel-card home-today">${cardTitle('Today', fmtDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric' }), '<button class="text-button" data-nav="Your Week">Week →</button>')}<div id="homeSchedule" class="home-schedule">${homeSchedulePanel()}</div>${homeWeekStrip()}</section>`}
        <div class="home-side">
          <section class="panel-card home-composer">${journalComposer(journalDay(), { home: true })}</section>
          <div class="home-stats">
            ${modOn('academic') || modOn('tasks') ? comingUpCard() : ''}
            ${vac ? vac.stat : ''}
            ${vac || !modOn('academic') ? '' : `<section class="panel-card stat-card"><span class="stat-label">Study this week</span><strong>${week.toFixed(1)} <small>/ ${target} h</small></strong><div class="subject-progress"><span style="width:${pct.toFixed(0)}%"></span></div>${below.length ? `<button class="text-button" data-nav="Your Subjects">${below.length} subject${below.length === 1 ? '' : 's'} below the pass mark →</button>` : '<button class="text-button" data-nav="Reports">Reports →</button>'}</section>`}
          </div>
        </div>
      </div>
`;
  }

  // ---- Activity: the history and its corrections. The running timer lives in the bottom bar only.
  function renderActivity() {
    const sessions = [...state.sessions].filter((s) => s.startedAt).sort((a,b)=>b.startedAt.localeCompare(a.startedAt)).slice(0,40);
    let lastDay = '';
    const list = sessions.map(s => { const day = isoDay(new Date(s.startedAt)); const head = day !== lastDay ? `<div class="day-divider">${safe(core.dayWord(day) === 'today' ? 'Today' : fmtDate(`${day}T12:00:00`, { weekday: 'long', month: 'short', day: 'numeric' }))}</div>` : ''; lastDay = day;
      return `${head}<div class="list-row" data-session-context="${s.id}"><div class="list-main"><strong>${safe(s.activity)}</strong><span>${safe(s.category)}${sessionSubjectLabel(s)?` · ${safe(sessionSubjectLabel(s))}`:''} · ${C.hhmm(new Date(s.startedAt))}${s.endedAt ? `–${C.hhmm(new Date(s.endedAt))}` : ' · running'}${s.source === 'day-journal' ? ' · from your journal' : s.entryType === 'manual' ? ' · added by hand' : ''}</span></div><span class="priority-time">${formatDuration(activeSeconds(s),false)}</span><button class="text-button" data-edit-session="${s.id}">Edit</button></div>`; }).join('') || `<div class="empty-state"><strong>Your activity record starts here.</strong>Start a timer in the bar below, or tell me about your day.</div>`;
    return `${heading('Activity','Everything you tracked or told me, newest first. Edit a row to correct it.',`<button class="secondary-button" data-open="quickAdd">+ Missing entry</button>`)}
      <div class="panel-card"><div class="list-rows">${list}</div></div>
      ${state.meetings.length ? `${section('Meeting records','Attendance kept separate from responsibilities and outcomes.')}<div class="panel-card">${state.meetings.slice(0,8).map(m=>`<div class="list-row"><div class="list-main"><strong>${safe(m.type)} · ${safe(m.purpose)}</strong><span>${fmtDate(m.startedAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})} · ${safe(m.attendance)}${m.responsibility?` · responsibility: ${safe(m.responsibility)}`:''}</span></div><button class="text-button" data-meeting-context="${m.id}">Details</button></div>`).join('')}</div>` : ''}`;
  }

  // ---- Your Week: seven days of plans, classes, deadlines and reviews. Drag a plan or a task to another day.
  function weekItems(date) {
    const today = isoDay(), t = C.hhmm(new Date());
    const rows = [];
    const holiday = holidayOn(date);
    if (holiday) rows.push(`<div class="wk-item is-holiday">Holiday${holiday.name ? `: ${safe(holiday.name)}` : ''}</div>`);
    const off = new Map(cancelledOn(date).map((c) => [c.planId, c]));
    for (const p of plansOn(date, true).sort((a, b) => (a.time || '99').padStart(5, '0').localeCompare((b.time || '99').padStart(5, '0')))) {
      const cancelled = off.has(p.id) || (holiday && p.category === 'Class');
      if (cancelled && ['moved', 'removed'].includes(off.get(p.id)?.reason)) continue;
      const timed = /^\d{1,2}:\d{2}$/.test(p.time || '');
      const movable = p.category !== 'Class' && !cancelled;
      const past = date < today || (date === today && timed && C.addHours(p.time, Number(p.duration) || 1) <= t);
      const review = p.source === 'spaced-review';
      const isObj = !review && (p.objectiveId || p.source === 'objective');
      const occ = isObj ? objOccurrences(date, date).find((o) => o.planId === p.id) : null;
      const ost = occ?.status || (cancelled && off.get(p.id)?.reason === 'skipped' ? 'skipped' : 'planned');
      const objUi = isObj ? `<span class="obj-actions">${objButtons(p.id, date, ost)}</span>` : '';
      rows.push(`<div data-class-id="${p.id}" class="wk-item${isObj && ost === 'skipped' ? ' is-skipped' : cancelled ? ' is-cancelled' : ''}${isObj && ost === 'done' ? ' is-obj-done' : ''}${isObj ? ' is-objective' : ''}${past && !(isObj && ost !== 'planned') ? ' is-past' : ''}${review && p.done ? ' is-done' : ''}" style="--item-color:${p.color || subjectById(p.subjectId)?.color || '#83a7d6'}"${movable ? ` draggable="true" data-drag-plan="${p.id}" data-drag-from="${date}"` : ''}>${review ? `<button class="wk-check" data-review-done="${p.id}" aria-label="Mark review done">${p.done ? '✓' : '○'}</button>` : ''}<b class="wk-time">${timed ? `${safe(p.time.padStart(5, '0'))}–${safe(C.addHours(p.time, Number(p.duration) || 1))}` : p.allDay ? 'All day' : 'Any time'}</b> ${safe(p.title)}${objUi}${!review && (!cancelled || (isObj && ost === 'skipped')) ? `<button class="wk-x" data-edit-plan="${p.id}" data-date="${date}" title="Edit or remove" aria-label="Edit ${safe(p.title)}">✎</button>` : ''}</div>`);
    }
    const taskRow = (task, attachedTo) => `<div class="wk-item is-task${attachedTo ? ' is-attached' : ''}${task.priority === 'high' ? ' is-high' : ''}" draggable="true" data-drag-task="${task.id}"><button class="wk-check" data-complete-task="${task.id}" aria-label="Complete ${safe(task.title)}">○</button><b>${safe(C.KIND_LABEL[task.kind] || 'Due')}${task.time ? ` ${safe(timeRange(task))}` : ''}</b> ${safe(task.title)}${task.estimateHours ? ` <small>${hrs(task.estimateHours)} h</small>` : ''}${task.priority === 'high' ? ' <span class="hi-dot" title="Important" aria-label="Important">!</span>' : ''}<button class="wk-x" data-edit-task="${task.id}" title="Edit or delete" aria-label="Edit ${safe(task.title)}">✎</button></div>`;
    const dueHere = state.tasks.filter((x) => !x.done && x.due === date), placed = new Set();
    for (const task of dueHere) { const c = classFor(task, date); if (!c) continue; const at = rows.findIndex((r) => r.includes(`data-class-id="${c.id}"`)); if (at >= 0) { rows.splice(at + 1, 0, taskRow(task, c)); placed.add(task.id); } }
    for (const task of dueHere) if (!placed.has(task.id)) rows.push(taskRow(task));
    for (const a of state.assessments.filter((x) => x.due === date)) rows.push(`<div class="wk-item is-task"><b>Exam</b> ${safe(a.title)} · ${safe(nameForSubject(a.subjectId))}</div>`);
    return rows.join('') || '<div class="wk-empty">Free</div>';
  }
  function renderWeek() {
    const today = isoDay(), days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
    const undated = state.tasks.filter((t) => !t.done && !t.cancelled && (!t.due || t.due < today));
    return `${heading('Your Week', 'The next seven days. Drag a plan or a task onto another day to move it, or use ✎ to edit or delete it.', '<button class="secondary-button" data-open="addTask">+ Task</button><button class="secondary-button" data-open="addCommitment">+ Commitment</button>')}
      ${weekObjectiveHeader()}
      <div class="week-grid">${days.map((d) => `<section class="week-day${d === today ? ' is-today' : ''}" data-drop-day="${d}"><header><strong>${d === today ? 'Today' : new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(`${d}T12:00:00`))}</strong><span>${fmtDate(`${d}T12:00:00`, { month: 'short', day: 'numeric' })}</span></header>${weekItems(d)}</section>`).join('')}</div>
      ${undated.length ? `${section('No date yet', 'Drag one onto a day to give it a due date.')}<div class="panel-card undated">${undated.map((t) => `<div class="wk-item is-task" draggable="true" data-drag-task="${t.id}"><button class="wk-check" data-complete-task="${t.id}" aria-label="Complete ${safe(t.title)}">○</button>${safe(t.title)}${t.estimateHours ? ` <small>${hrs(t.estimateHours)} h</small>` : ''}${t.due ? ` <small>(was due ${fmtDate(`${t.due}T12:00:00`, { month: 'short', day: 'numeric' })})</small>` : ''}<button class="wk-x" data-edit-task="${t.id}" title="Edit or delete" aria-label="Edit ${safe(t.title)}">✎</button></div>`).join('')}</div>` : ''}`;
  }

  // ---- Subjects: one overview, and one page per subject with grades, materials and learning notes together.
  function renderSubjects() {
    const loose = state.documents.filter((d) => !d.subjectId);
    return `${heading('Your Subjects','Grades, what you still need, and study time. Open a subject for its assessments, materials and learning notes.',`<button class="secondary-button" data-action="import-grades">⇩ Import grades</button><button class="secondary-button" data-action="scan-folder">↻ Scan materials</button><button class="secondary-button" data-open="addSubject">+ Add subject</button>`)}${window.SFPages?.subjectsNote ? window.SFPages.subjectsNote() : ''}
      <div class="panel-card table-wrap"><table class="data-table subjects-table"><thead><tr><th>Subject</th><th>Grade so far</th><th>What you need</th><th>This week</th><th><span class="sr-only">Open</span></th></tr></thead><tbody>${state.subjects.filter(s=>!s.archived&&s.kind!=='project').map(s=>{const g=core.gradeGap(s);const p=gradePoints(s);return `<tr data-subject="${s.id}" class="clickable"><td><span style="color:${s.color};margin-right:9px">●</span><strong>${safe(s.name)}</strong></td><td>${grade(p)}</td><td><span class="${['needed','out-of-reach','no-remaining'].includes(g.state)?'gap-'+g.state:''}">${safe(g.text)}</span></td><td>${subjectHoursInRange(s.id,...thisWeekRange(),true).toFixed(1)} / ${s.target} h</td><td><button class="text-button" data-subject="${s.id}">Open →</button></td></tr>`;}).join('')}</tbody></table></div>
      ${domainSections()}
      ${state.subjects.some(s=>!s.archived)?'':`<div class="empty-state"><strong>No subjects yet.</strong>Add one with "+ Add subject", or run the first-run setup in Settings.</div>`}
      ${state.subjects.some(s=>s.archived)?`${section('Archived','Kept with their history; hidden from lists, the journal and goals.')}<div class="panel-card">${state.subjects.filter(s=>s.archived).map(s=>`<div class="list-row"><div class="list-main"><strong>${safe(s.name)}</strong></div><button class="text-button" data-subject="${s.id}">Open</button><button class="text-button" data-subject-archive="${s.id}">Restore</button></div>`).join('')}</div>`:''}
      ${loose.length ? `${section('Materials not linked to a subject', 'Review a document\'s extraction to link it to its subject.')}<div class="panel-card">${loose.map(docRow).join('')}</div>` : state.documents.length ? '' : `<div class="empty-state" style="margin-top:15.5px">No course materials indexed yet. Choose the folder in Settings, then scan.</div>`}`;
  }
  function docRow(d) { return `<div class="list-row"><div class="list-main"><strong>${safe(d.name)}</strong><span>${safe(d.extension)} · ${safe(d.status||'Indexed')}</span></div>${d.extractionProposal?`<button class="text-button" data-review-doc="${safe(d.path)}">Review extraction</button>`:''}<button class="text-button" data-open-doc="${safe(d.path)}">Open</button><button class="text-button" data-delete-document="${safe(d.path)}">Remove</button></div>`; }
  // Habits & sports: sessions this week against a weekly goal, and the last seven days as dots.
  function habitWeek(s) {
    const [ws, we] = thisWeekRange(), mine = state.sessions.filter((x) => x.startedAt && x.endedAt && (x.subjectId === s.id || (x.subjectIds || []).includes(s.id)));
    const count = mine.filter((x) => new Date(x.startedAt) >= ws && new Date(x.startedAt) < we).length;
    const days = Array.from({ length: 7 }, (_, i) => addDays(isoDay(), i - 6)).map((d) => ({ d, on: mine.some((x) => isoDay(new Date(x.startedAt)) === d) }));
    // Scheduled objectives report the single shared progress numbers; unscheduled habits keep the session count.
    const w = s.objective ? objProgress(s.id) : null;
    return { count: w ? w.done : count, days, hours: w ? w.hoursDone : subjectHoursInRange(s.id, ws, we, false) };
  }
  // Your Subjects below the courses: one section per domain with what is tracked in it.
  function domainSections() {
    return core.domains().map((d) => {
      const items = state.subjects.filter((x) => !x.archived && x.kind === 'project' && core.domainOf(x) === d.id);
      if (!items.length) return '';
      return `${section(d.name, '')}<div class="subject-grid">${items.map(itemCard).join('')}</div>`;
    }).join('');
  }
  function itemCard(x) {
    const w = habitWeek(x), goal = Number(x.timesPerWeek) || 0;
    const open = state.tasks.filter((t) => !t.done && t.subjectId === x.id), gl = state.goals.filter((g) => g.subjectId === x.id && g.status !== 'Done');
    const last = state.sessions.filter((s) => s.startedAt && (s.subjectId === x.id || (s.subjectIds || []).includes(x.id))).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    const line = x.projectKind === 'habit' || x.projectKind === 'item' ? `${w.count}${goal ? ` of ${goal}` : ''} time${(goal || w.count) === 1 ? '' : 's'} this week · ${w.hours.toFixed(1)} h` : `${w.hours.toFixed(1)} h this week · ${open.length} open task${open.length === 1 ? '' : 's'}${gl.length ? ` · ${gl.length} goal${gl.length === 1 ? '' : 's'}` : ''}`;
    return `<article class="subject-card item-card clickable" data-subject="${x.id}" style="--subject-color:${x.color}"><strong>${safe(x.name)}</strong>${x.role ? `<span class="muted-line">${safe(x.role)}</span>` : ''}<span>${line}</span><span class="habit-dots" aria-label="Last 7 days">${w.days.map((d) => `<i class="${d.on ? 'on' : ''}" title="${safe(fmtDate(`${d.d}T12:00:00`, { weekday: 'short', day: 'numeric' }))}"></i>`).join('')}</span>${last ? `<span class="muted-line">Last: ${safe(fmtDate(last.startedAt, { weekday: 'short', month: 'short', day: 'numeric' }))}</span>` : ''}<button class="text-button" data-subject="${x.id}">Open →</button></article>`;
  }
  function projectWorkCard(s) {
    if (s.projectKind === 'habit' || s.projectKind === 'item') { const w = habitWeek(s), goal = Number(s.timesPerWeek) || 0, recent = state.sessions.filter((x) => x.startedAt && x.endedAt && (x.subjectId === s.id || (x.subjectIds || []).includes(s.id))).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 8); return `<section class="panel-card">${cardTitle('This week', `${w.count}${goal ? ` of ${goal}` : ''} time${(goal || w.count) === 1 ? '' : 's'} · ${w.hours.toFixed(1)} h`)}<span class="habit-dots big">${w.days.map((d) => `<i class="${d.on ? 'on' : ''}" title="${safe(d.d)}"></i>`).join('')}</span><h3 class="jr-head">Recent</h3>${recent.map((x) => `<div class="list-row"><div class="list-main"><strong>${safe(x.activity)}</strong><span>${fmtDate(x.startedAt, { weekday: 'short', month: 'short', day: 'numeric' })} · ${C.hhmm(new Date(x.startedAt))}–${C.hhmm(new Date(x.endedAt))}</span></div></div>`).join('') || '<div class="empty-state">No sessions yet. Start a timer or tell the journal.</div>'}</section>`; }
    const open = state.tasks.filter((t) => !t.done && t.subjectId === s.id).sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
    const goals = state.goals.filter((g) => g.subjectId === s.id && g.status !== 'Done');
    return `<section class="panel-card">${cardTitle('Your work here', s.role ? `Your role: ${safe(s.role)}` : 'Project or organization')}<h3 class="jr-head">Open tasks</h3>${open.map((t) => `<div class="list-row"><div class="list-main"><strong>${safe(t.title)}</strong><span>${t.due ? fmtDate(`${t.due}T12:00:00`, { weekday: 'short', month: 'short', day: 'numeric' }) : 'no date'}${t.time ? ` · ${safe(t.time)}` : ''}</span></div><button class="text-button" data-edit-task="${t.id}">Edit</button></div>`).join('') || '<div class="empty-state">No open tasks. Tell the journal what you have to do for it.</div>'}<h3 class="jr-head">Goals</h3>${goals.map((g) => `<div class="list-row"><div class="list-main"><strong>${safe(g.title)}</strong><span>${g.due ? `by ${fmtDate(`${g.due}T12:00:00`, { month: 'short', day: 'numeric' })}` : 'no date'}</span></div></div>`).join('') || '<div class="empty-state">No goals yet.</div>'}</section>`;
  }
  function renderSubjectPage() {
    const s = subjectById(state.selectedSubjectId); if (!s) { state.currentPage = 'Your Subjects'; return renderSubjects(); }
    const g = core.gradeGap(s), p = gradePoints(s), [ws, we] = thisWeekRange();
    const weeks = Array.from({ length: 4 }, (_, i) => { const a = new Date(ws); a.setDate(a.getDate() - 7 * (3 - i)); const b = new Date(a); b.setDate(b.getDate() + 7); return { label: fmtDate(a, { month: 'short', day: 'numeric' }), h: subjectHoursInRange(s.id, a, b, true) }; });
    const top = Math.max(Number(s.target) || 1, ...weeks.map((w) => w.h));
    const notes = state.sessions.filter((x) => sessionSubjectIds(x).includes(s.id) && (x.understood || x.struggled || x.reviewNext)).slice(0, 10);
    const reviews = state.plans.filter((x) => x.source === 'spaced-review' && x.subjectId === s.id && x.date >= isoDay()).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
    const docs = state.documents.filter((d) => d.subjectId === s.id);
    const units = (s.units || []).map((u) => typeof u === 'string' ? { name: u, topics: [] } : u);
    const assessments = state.assessments.filter((a) => a.subjectId === s.id);
    const gradeCard = () => `<section class="panel-card">${cardTitle('Grade', p == null ? 'No points recorded yet' : `${grade(p)} so far`)}<div class="gap-line gap-${g.state}">${safe(g.text)}</div>${g.next ? `<p class="muted-line">Next: ${safe(g.next.title)} on ${fmtDate(`${g.next.due}T12:00:00`)}</p>` : ''}${['needed', 'out-of-reach', 'no-remaining'].includes(g.state) ? `<button class="secondary-button small-button" data-plan-gap="${s.id}">Plan study blocks for this</button>` : ''}
  <div class="list-rows" style="margin-top:13px">${assessments.map((a) => `<div class="list-row"><div class="list-main"><strong>${safe(a.title)}</strong><span>${a.due ? fmtDate(`${a.due}T12:00:00`, { month: 'short', day: 'numeric' }) : 'no date'} · ${a.weight != null && a.weight !== '' ? `${a.weight}%${a.weightConfirmed ? '' : ' (unconfirmed)'}` : 'weight unknown'}${a.points != null && a.points !== '' ? ` · ${grade(a.points)}` : ''}</span></div><button class="text-button" data-edit-assessment="${a.id}">Edit</button></div>`).join('') || '<div class="empty-state">No assessments yet. Add them from the syllabus (or review a scanned syllabus below).</div>'}</div>
          <button class="text-button" data-add-assessment="${s.id}">+ Assessment</button></section>`;
    return `${heading(`<span style="color:${s.color}">●</span> ${safe(s.name)}`, s.kind === 'project' ? `${safe(s.projectKind || 'Project')}${s.role ? ` · ${safe(s.role)}` : ''}` : `Priority: ${s.priority}. Pass mark ${grade(core.passOf(s))}. Weekly study target ${s.target} h.`, `<button class="secondary-button" data-nav="Your Subjects">← All subjects</button><button class="secondary-button" data-edit-grade="${s.id}">Edit</button><button class="secondary-button" data-subject-archive="${s.id}">${s.archived ? 'Restore' : 'Archive'}</button><button class="secondary-button" data-subject-delete="${s.id}">Delete…</button><button class="primary-button" data-fast-subject="${s.id}">▶ Study now</button>`)}
      <div class="page-grid">
        ${s.kind === 'project' ? projectWorkCard(s) : gradeCard()}
        <section class="panel-card">${cardTitle('Study time', `${subjectHoursInRange(s.id, ws, we, true).toFixed(1)} / ${s.target} h this week`)}<div class="report-bars small">${weeks.map((w) => `<div class="report-day"><div class="bar-pair"><div class="bar" title="${w.h.toFixed(1)} h" style="height:${Math.max(3, w.h / top * 100)}%"></div></div><span>${safe(w.label)}</span></div>`).join('')}</div></section>
      </div>
      <div class="page-grid" style="margin-top:18px">
        <section class="panel-card">${cardTitle('Learning notes', 'What clicked and what did not')}${notes.map((x) => `<div class="note-row"><small>${fmtDate(x.startedAt, { month: 'short', day: 'numeric' })}</small> ${[x.understood && `<span class="ok">✓ ${safe(x.understood)}</span>`, x.struggled && `<span class="hard">✗ ${safe(x.struggled)}</span>`, x.reviewNext && x.reviewNext !== x.struggled && `<span>Review: ${safe(x.reviewNext)}</span>`].filter(Boolean).join(' ')}</div>`).join('') || '<div class="empty-state">Say what you understood or struggled with ("understood round robin but not MLFQ") and it shows here.</div>'}
          ${reviews.length ? `<h3 class="jr-head">Spaced reviews coming up</h3>${reviews.map((r) => `<div class="note-row"><small>${fmtDate(`${r.date}T12:00:00`, { weekday: 'short', day: 'numeric' })}</small> ${safe(r.title)}${r.done ? ' ✓' : ''}</div>`).join('')}` : ''}</section>
        <section class="panel-card">${cardTitle('Units and topics')}${units.map((u) => `<p class="unit"><strong>${safe(u.name)}</strong>${(u.topics || []).map((t) => `<br><span class="muted-line">${safe(t.name)} · ${safe(t.status || 'not started')}${t.confidence ? ` · ${t.confidence}/5` : ''}</span>`).join('')}</p>`).join('') || '<div class="empty-state">No units yet.</div>'}<button class="text-button" data-add-unit="${s.id}">+ Unit</button><button class="text-button" data-add-topic="${s.id}">+ Topic</button>
          <h3 class="jr-head">Materials</h3>${docs.map(docRow).join('') || '<div class="empty-state">No documents linked. Scan your materials folder, then review a syllabus to link it here.</div>'}</section>
      </div>`;
  }

  function renderPlanner() {
    return `${heading('Planner','Your timetable and the limits plans must respect. Fixed commitments first; study fits around them.',`<button class="secondary-button" data-action="import-calendar">⇩ Import .ics</button><button class="secondary-button" data-action="export-calendar">⇧ Export .ics</button><button class="secondary-button" data-open="addCommitment">+ Commitment</button><button class="primary-button" data-open="planDay">✦ Recommend a plan</button>`)}
      <div class="page-grid"><div class="panel-card">${cardTitle('Class schedule', state.settings.term ? `${fmtDate(`${state.settings.term.start}T12:00:00`, { month: 'short', day: 'numeric' })} – ${fmtDate(`${state.settings.term.end}T12:00:00`, { month: 'short', day: 'numeric' })}` : 'Weekly classes')}${state.mode !== 'academic' && window.SFPages?.plannerNote ? window.SFPages.plannerNote(renderClassSchedule) : renderClassSchedule()}</div>
      <div class="panel-card">${cardTitle('Guardrails')}${[['Weekly study target',`${state.settings.weeklyTarget} hours`],['Daily study cap',`${state.settings.dailyMaxStudyHours} hours`],['Sleep floor',`${state.settings.sleepTarget} hours / night`],['Available today',`${availableStudyHours(isoDay()).toFixed(1)} study hours after commitments`]].map(([a,b])=>`<div class="list-row"><div class="list-main"><strong>${a}</strong><span>${b}</span></div></div>`).join('')}<button class="text-button" data-nav="Settings">Change in Settings →</button>
        ${(() => { const rec = state.plans.filter((p) => p.recurrence && !(p.category === 'Class' && p.recurrence === 'weekly')); return rec.length ? `<h3 class="jr-head">Other repeating plans</h3>${rec.map((p) => `<div class="list-row"><div class="list-main"><strong>${safe(p.title)}</strong><span>${p.recurrence === 'weekly' ? `${WEEKDAYS[Number(p.weekday ?? 0)] || ''}s` : p.recurrence === 'daily' ? 'Daily' : 'Monthly'}${Number(p.interval) > 1 ? ` (every ${p.interval})` : ''} ${safe(p.allDay ? 'all day' : p.time || '')} · ${safe(p.category)}${p.repeatUntil ? ` · until ${safe(p.repeatUntil)}` : ''}</span></div><button class="text-button" data-edit-plan="${p.id}">Edit</button></div>`).join('')}` : ''; })()}
        ${calendarPath ? `<p class="muted-line">Live calendar file (subscribe to it in a calendar app): ${safe(calendarPath)}</p>` : ''}</div></div>`;
  }

  function renderGoals() {
    return `${heading('Goals','Each goal measures itself from your records: study hours, grades or tasks. Only goals set to "by hand" need updating.',`<button class="primary-button" data-open="addGoal">+ Add goal</button>`)}
      <div class="subject-grid">${state.goals.map(g=>{const pr=(window.SFPages?.goalOverride&&window.SFPages.goalOverride(g))||core.goalProgress(g);const manual=(g.metric?.kind||'manual')==='manual';return `<article class="subject-card" data-goal="${g.id}" style="--subject-color:${pr.pct>=100||g.status==='Done'?'#89a96d':'#a72d4c'};cursor:default"><div class="subject-top"><div class="subject-symbol">◎</div><span class="subject-risk">${pr.pct}%</span></div><h2 class="card-h">${safe(g.title)}</h2><p>${safe(pr.detail)}</p><div class="subject-progress"><span style="width:${pr.pct}%"></span></div><div class="goal-foot"><span>${safe(g.area||'')}${g.due?` · by ${fmtDate(`${g.due}T12:00:00`,{month:'short',day:'numeric'})}`:''}</span>${manual?`<button class="text-button" data-goal-progress="${g.id}">Update</button>`:''}<button class="text-button" data-delete-goal="${g.id}">Remove</button></div></article>`;}).join('')}</div>
      ${section('Recent steps','Small completed actions count.')}
      <div class="panel-card">${state.tasks.filter(t=>t.done).slice(0,8).map(t=>`<div class="list-row"><span class="check-circle" style="background:#789753;border-color:#789753;color:#fff">✓</span><div class="list-main"><strong>${safe(t.title)}</strong><span>Completed ${fmtDate(t.completedAt||new Date().toISOString(),{month:'short',day:'numeric'})}</span></div></div>`).join('')||`<div class="empty-state">Completed tasks will show here.</div>`}</div>`;
  }

  // ---- Reports: the week in numbers, the last four weeks by activity, learning notes, the AI's reviews.
  // Reports: this week's time by domain (a session's domain is its tracked thing's, else its category's).
  function domainWeekCard() {
    const [ws, we] = thisWeekRange(), hours = {};
    for (const x of state.sessions) { const secs = activeSecondsInRange(x, ws, we); if (secs <= 0) continue; const sub = subjectById(x.subjectId); const d = sub ? core.domainOf(sub) : core.domainOfCategory(x.category); hours[d] = (hours[d] || 0) + secs / 3600; }
    const rows = core.domains().map((d) => ({ d, h: hours[d.id] || 0 })).filter((r) => r.h > 0).sort((a, b) => b.h - a.h);
    const top = Math.max(1, ...rows.map((r) => r.h));
    return `<div class="panel-card" style="margin-bottom:18px">${cardTitle('Your week by domain', rows.length ? `${rows.reduce((n, r) => n + r.h, 0).toFixed(1)} h tracked` : 'Nothing tracked this week yet')}${rows.map((r) => `<div class="domain-row"><span>${safe(r.d.name)}</span><div class="subject-progress"><span style="width:${(r.h / top * 100).toFixed(0)}%"></span></div><b>${r.h.toFixed(1)} h</b></div>`).join('')}</div>`;
  }
  function renderReports() {
    const [start,end]=thisWeekRange(); const days=Array.from({length:7},(_,i)=>{const d=new Date(start);d.setDate(d.getDate()+i);return d;});
    const actual=days.map(d=>{const e=new Date(d);e.setDate(e.getDate()+1);return hoursInRange(d,e,isStudy);});
    const planned=days.map(d=>plansOn(isoDay(d)).filter(p=>p.category==='Study').reduce((s,p)=>s+(Number(p.duration)||0),0));
    const total=actual.reduce((a,b)=>a+b,0), goal=Number(state.settings.weeklyTarget);
    const from=new Date(start);from.setDate(from.getDate()-21);
    const byCat={};for(const s of state.sessions){const secs=activeSecondsInRange(s,from,end);if(secs>0)byCat[s.category]=(byCat[s.category]||0)+secs/3600;}
    const sorted=Object.entries(byCat).sort((a,b)=>b[1]-a[1]);
    const queued=state.aiQueue.filter(q=>q.status.startsWith('Queued')||q.status.startsWith('Retry')||q.status.startsWith('Processing')).length;
    const latest=(state.weeklyReviews||[])[0];
    return `${heading('Reports','What you planned against what you did, and patterns over the last weeks.',`<button class="secondary-button" data-action="export-csv">⇩ CSV</button><button class="secondary-button" data-action="export-report">⇩ Report</button><button class="primary-button" data-action="weekly-review">✦ Weekly review</button>`)}
      ${domainWeekCard()}
      ${state.weeklyDraft?`<div class="notice-line"><strong>Your weekly review is ready.</strong> <button class="text-button" data-action="open-weekly-draft">Review it</button></div>`:''}
      <div class="mini-stat-grid"><div class="mini-stat"><span>Studied this week</span><strong>${total.toFixed(1)} h</strong></div>${state.mode !== 'academic' ? `<div class="mini-stat"><span>Study target</span><strong>paused</strong></div><div class="mini-stat"><span>Why</span><strong style="font-size:13px">No semester is running</strong></div>` : `<div class="mini-stat"><span>Weekly target</span><strong>${goal} h</strong></div><div class="mini-stat"><span>Target progress</span><strong>${Math.min(100,Math.round(total/goal*100))}%</strong></div>`}</div>
      <div class="page-grid" style="margin-top:18px"><div class="panel-card">${cardTitle('Planned vs actual study',`${fmtDate(start,{month:'short',day:'numeric'})} - ${fmtDate(new Date(end-1),{month:'short',day:'numeric'})}`)}<div class="report-legend"><span><i class="legend-dot" style="background:var(--sf-ok-mid)"></i>Actual</span><span><i class="legend-dot" style="background:var(--sf-line-2)"></i>Planned</span></div><div class="report-bars">${days.map((d,i)=>`<div class="report-day"><div class="bar-pair"><div class="bar planned" title="Planned ${planned[i].toFixed(1)} h" style="height:${Math.max(3,Math.min(100,planned[i]/3*100))}%"></div><div class="bar" title="Actual ${actual[i].toFixed(1)} h" style="height:${Math.max(3,Math.min(100,actual[i]/3*100))}%"></div></div><span>${new Intl.DateTimeFormat(undefined,{weekday:'short'}).format(d)}</span></div>`).join('')}</div></div>
      <div class="panel-card">${cardTitle('Time by activity','Last 4 weeks')}${sorted.length?`<div class="meter-list">${sorted.map(([c,h],i)=>`<div class="meter-row"><span class="meter-label">${safe(c)}</span><div class="meter-track"><div class="meter-fill" style="--fill:${['#a72d4c','#7f9c61','#82a5d0','#b58ad1','#d2a16e','#78b7a4'][i%6]};width:${Math.max(4,h/sorted[0][1]*100)}%"></div></div><span class="meter-value">${h.toFixed(1)}h</span></div>`).join('')}</div>`:`<div class="empty-state">Track a few sessions to see where your time goes.</div>`}</div></div>
      <div class="page-grid" style="margin-top:18px"><div class="panel-card">${cardTitle('By subject','Study sessions this week')}${core.activeSubjects().map(s=>`<div class="list-row" data-subject="${s.id}"><div class="subject-symbol" style="color:${s.color};background:color-mix(in srgb,${s.color},transparent 83%)">${safe(s.symbol)}</div><div class="list-main"><strong>${safe(s.name)}</strong><span>${objectiveWeek(s) ? `${objectiveWeek(s).done}/${objectiveWeek(s).target} sessions · target ${hrs(objectiveWeek(s).hoursTarget)} h` : `Target ${s.target} h`}</span></div><span class="priority-time">${objectiveWeek(s) ? hrs(objectiveWeek(s).hoursDone) : subjectHoursInRange(s.id,start,end,true).toFixed(1)} h</span></div>`).join('')}</div>
      <div class="panel-card">${cardTitle('Learning notes','Understood, struggled, review next',`<button class="text-button" data-action="analyze-patterns">✦ Look for patterns</button>`)}${state.sessions.filter(s=>s.understood||s.struggled||s.reviewNext).slice(0,8).map(s=>`<div class="note-row"><small>${safe(nameForSubject(s.subjectId))}</small> ${[s.understood&&`<span class="ok">✓ ${safe(s.understood)}</span>`,s.struggled&&`<span class="hard">✗ ${safe(s.struggled)}</span>`].filter(Boolean).join(' ')}</div>`).join('')||`<div class="empty-state">Learning notes from your journal show here.</div>`}</div></div>
      ${latest?`${section(`Weekly review · ${fmtDate(`${latest.from}T12:00:00`,{month:'short',day:'numeric'})}`)}<div class="panel-card"><p class="review-text">${safe(latest.summary)}</p>${latest.struggles?.length?`<p class="muted-line">Hard: ${latest.struggles.map(safe).join('; ')}</p>`:''}${latest.slipped?.length?`<p class="muted-line">Slipped: ${latest.slipped.map(safe).join('; ')}</p>`:''}</div>`:''}
      ${state.aiQueue.length?`${section('Background analysis',queued?`${queued} item${queued===1?'':'s'} waiting or processing.`:'Nothing waiting.',`<button class="text-button" data-action="process-ai">↻ Process now</button>`)}<div class="panel-card">${state.aiQueue.slice(0,8).map(q=>`<div class="list-row"><div class="list-main"><strong>${safe(q.title)}</strong><span>${safe(q.status||'Queued')} · ${fmtDate(q.createdAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}${q.result?.rationale?` · ${safe(q.result.rationale)}`:''}</span></div>${q.proposedTask?`<button class="text-button" data-ai-task="${q.id}">Review task</button>`:''}${q.proposedBlocks?`<button class="text-button" data-ai-plan="${q.id}">Review plan</button>`:''}${q.proposedPatterns?`<button class="text-button" data-ai-patterns="${q.id}">Review hypotheses</button>`:''}${q.undo?`<button class="text-button" data-undo-ai="${q.id}">Undo</button>`:''}</div>`).join('')}</div>`:''}`;
  }

  // ---- Help: the rules the app follows, moved out of the pages into one place.
  function renderHelp() {
    const rules = [
      ['Two ways to log', 'Start or stop a timer in the bar at the bottom (one tap on a category), or tell me: press the mic (Ctrl+Shift+M, or bind a desktop shortcut to the command studyflow --speak) or type in the box on Home. Shortcuts inside the app: Ctrl+K quick add, Ctrl+T start an activity, Ctrl+Shift+M speak, Ctrl+= / Ctrl+- / Ctrl+0 text size, Esc closes a dialog. The review handles activities, classes, tasks, plans, meetings, cancellations and corrections.'],
      ['Review before saving', 'Nothing from the AI is saved until you see it. When an update is completely clear (times said, nothing repeated, nothing to ask) you get a short "Added: ... · Undo" note instead of the full review. Anything uncertain always opens the review.'],
      ['Answering by voice', 'When I ask "what time?", just say the time next ("at 5", "from 4 to 6"; English and Spanish are understood). "Never mind" drops the question.'],
      ['Undo', 'Removing a journal entry (Day Journal) removes what it created and puts back anything it changed.'],
      ['Planning rule', 'Sleep, meals, gym, breaks, classes and meetings are real commitments. Plans never fill every open minute or trade sleep for study.'],
      ['Deadlines', 'Say "I have a quiz on Thursday at 10" or "the project is due Friday" and it becomes one task with its kind, time and priority, on Home, in Your Week and in that day\'s schedule. Mention it again ("it moved to Monday", "I submitted it") and the same task is updated, never duplicated. Important exams, quizzes, presentations and projects are reminded 3 days before, the day before and on the day.'],
      ['Reflect and well-being', 'The Well-being page (sidebar) is a private space to talk through your days and feelings, with a daily check-in (mood, stress, energy, sleep, feelings). Replies come only from the local AI on this computer: reflections are never sent to a cloud AI. It listens; it does not diagnose and is not a replacement for a counselor or psychologist. If something you write sounds like you may be in danger, the app shows crisis lines and your own support contact (Settings). Day Journal > Past days lets you reread and search everything; Well-being > Patterns compares your mood with your sleep, exercise and study.'],
      ['Grades', 'Projections use confirmed assessment weights only. Direct point totals and weighted assessments are never added together. "What you need" is the average score needed on the confirmed, ungraded weight that is left.'],
      ['Evidence limits', 'Time studied is not mastery. Learning patterns from your notes are hypotheses with their evidence shown, not diagnoses.'],
      ['Spaced review', 'When you say something was hard, a 20-minute review is scheduled 1, 3 and 7 days later (turn it off in Settings). Tick it off in Your Week.'],
      ['Course sources', 'Official documents, your notes and AI readings stay distinguishable. Weights extracted from a syllabus stay unconfirmed until you confirm them.'],
      ['Privacy', 'Everything stays on this PC by default: local AI, offline voice, keys in the system keyring, no telemetry. A cloud AI only reads text when you press a button after you allowed it. The data file can be encrypted with your keyring in Settings.'],
      ['Calendar and bar', `Your plans and classes are written to a calendar file (.ics) that a calendar app can subscribe to, and a small status file lets a desktop status bar show the running timer or the next class.`]
    ];
    return `${heading('Help')}<div class="panel-card"><div class="settings-row"><div><strong>Support</strong><span>If you are struggling or in danger, help lines and what to do right now. Available even when the Well-being page is off.</span></div><button class="secondary-button small-button" data-action="open-support">Support</button></div><div class="settings-row"><div><strong>Take the tour</strong><span>A two-minute walk through the main parts of StudyFlow. Nothing is saved except that you have seen it.</span></div><button class="secondary-button small-button" data-action="start-tour">Take the tour</button></div></div><div class="panel-card help-list">${rules.map(([a, b]) => `<div class="settings-row"><div><strong>${a}</strong><span>${b}</span></div></div>`).join('')}</div>`;
  }

  function openRemoteConsent(forGemini) {
    const gemini = forGemini ?? state.settings.llmProvider === 'gemini';
    openModal(modalShell('Let a cloud AI read what you submit?', 'This is the one place your text leaves this PC.', `<p style="font-size:14.5px;line-height:1.7;color:#ccc">When this is on, what you submit is sent to ${gemini ? 'Google (Gemini)' : 'Anthropic (Claude)'} using your own API key. Your key stays encrypted on this PC.</p><p style="font-size:14.5px;line-height:1.7;color:#ccc"><strong>What is sent with a Day Journal request:</strong> the text you wrote or dictated; the facts and goals you saved in Well-being and Goals; how you said you feel right now; your classes of the next days, open tasks, logged sessions and plans; short summaries and mood from recent days; and earlier entries from today. Subject names and notes you choose to analyze go too, and so can extracted text from your course documents (up to 32,000 characters each) when a note or document is analyzed. <strong>Never sent:</strong> your Reflect writing, your safety questions, the audio of your voice, and your API keys other than the one used for the request. A request is made only when you press Process, Add to my day or a similar button${state.settings.voiceAutoProcess ? ', or when you stop dictating, because "Process when I stop" is on' : ''}.${gemini ? ' The optional Gemini backup is separate and off unless you turn it on: it sends a copy of a slow or failed local request to Google.' : ''} You can switch this off at any time.</p>${gemini ? '<div class="insight-box"><strong>Free Gemini keys: Google may use your text</strong><p>On the free tier, Google states that prompts and responses can be used to improve its products. Your journal can include sensitive things (mood, sleep, alcohol). Enabling billing on the key, or using Ollama, avoids that.</p></div>' : ''}<p style="font-size:14.5px;color:#ccc">Do you consent?</p>`, `<button class="secondary-button" data-action="close-modal" data-initial-focus>Keep it off</button><button class="primary-button" data-action="enable-remote">I consent</button>`));
  }
  async function saveCloudKey() {
    const provider = pendingKeyProvider || state.settings.llmProvider;
    try { await window.studyflow.llmSetKey(provider, pendingKey); pendingKey = ''; pendingKeyProvider = ''; await refreshKeyStatus(); persist(); renderPage(); toast('API key saved', 'Encrypted with your system keyring. Use "Test connection" to check it.'); }
    catch (error) { pendingKey = ''; pendingKeyProvider = ''; toast('Key not saved', cleanError(error)); }
  }
  // Companion (cat, dog or none) and the Home animation. Both modules are optional: Settings still works without them.
  const companionMode = () => (['cat', 'dog', 'off'].includes(state.settings.companion) ? state.settings.companion : state.settings.cats === false ? 'off' : 'cat');
  const heroAnimated = () => state.settings.heroAnimated !== false;
  const catReactions = () => (['lively', 'calm', 'off'].includes(state.settings.catReactions) ? state.settings.catReactions : 'calm');
  function companionRows() {
    const m = companionMode();
    return `<div class="settings-row"><div><strong id="companionLabel">Companion</strong><span>A small animal that keeps you company in the corner. It is decoration only: it never speaks, never takes focus, and it moves aside when you point at it.</span></div><select id="companionSelect" aria-labelledby="companionLabel">${[['cat', 'Cat'], ['dog', 'Dog'], ['off', 'None']].map(([v, n]) => `<option value="${v}" ${m === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div><div class="settings-row"><div><strong id="catReactionsLabel">Cat reactions</strong><span>How much the cat reacts to what you do in the app: it looks at the box you type in, perks its ears, follows the pointer when it is near, sleeps when you are away and stretches at a new day. It only knows that something happens, never what you type or which apps you use, and nothing is stored. Calm is the default; Off keeps the cat still but visible.</span></div><select id="catReactionsSelect" aria-labelledby="catReactionsLabel">${[['lively', 'Lively'], ['calm', 'Calm'], ['off', 'Off (still, but visible)']].map(([v, n]) => `<option value="${v}" ${catReactions() === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>${toggleRow('heroAnimToggle', 'Hero animation', 'Animate the illustration on Home. Off keeps a still picture. When your system asks for reduced motion, it stays still.', heroAnimated())}`;
  }
  /** Push the saved choices to the companion and hero modules (guarded: the app works while they are absent). */
  /** Tell the companion cat (and the hero that follows it) what the user is doing. Guarded: the app works without them. */
  function catEvent(ev) { try { window.SFCompanion?.notify?.(ev); } catch {} }
  let catSeen = { id: null, status: null, brk: false };
  /** Derive the cat's events from the running timer: start, pause, resume, stop, break start and end. */
  function syncCatFromSessions() {
    const a = activeSession(), id = a ? a.id : null, status = a ? a.status : null, brk = !!a && a.category === 'Break';
    if (id === catSeen.id && status === catSeen.status && brk === catSeen.brk) return;
    const prev = catSeen; catSeen = { id, status, brk };
    try { window.SFHero?.setWorking?.(!!a && status === 'running' && !brk); } catch {}
    if (!a) { catEvent(prev.brk ? 'break-end' : 'study-stop'); if (!prev.brk && prev.status && state.sessions.some((x) => x.id === prev.id && x.endedAt)) catEvent('study-finish'); return; }
    if (status === 'paused') { catEvent(brk ? 'break-end' : 'study-pause'); return; }
    catEvent(brk ? 'break-start' : 'study-start');
  }
  /** Mount the hero where the page has a slot for it (Home, the welcome step) and release the ones that left the page. */
  function mountHeroes() {
    try {
      const H = window.SFHero; if (!H) return;
      H.prune?.();
      const a = activeSession(), working = !!a && a.status === 'running' && a.category !== 'Break';
      const opts = { animated: heroAnimated(), working };
      const home = $('#homeHero'), wizEl = $('#wizHero');
      if (home) { if (wizEl) { H.unmount(home); home.hidden = true; } else { home.hidden = false; H.mount(home, { ...opts, compact: true }); } } // one hero at a time: the wizard's
      if (wizEl) H.mount(wizEl, { ...opts, compact: false });
    } catch {}
    syncPetButton(); homeCatEvents();
  }
  function applyAppearance() {
    try { window.SFCompanion?.setMode?.(companionMode()); window.SFCompanion?.setEnabled?.(companionMode() !== 'off'); } catch {}
    try { window.SFHero?.setAnimated?.(heroAnimated()); } catch {}
    try { window.SFCompanion?.setReactions?.(catReactions(), heroAnimated()); } catch {}
    syncPetButton();
  }
  /** The Pet the cat button exists only while the cat reacts (cat chosen, reactions not Off, Home animation on). */
  function syncPetButton() { try { const b = $('#petCat'); if (b) b.hidden = !(window.SFCompanion?.isReactive?.() && window.SFCompanion?.getMode?.() === 'cat' && $('#homeHero.sf-hero')); } catch {} }
  /** Coarse, local only: on Home the cat sits alert for an overdue task or a deadline today, and looks out of the window on an empty day. No text is passed. */
  function homeCatEvents() {
    try {
      if (state.currentPage !== 'Home') return;
      if (deadlineAlerts().length || state.tasks.some((t) => !t.done && t.due && t.due <= isoDay(new Date()))) catEvent('overdue');
      else if (!state.tasks.some((t) => !t.done)) catEvent('empty-day');
    } catch {}
  }
  // typing makes the cat look at the box and perk its ears: the event carries the centre of the field (two numbers), never its text or value
  const TYPING = 'textarea,input[type="text"],input:not([type]),input[type="search"]';
  document.addEventListener('input', (e) => {
    try {
      const t = e.target; if (!t || !t.matches || !t.matches(TYPING) || t.closest('[data-private]') || /key|password/i.test(t.id || '')) return;
      const r = t.getBoundingClientRect(); window.SFCompanion?.notify?.('typing', { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 40)) });
    } catch {}
  }, { passive: true, capture: true });
  // the app window losing or gaining focus pauses or resumes the cat (the modules also listen to the window themselves)
  window.addEventListener('blur', () => catEvent('app-blur')); window.addEventListener('focus', () => catEvent('app-focus'));
  function toggleRow(id, title, text, on) { return `<div class="settings-row"><div><strong>${title}</strong><span>${text}</span></div><label class="toggle"><input type="checkbox" id="${id}" aria-label="${safe(String(title).replace(/<[^>]+>/g,''))}" ${on?'checked':''}><span></span></label></div>`; }
  function renderSettings() {
    const s=state.settings;
    return `${heading('Settings','Private on this PC. Remote AI stays off unless you enable it.',`${state.ignoredSources?.length?`<button class="secondary-button" data-action="reindex-ignored">↻ Reindex ${state.ignoredSources.length} excluded</button>`:''}<button class="secondary-button" data-action="backup">⇩ Backup now</button><button class="secondary-button" data-action="restore">⇧ Restore backup</button>`)}
      <div class="page-grid"><div class="panel-card">${cardTitle('Local AI','Ollama, on this PC')}
        <div class="field"><label for="ollamaUrl">Local endpoint</label><input id="ollamaUrl" value="${safe(s.ollamaUrl)}" placeholder="http://localhost:11434"></div>
        <div class="field"><label for="ollamaModel">Model name</label><input id="ollamaModel" value="${safe(s.ollamaModel)}" placeholder="Enter an installed Ollama model"></div>
        <div id="hwPanelSettings"></div><div style="display:flex;gap:10.5px"><button class="secondary-button small-button" data-action="hw-check">Check this computer</button><button class="primary-button small-button" data-action="ai-setup">Open AI setup</button><button class="secondary-button small-button" data-action="connect-ollama">Save & check connection</button></div>
        <div class="settings-row"><div><strong>Remote processing (cloud AI)</strong><span>Off until you consent. When on, only text you submit is sent to Claude or Gemini.</span></div><button class="secondary-button small-button" data-action="remote-consent">${s.remoteEnabled?'Turn off':'Not enabled'}</button></div>
      </div>
      <div class="panel-card">${cardTitle('Planning guardrails')}
        <div class="field"><label for="weeklyTarget">Weekly study target (hours)</label><input type="number" min="0" max="80" step="0.5" id="weeklyTarget" value="${safe(s.weeklyTarget)}"></div>
        <div class="field"><label for="sleepTarget">Sleep target per night (hours)</label><input type="number" min="4" max="12" step="0.5" id="sleepTarget" value="${safe(s.sleepTarget)}" aria-describedby="sleepNote">${Number(s.sleepTarget)<7?'<p class="muted-line" id="sleepNote">Below 7 hours a night, most people study and remember less. The plans will still keep this much sleep free.</p>':'<span id="sleepNote" hidden></span>'}</div>
        <div class="field"><label for="dailyMaxStudy">Daily study cap (hours)</label><input type="number" min="0.5" max="12" step="0.5" id="dailyMaxStudy" value="${safe(s.dailyMaxStudyHours)}"></div>
        <div class="field"><label for="gradeScale">Grade scale</label><div style="display:flex;gap:10.5px"><select id="gradeScale">${Object.values(C.GRADE_SCALES).map(g=>`<option value="${g.kind}" ${core.gradeScale().kind===g.kind?'selected':''}>${safe(g.label)}</option>`).join('')}</select><input id="gradePass" aria-label="Default pass mark" title="Default pass mark" style="max-width:117px" value="${safe(core.gradeScale().pass)}"></div></div>
        <div class="field"><label>Quiet hours</label><div style="display:flex;gap:10.5px"><input type="time" id="quietStart" aria-label="Quiet hours start" value="${safe(s.quietStart)}"><input type="time" id="quietEnd" aria-label="Quiet hours end" value="${safe(s.quietEnd)}"></div></div>
      </div></div>
      ${modulesSettingsHtml()}
      ${section('Appearance','Text size, the companion and the Home animation. Text size also on Ctrl+= and Ctrl+- anywhere, Ctrl+0 to reset.')}
      <div class="panel-card"><div class="settings-row"><div><strong>Text size</strong><span>Scales text, buttons and the companion together.</span></div><div class="zoom-control"><button class="secondary-button small-button" data-action="zoom-out">A−<span class="sr-only"> smaller text</span></button><b id="zoomValue">${Math.round(uiZoom * 100)}%</b><button class="secondary-button small-button" data-action="zoom-in">A+<span class="sr-only"> bigger text</span></button><button class="text-button" data-action="zoom-reset">Reset</button></div></div>${companionRows()}</div>
      ${section('Daily rhythm','Nudges outside quiet hours only.')}
      <div class="page-grid"><div class="panel-card">
        ${toggleRow('briefsToggle','Morning brief and evening check-in','A notification with today\'s plan and the one thing that matters, and one in the evening that opens the mic when you click it.',s.briefs!==false)}
        <div class="field"><label>Brief at / check-in at</label><div style="display:flex;gap:10.5px"><input type="time" id="briefTime" aria-label="Morning brief time" value="${safe(s.briefTime||'08:00')}"><input type="time" id="checkinTime" aria-label="Evening check-in time" value="${safe(s.checkinTime||'21:00')}"></div></div>
        <div class="field"><label for="staleTimerHours">Ask about a timer still running after (hours)</label><input id="staleTimerHours" type="number" min="1" max="72" step="1" value="${safe(Number(s.staleTimerHours)||8)}"></div>
        ${toggleRow('weeklyAutoToggle','Weekly review on Sunday','On Sunday evening the local AI drafts a review of the week and next week\'s study blocks; you review it like a journal update. Local AI only.',s.weeklyReviewAuto!==false)}
      </div><div class="panel-card">
        ${toggleRow('autoModelsToggle','Choose AI models automatically','For summaries, task extraction and planning the app picks the installed model that fits: small and fast for light work, stronger for hard work. The Day Journal always uses the model chosen above, because that is the one it was tested with.',s.autoModels!==false)}
        ${toggleRow('compactToggle','Short confirmation for clear updates','When nothing in an update is uncertain, show "Added: ... · Undo" instead of the full review.',s.compactConfirm!==false)}
        ${toggleRow('spacedToggle','Spaced review','Schedule 20-minute reviews 1, 3 and 7 days after something was hard.',s.spacedReview!==false)}
        ${toggleRow('startupToggle','Start when you sign in','Opens to the tray at sign-in.',!!s.startup)}
        ${window.studyflow?.ollamaManaged?toggleRow('ollamaManageToggle','Start Ollama with the app','Ollama starts when StudyFlow opens and stops when it closes, so the local model only uses memory and VRAM while the app is open. An Ollama you started yourself is never stopped.',ollamaManaged):''}
      </div></div>
      ${section('Categories','Used by the timer, the review and the AI. The five you use most appear in the bar.')}
      <div class="panel-card"><div class="chip-list">${cats().map(c=>`<span class="chip">${safe(c)}<button class="chip-x" data-remove-category="${safe(c)}" aria-label="Remove ${safe(c)}">×</button></span>`).join('')}</div><div style="display:flex;gap:10.5px;margin-top:13px"><input id="newCategory" aria-label="New category" placeholder="New category" maxlength="40" style="max-width:312px"><button class="secondary-button small-button" data-action="add-category">Add</button></div></div>
      ${section('Voice typing','Which engine turns your voice into text. Reflect always uses the engine on this computer.')}
      <div class="panel-card"><div class="form-grid">
        <div class="field"><label for="voiceModel">Model on this computer</label><select id="voiceModel"><option value="small" ${voice.info?.modelName!=='turbo'?'selected':''}>Standard (Whisper small, 488 MB)</option><option value="turbo" ${voice.info?.modelName==='turbo'?'selected':''}>Accurate (Whisper large-v3-turbo, 574 MB)</option></select></div>
        <div class="field"><label for="sttProvider">Speech engine</label><select id="sttProvider"><option value="local" ${s.sttProvider!=='openai'?'selected':''}>On this computer (Whisper, private)</option><option value="openai" ${s.sttProvider==='openai'?'selected':''}>OpenAI gpt-transcribe (more accurate, cloud)</option></select></div>
        ${s.sttProvider==='openai'?`<div class="field full"><label for="openaiKey">OpenAI API key</label><input id="openaiKey" type="password" autocomplete="off" placeholder="${keys.openai?'A key is saved (encrypted). Paste a new one to replace it.':'sk-... (platform.openai.com > API keys; needs API credit, a ChatGPT subscription does not include it)'}"></div><div class="btn-row"><button class="primary-button small-button" data-action="save-openai-key">Save key</button></div>`:''}
      </div><p class="muted-line">${voice.info?.modelName==='turbo'?(voice.info?.gpu||voice.info?.rebuild?'Accurate runs on your graphics card (about 1 second per 30 seconds of speech).':voice.info?.canGpu===false?PT.voiceGpu:''):'Standard runs on the processor and is less accurate, especially in Spanish and noisy rooms.'}</p>
      <div class="voice-bar" id="voiceBar">${voiceBarHtml()}</div>
      <div class="insight-box" style="margin-top:13px"><strong>${cloudSttReady()?'OpenAI transcribes your Day Journal':'Voice is transcribed on this computer'}</strong><p>${s.sttProvider==='openai'?(cloudSttReady()?'Each recording for the Day Journal is sent to OpenAI (about $0.0045 per minute on your API account). If OpenAI fails or you are offline, this computer\'s engine is used. Reflect never goes to OpenAI.':!keys.openai?'Add your OpenAI API key to use it. Until then, this computer\'s engine is used.':'Confirm sending your voice to OpenAI (Save key asks once).'):'Nothing leaves this computer. Accuracy is lower than the cloud engine, especially in noisy rooms.'}</p></div></div>
      ${section('AI provider','Used by the Day Journal and note analysis. Ollama stays available offline.')}
      <div class="panel-card"><div class="form-grid">
        <div class="field"><label for="llmProvider">Provider</label><select id="llmProvider"><option value="gemini" ${s.llmProvider==='gemini'?'selected':''}>Gemini (Google, free key available)</option><option value="claude" ${s.llmProvider==='claude'?'selected':''}>Claude (Anthropic)</option><option value="ollama" ${s.llmProvider==='ollama'?'selected':''}>Ollama (local, offline)</option></select></div>
        ${isCloud()?`<div class="field"><label for="cloudModel">${providerName()} model</label><input id="cloudModel" list="cloudModels" value="${safe(s.llmProvider==='gemini'?(s.geminiModel||'gemini-3.8-flash'):(s.claudeModel||'claude-opus-5-5'))}"><datalist id="cloudModels">${(s.llmProvider==='gemini'?['gemini-3.8-flash','gemini-3.7-flash','gemini-3.6-flash','gemini-3.5-flash','gemini-3.5-flash-lite']:['claude-opus-5-5','claude-sonnet-5-5','claude-haiku-5-5']).map(x=>`<option value="${x}">`).join('')}</datalist></div>
        ${s.llmProvider==='gemini'?`<div class="field full"><label for="geminiBackups">Backup models (comma separated; empty for none)${info('When the chosen model is overloaded or slow, these are asked too and the first answer wins. A backup that no longer exists is skipped for the rest of the session.')}</label><input id="geminiBackups" value="${safe(Array.isArray(s.geminiBackups)?s.geminiBackups.join(', '):'gemini-3.7-flash, gemini-3.6-flash, gemini-3.5-flash')}"></div>`:''}
        <div class="field full"><label for="cloudKey">${providerName()} API key</label><input id="cloudKey" type="password" autocomplete="off" placeholder="${keys[s.llmProvider]?'A key is saved (encrypted). Paste a new one to replace it.':(s.llmProvider==='gemini'?'AIza... or AQ....':'sk-ant-...')}"></div>`:''}</div>
        ${isCloud()?`<div class="btn-row"><button class="primary-button small-button" data-action="save-cloud-key">Save key</button><button class="secondary-button small-button" data-action="test-cloud">Test connection</button><button class="secondary-button small-button" data-action="remote-consent">${s.remoteEnabled?'Remote processing: on':'Allow remote processing'}</button></div>`:s.llmProvider==='ollama'?`
        <div class="form-grid" style="margin-top:13px"><div class="field"><label for="fallbackSeconds">Ask Gemini too after (seconds)${info('Ollama always goes first. If it has not answered after this long, or fails, the same request also goes to Gemini and the first answer wins. Needs a Gemini key and your consent.')}</label><input id="fallbackSeconds" type="number" min="10" max="300" value="${Math.min(300,Math.max(10,Number(s.fallbackSeconds)||45))}"></div>
        <div class="field"><label for="fallbackKey">Gemini API key (starts with AIza or AQ.)</label><input id="fallbackKey" type="password" autocomplete="off" placeholder="${keys.gemini?'A key is saved (encrypted). Paste a new one to replace it.':'Paste your Gemini key'}"></div></div>
        <div class="btn-row"><label class="voice-auto"><input type="checkbox" id="fallbackToggle" ${s.geminiFallback?'checked':''}> Use Gemini as backup (off unless you turn it on)</label><button class="primary-button small-button" data-action="save-fallback-key">Save key</button><button class="secondary-button small-button" data-action="test-fallback">Test Gemini</button><button class="secondary-button small-button" data-action="fallback-consent">${s.remoteEnabled?'Remote processing: on':'Allow remote processing'}</button><span class="hint">${fallbackReady()?'Backup is ready.':`Not active: ${[!keys.gemini&&'save a key',!s.remoteEnabled&&'allow remote processing',!s.geminiFallback&&'turn the backup on'].filter(Boolean).join(', ')||'restart the app'}.`}</span></div>`:''}
        ${savedKeysHtml()}
        <div class="field" style="margin-top:13px"><label for="gpuUse">GPU use for the local AI${info('How much of the local model sits on the graphics card. The rest runs from RAM on the processor: slower answers, but the graphics card stays free for voice typing and anything else.')}</label><select id="gpuUse"><option value="high" ${gpuUse()==='high'?'selected':''}>High: fastest, uses most of the graphics card</option><option value="balanced" ${gpuUse()==='balanced'?'selected':''}>Balanced: part on the graphics card, part in RAM</option><option value="low" ${gpuUse()==='low'?'selected':''}>Low: mostly RAM</option><option value="off" ${gpuUse()==='off'?'selected':''}>Off: RAM only, graphics card free</option></select></div>
        <div class="insight-box" id="aiStatusCard" style="margin-top:17px" role="status">${aiStatusInner()}</div>
        <div style="margin-top:18px;display:flex;gap:13px;align-items:center;flex-wrap:wrap"><button class="secondary-button small-button" data-action="bench-run">Quick test this AI</button><span class="hint">Six made-up days (about 2 minutes locally); the score is kept so you can compare.</span></div>${benchTable()}</div>
      ${section('Academic materials','Watched folder; text is extracted on this PC.')}
      <div class="panel-card"><div class="field"><label for="folderPath">Materials folder</label><input id="folderPath" value="${safe(s.folder)}" placeholder="No folder chosen" readonly title="Use Choose folder to change it"></div><div style="display:flex;gap:10.5px"><button class="secondary-button small-button" data-action="choose-folder">Choose folder</button><button class="secondary-button small-button" data-action="scan-folder">Rescan now</button><label class="toggle" title="Watch folder"><input type="checkbox" id="watchToggle" aria-label="Watch the materials folder for changes" ${s.watch?'checked':''}><span></span></label><span class="hint" style="align-self:center">Watch for changes</span></div></div>
      ${section('Your setup','Subjects, weekly classes, goals and term dates in one file: carry them to a new term or another computer.')}
      <div class="panel-card"><div class="btn-row" style="margin-top:0"><button class="secondary-button small-button" data-action="import-setup">Import a setup file…</button><button class="secondary-button small-button" data-action="export-setup">Export my setup</button><button class="secondary-button small-button" data-action="open-onboarding">Run first-run setup again</button></div></div>
      ${section('About you','Who you are and how you feel right now: on the Well-being page.')}
      <div class="panel-card"><button class="secondary-button small-button" data-action="open-about">Open Well-being › About me</button></div>
      ${section('Data and privacy')}
      <div class="panel-card">
        ${toggleRow('encryptToggle','Encrypt the data file','Encrypts studyflow-data.json and its backups with a key kept in your system keyring. The encrypted file only opens on this computer with this keyring: to move or safeguard your data, use Backup now (a plain JSON file you keep somewhere safe).',!!s.encryptAtRest)}
        <div class="field"><label for="supportContact">Support contact for hard moments (optional)${info('Shown in Reflect next to the crisis lines when something you write sounds like you might be in danger. A friend, family member, or your university counseling number.')}</label><input id="supportContact" maxlength="120" placeholder="e.g. Sam (sister) 555 0100" value="${safe(s.supportContact||'')}"></div>
        <div class="settings-row"><div><strong>Reflections stay local</strong><span>What you write in Reflect is only read by the local AI (Ollama) on this computer, never by a cloud AI, whatever the AI provider above. It is part of your data file, backups and encryption like everything else.</span></div></div>
        <div class="settings-row"><div><strong>Daily snapshots</strong><span>The last 7 days are kept next to the data file, plus the previous save.</span></div></div>
        <div class="settings-row"><div><strong>Delete all my data</strong><span>Removes your records, backups, snapshots, saved keys, the voice engine and the logs from this computer. Files you exported yourself are not touched. It cannot be undone, and it is not a secure wipe: the disk may keep the old blocks until they are reused.</span></div><button class="secondary-button danger small-button" data-action="delete-all-open">Delete all my data…</button></div>
      </div>
      ${section('About')}
      <div class="panel-card" id="aboutCard">${aboutHtml()}</div>
      ${section('Audit history','Recent automatic changes and your edits.')}
      <div class="panel-card">${state.audit.slice(0,8).map(a=>`<div class="list-row"><div class="list-main"><strong>${safe(a.action)} · ${safe(a.detail)}</strong><span>${fmtDate(a.at,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</span></div></div>`).join('')||`<div class="empty-state">Changes will appear here.</div>`}</div>`;
  }

  // Re-rendering keeps the scroll position and the focused field, so a refresh never throws you out of what you were typing.
  const extraViews = {};
  let pageRendered = false;
  // Tabs need a tabpanel: everything after the tablist is the panel of the selected tab. display:contents keeps the layout as it was.
  function wireTabPanels(content) {
    const list = content.querySelector('[role="tablist"]'); if (!list || content.querySelector('#wbpanel')) return;
    const on = list.querySelector('[role="tab"][aria-selected="true"]'); if (!on) return;
    const panel = document.createElement('div'); panel.id = 'wbpanel'; panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', on.id); panel.style.display = 'contents';
    while (list.nextSibling) panel.append(list.nextSibling);
    list.after(panel);
  }
  function renderPage() {
    const page = state.currentPage || 'Home';
    const content = $('#content'), focused = document.activeElement?.id && content.contains(document.activeElement) ? document.activeElement : null;
    const keep = { page: content.dataset.view, top: content.scrollTop, id: focused?.id, start: focused?.selectionStart, end: focused?.selectionEnd };
    // The page heading already names the page; the top bar only greets you on Home.
    // Home greets you; every other page names itself (a subject page names the subject).
    $('#topbarTitle').textContent = page === 'Home' ? `Good ${greeting()}${state.settings.userName ? `, ${state.settings.userName}` : ''}. Let's get your footing.` : page === 'Subject' ? `Your Subjects · ${subjectById(state.selectedSubjectId)?.name || ''}` : page;
    renderClock();
    const pageChanged = keep.page !== page;
    document.title = `${page === 'Subject' ? `Your Subjects · ${subjectById(state.selectedSubjectId)?.name || ''}` : page} · StudyFlow`;
    const navPage = page === 'Subject' ? 'Your Subjects' : page;
    $$('.nav-item[data-page]').forEach(b => { const on = b.dataset.page === navPage; b.classList.toggle('active', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    const views = { Home: renderHome, Activity: renderActivity, 'Your Week': renderWeek, 'Day Journal': renderJournal, 'Well-being': renderWellbeing, 'Your Subjects': renderSubjects, Subject: renderSubjectPage, Planner: renderPlanner, Goals: renderGoals, Reports: renderReports, Settings: renderSettings, Help: renderHelp };
    content.innerHTML = moduleGate(page) || ({ ...views, ...extraViews }[page] || renderHome)();
    content.dataset.view = page;
    content.classList.toggle('home-mode', page === 'Home');
    mountHeroes();
    bindSettingsInputs();
    wireTabPanels(content);
    applyNav();
    if (page === 'Day Journal' || page === 'Home' || page === 'Settings' || page === 'Well-being') voiceRefresh();
    if (page === 'Settings' && !aboutInfo) loadAbout();
    if (page === 'Settings') refreshOllamaLive();
    renderTimerBar();
    updateLayout();
    window.SFCats?.relayout?.();
    if (pageChanged && (pageRendered || window.SFApp?.ready)) { const h = content.querySelector('h1'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } content.scrollTop = 0; }
    pageRendered = true;
    // A save, a started timer or a finished setup closes its dialog and redraws the page: the opener is gone, so focus the heading instead of <body>.
    if (focusFixUntil > Date.now() && $('#modalBackdrop').classList.contains('hidden') && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected)) { const h = content.querySelector('h1'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } }
    if (keep.page === page) {
      content.scrollTop = keep.top;
      const again = keep.id && document.getElementById(keep.id);
      if (again) { again.focus({ preventScroll: true }); try { if (keep.start != null) again.setSelectionRange(keep.start, keep.end); } catch {} }
    }
  }

  // The bottom bar is the one place for the timer: one tap on a category starts it; pause, switch and finish live here.
  function renderTimerBar() {
    const a=activeSession(), bar=$('#activityBar');
    syncCatFromSessions();
    if(!a){bar.innerHTML=`<div class="bar-empty"><span class="bar-label">Start</span>${topCategories(5).map(c=>`<button class="chip chip-start" data-quick-start="${safe(c)}">${safe(c)}</button>`).join('')}<button class="text-button" data-open="startSession">More…</button></div>`;return;}
    bar.innerHTML=`<div class="bar-activity"><div class="session-icon">◷</div><div class="session-info"><strong>${safe(a.activity)}</strong><span>${safe(a.subjectId?nameForSubject(a.subjectId):a.category)} · ${a.status==='paused'?'Paused':'In progress'}</span></div></div><div class="bar-controls"><button class="round-control" data-timer="toggle" title="${a.status==='paused'?'Resume':'Pause'}" aria-label="${a.status==='paused'?'Resume':'Pause'}">${a.status==='paused'?'▶':'❚❚'}</button><button class="round-control muted" data-timer="switch" title="Switch to another activity" aria-label="Switch activity">⇄</button><button class="round-control muted" data-timer="finish" title="Finish" aria-label="Finish">■</button></div><div class="bar-time" data-clock>${formatDuration(activeSeconds(a))}</div><button class="text-button" data-edit-session="${a.id}" title="Add a note or fix the start time">Details</button>`;
  }
  function updateLayout() {
    const appShell=$('.app-shell'); appShell.classList.toggle('context-open',!!state.contextOpen); document.body.classList.toggle('collapsed',!!state.settings.collapsedNav);{const cb=$('#collapseNav'),c=!!state.settings.collapsedNav;if(cb){const l=c?'Expand navigation':'Collapse navigation';cb.setAttribute('aria-label',l);cb.title=l;cb.setAttribute('aria-expanded',String(!c));}}
    $('#contextPanel').setAttribute('aria-hidden',String(!state.contextOpen));
  }
  function setPage(page,fromHistory=false) { page=PAGE_MOVES[page]||page; if(page===state.currentPage&&page!=='Subject')return;if(!fromHistory){pageStack=pageStack.slice(0,pageStackIndex+1);pageStack.push(page);pageStackIndex=pageStack.length-1;}state.currentPage=page; persist(); renderPage(); $('#content').scrollTop=0; }
  function movePageHistory(delta) { const next=pageStackIndex+delta;if(next<0||next>=pageStack.length)return;pageStackIndex=next;setPage(pageStack[pageStackIndex],true); }

  // While a dialog is open the page behind it is inert (Tab stays in the dialog); closing returns focus to
  // whatever opened it.
  let modalOpener=null, focusFixUntil=0;
  function setBehindInert(on) { for (const el of [$('.app-shell'), $('#activityBar'), $('#skipLink')]) { if (!el) continue; if (on) el.setAttribute('inert',''); else if (!blocked) el.removeAttribute('inert'); } }
  function openModal(html) { if($('#modalBackdrop').classList.contains('hidden')){const a=document.activeElement;modalOpener=a&&a!==document.body&&!a.closest('#modal')?a:null;} $('#modal').innerHTML=html; $('#modal').setAttribute('role','dialog'); $('#modal').setAttribute('aria-modal','true'); $('#modalBackdrop').classList.remove('hidden'); setBehindInert(true); const focus=$('[data-initial-focus]', $('#modal'))||$('input,textarea,select', $('#modal'))||$('.modal-actions .primary-button', $('#modal'))||$('button', $('#modal')); focus?.focus(); }
  // Inline field errors: the message sits under the field, the field is marked invalid and focused.
  function fieldError(id, message) {
    const input = document.getElementById(id); if (!input) return toast('Check the form', message);
    clearFieldErrors(input.closest('#modal') || document);
    const note = document.createElement('p'); note.className = 'field-error'; note.id = `${id}Error`; note.setAttribute('role', 'alert'); note.textContent = message;
    (input.closest('.field') || input.parentElement).append(note);
    input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', note.id); input.focus();
    return false;
  }
  function clearFieldErrors(root = document) { root.querySelectorAll('.field-error[id$="Error"]').forEach((n) => n.remove()); root.querySelectorAll('[aria-invalid="true"]').forEach((n) => { n.removeAttribute('aria-invalid'); n.removeAttribute('aria-describedby'); }); }
  // Scroll only the content pane (never the document, which would shift the whole app shell) so an element sits mid-pane.
  function showInContent(el) { const box = $('#content'); if (!el || !box) return; const b = box.getBoundingClientRect(), r = el.getBoundingClientRect(); box.scrollTop += r.top - b.top - (b.height - r.height) / 2; }
  function closeModal() { const wizHidden = !!wiz; if (wiz) { wiz = null; if (!state.settings.onboarded) toast('Setup paused', 'It was not marked as done. Use "Finish setting up" on Home, or it opens again next time.'); } const wasOpen=!$('#modalBackdrop').classList.contains('hidden'); $('#modalBackdrop').classList.add('hidden'); $('#modal').innerHTML=''; $('#modal').removeAttribute('role'); $('#modal').removeAttribute('aria-modal'); setBehindInert(false); if(wasOpen){if(modalOpener?.isConnected)try{modalOpener.focus({preventScroll:true});}catch{}else{const h=$('#content h1');if(h){h.setAttribute('tabindex','-1');h.focus({preventScroll:true});}}} modalOpener=null; if(wasOpen)focusFixUntil=Date.now()+1500; if(wizHidden&&!state.settings.onboarded){renderPage();setTimeout(runStartupQueue,0);} }
  function modalShell(title, sub, body, actions) { return `<div class="modal-head"><div><h2 id="modalTitle">${title}</h2><p class="modal-sub">${sub}</p></div><button class="icon-button" data-action="close-modal" aria-label="Close">×</button></div>${body}<div class="modal-actions">${actions}</div>`; }
  const PALETTE = ['#d7a06b', '#c74868', '#83a7d6', '#b58ad1', '#78b7a4', '#d2c278', '#e07a5f', '#81b29a'];
  // A grade field on the chosen scale: letters for A–F, a number with the scale's range otherwise.
  function gradeInput(id, value) { const sc = core.gradeScale(); return sc.letters ? `<input id="${id}" value="${safe(value == null || value === '' ? '' : value)}" placeholder="A–F or 0–4">` : `<input id="${id}" type="number" min="0" max="${sc.max}" step="0.1" value="${safe(value ?? '')}">`; }
  function subjectSelect(value='') { return `<option value="">No subject</option>${state.subjects.filter(s=>!s.archived||s.id===value).map(s=>`<option value="${s.id}" ${s.id===value?'selected':''}>${safe(s.name)}</option>`).join('')}`; }
  function startSessionModal(prefill='') {
    openModal(modalShell('Start an activity','The timer starts immediately. You can add detail later.',`<div class="form-grid"><div class="field"><label for="activityCategory">Activity</label><select id="activityCategory">${cats().map(c=>`<option ${c===prefill?'selected':''}>${c}</option>`).join('')}</select></div><div class="field"><label for="activitySubject">Subject or project</label><select id="activitySubject">${subjectSelect()}</select></div><div class="field full"><label for="activityName">What are you doing?</label><input id="activityName" placeholder="e.g. Review electric fields"></div><div class="field full"><label for="activityNote">Context (optional)</label><textarea id="activityNote" placeholder="Capture a thought in your own words"></textarea></div></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="start-session">\u25b6 Start now</button>`));
  }
  function quickAddModal() {
    openModal(modalShell('Quick add','Capture a past activity or a note without interrupting your flow.',`<div class="form-grid"><div class="field"><label for="quickCategory">Activity</label><select id="quickCategory">${cats().map(c=>`<option>${c}</option>`).join('')}</select></div><div class="field"><label for="quickSubject">Subject</label><select id="quickSubject">${subjectSelect()}</select></div><div class="field full"><label for="quickTitle">What happened?</label><input id="quickTitle" placeholder="A short activity name"></div><div class="field"><label for="quickStart">Start</label>${dtField('quickStart',Date.now()-3600000)}</div><div class="field"><label for="quickEnd">End</label>${dtField('quickEnd',Date.now())}</div><div class="field"><label for="quickFocus">Focus (1-5)</label><select id="quickFocus"><option value="">Not recorded</option>${[1,2,3,4,5].map(n=>`<option>${n}</option>`).join('')}</select></div><div class="field"><label for="quickEnergy">Energy (1-5)</label><select id="quickEnergy"><option value="">Not recorded</option>${[1,2,3,4,5].map(n=>`<option>${n}</option>`).join('')}</select></div><div class="field full"><label for="quickNote">Natural-language context</label><textarea id="quickNote" placeholder="What you understood, struggled with, or want to review"></textarea></div></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="save-manual">Save entry</button>`));
  }
  function taskModal(existing=null) {
    const t=existing||{};
    openModal(modalShell(existing?'Edit task':'Add a pending task','Keep it small enough to act on.',`<div class="form-grid"><div class="field full"><label for="taskTitle">Task</label><input id="taskTitle" placeholder="What needs doing?" value="${safe(t.title||'')}"></div><div class="field"><label for="taskSubject">Subject</label><select id="taskSubject">${subjectSelect(t.subjectId||'')}</select></div><div class="field"><label for="taskDue">Due date (optional)</label><input id="taskDue" type="date" value="${safe(t.due||'')}"></div><div class="field"><label for="taskKind">Kind</label><select id="taskKind">${C.TASK_KINDS.map(k=>`<option value="${k}" ${k===(t.kind||'other')?'selected':''}>${k==='other'?'Task':k.charAt(0).toUpperCase()+k.slice(1)}</option>`).join('')}</select></div><div class="field"><label for="taskTime">Starts (optional)</label><input id="taskTime" type="time" value="${safe(t.time||'')}"></div><div class="field"><label for="taskEnd">Ends (optional)</label><input id="taskEnd" type="time" value="${safe(t.endTime||'')}"></div><div class="field full"><label for="taskDetails">Details (topics, room, what to bring)</label><input id="taskDetails" value="${safe(t.details||'')}"></div><div class="field"><label for="taskEstimate">Estimated time (hours, optional)</label><input id="taskEstimate" type="number" min="0.25" max="80" step="0.25" placeholder="e.g. 2" value="${safe(t.estimateHours??'')}"></div><label class="check-field"><input type="checkbox" id="taskHigh" ${t.priority==='high'?'checked':''}> Important (reminded 3 days before, shown first)</label><div class="field full"><label for="taskNotes">Notes</label><textarea id="taskNotes" placeholder="A little more context, if helpful">${safe(t.notes||'')}</textarea></div>${existing?`<label class="check-field"><input type="checkbox" id="taskDone" ${t.done?'checked':''}> Done</label>`:''}</div>`,`${existing?`<button class="secondary-button danger" data-action="delete-task" data-id="${t.id}">Delete…</button>`:''}<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="save-task" data-id="${safe(t.id||'')}">${existing?'Save task':'Add task'}</button>`));
  }
  function assessmentModal(existing=null) {
    const a=existing||{};
    openModal(modalShell(existing?.id?'Edit assessment':'Add assessment','Use the assessment score and weight here, or choose direct accumulated points on the subject. These sources are never added together.',`<div class="form-grid"><div class="field full"><label for="assessmentTitle">Assessment</label><input id="assessmentTitle" value="${safe(a.title||'')}" placeholder="e.g. Final project"></div><div class="field"><label for="assessmentSubject">Subject</label><select id="assessmentSubject">${subjectSelect(a.subjectId||'')}</select></div><div class="field"><label for="assessmentDue">Due date</label><input id="assessmentDue" type="date" value="${safe(a.due||'')}"></div><div class="field"><label for="assessmentWeight">Weight (%)</label><input id="assessmentWeight" type="number" min="0" max="100" step="0.1" value="${safe(a.weight??'')}" placeholder="Unknown"></div><div class="field"><label for="assessmentPoints">Score (${safe(core.gradeScale().label)})</label>${gradeInput('assessmentPoints', a.points)}</div><label class="check-field"><input id="assessmentWeightConfirmed" type="checkbox" ${a.weightConfirmed?'checked':''}> Weight confirmed from official source</label></div>`,`${a.id?`<button class="secondary-button danger" data-action="delete-assessment" data-id="${safe(a.id)}">Delete…</button>`:''}<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="save-assessment" data-id="${safe(a.id||'')}">Save assessment</button>`));
  }
  function subjectModal(existing=null) {
    const s=existing||{};
    openModal(modalShell(existing?'Edit subject':'Add subject','Choose one grade source to prevent double-counting.',`<div class="form-grid"><div class="field full"><label for="subjectName">Name</label><input id="subjectName" value="${safe(s.name||'')}"></div><div class="field"><label for="subjectKind">Type</label><select id="subjectKind"><option value="course" ${s.kind!=='project'?'selected':''}>Course (graded)</option><option value="project" ${s.kind==='project'&&s.projectKind!=='habit'?'selected':''}>Project or organization (no grades)</option><option value="habit" ${s.projectKind==='habit'?'selected':''}>Habit or sport (no grades)</option></select></div><div class="field"><label for="subjectDomain">Domain</label><select id="subjectDomain">${core.domains().map((d)=>`<option value="${d.id}" ${d.id===(existing?core.domainOf(s):'academic')?'selected':''}>${safe(d.name)}</option>`).join('')}</select></div><div class="field"><label for="subjectTimes">Times per week (habits)</label><input id="subjectTimes" type="number" min="0" max="21" step="1" value="${safe(s.timesPerWeek||'')}"></div><div class="field"><label for="subjectRole">Your role (projects)</label><input id="subjectRole" value="${safe(s.role||'')}" placeholder="e.g. in charge of the web page"></div><div class="field"><label for="subjectTarget">Weekly study target (hours)</label><input id="subjectTarget" type="number" step="0.5" value="${safe(s.target??1)}"></div><div class="field"><label for="subjectPriority">Priority</label><select id="subjectPriority">${['Critical','High','Steady','Maintain'].map(p=>`<option ${p===s.priority?'selected':''}>${p}</option>`).join('')}</select></div><div class="field"><label for="gradeMode">Grade source</label><select id="gradeMode"><option value="direct" ${(s.gradeMode||'direct')==='direct'?'selected':''}>Direct accumulated points</option><option value="weighted" ${s.gradeMode==='weighted'?'selected':''}>Weighted assessments</option></select></div><div class="field"><label for="subjectPoints">Accumulated final-grade points (${safe(core.gradeScale().label)})</label>${gradeInput('subjectPoints', s.earned)}</div><div class="field"><label for="subjectPass">Pass mark</label>${gradeInput('subjectPass', s.pass ?? core.gradeScale().pass)}</div><div class="field full"><label for="subjectAliases">Other names (comma separated)${info('Words you use for this subject when you talk or type, such as an abbreviation or the name in another language. The journal uses them to recognize the subject.')}</label><input id="subjectAliases" value="${safe((s.aliases || []).join(', '))}" placeholder="e.g. chem, chemistry"></div><p class="field full" style="font-size:11.5px;color:#98928b">Weighted points use only confirmed weights and entered assessment scores. Direct totals and assessment points are never combined.</p></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="save-subject" data-id="${safe(s.id||'')}">Save subject</button>`));
  }
  let commitWarned = '';
  function commitModal() {
    commitWarned = '';
    openModal(modalShell('Add a commitment','Sleep, meals, gym, classes, and meetings all count as real time.',`<div class="form-grid"><div class="field full"><label for="commitTitle">Commitment</label><input id="commitTitle" placeholder="Class, gym, meal, sleep."></div><div class="field"><label for="commitDate">First date</label><input id="commitDate" type="date" value="${isoDay()}"></div><div class="field"><label for="commitTime">Start time</label><input id="commitTime" type="time" value="09:00"></div><div class="field"><label for="commitDuration">Duration (hours)</label><input id="commitDuration" type="number" min="0.25" step="0.25" value="1"></div><div class="field"><label for="commitKind">Type</label><select id="commitKind">${cats().map(x=>`<option>${safe(x)}</option>`).join('')}</select></div><div class="field"><label for="commitRepeat">Repeat</label><select id="commitRepeat"><option value="none">One time</option><option value="weekly">Weekly</option></select></div><div class="field"><label for="commitWeekday">Weekday for repeat</label><select id="commitWeekday">${['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((d,i)=>`<option value="${i}" ${i===(new Date().getDay()+6)%7?'selected':''}>${d}</option>`).join('')}</select></div><div class="field full"><label for="commitNotes">Notes</label><input id="commitNotes"></div></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="save-commitment">Add commitment</button>`));
  }
  function planModal() {
    openModal(modalShell('Shape a realistic day','Available study time is calculated from sleep and entered commitments. This draft will not change anything without your approval.',`<div class="insight-box"><strong>Current guardrails</strong><p>${state.settings.sleepTarget} h sleep minimum \u00b7 ${state.settings.weeklyTarget} h weekly study target \u00b7 ${state.settings.dailyMaxStudyHours} h daily cap \u00b7 fixed commitments are protected.</p></div><div class="field"><label for="planDate">Day</label><input id="planDate" type="date" value="${isoDay()}"></div><div class="field"><label for="planFocus">What matters most?</label><textarea id="planFocus" placeholder="e.g. review chapter 4, then the lab report"></textarea></div><div class="field"><label for="planAvailable">Calculated study time available (hours)</label><input id="planAvailable" type="number" readonly min="0" max="12" step="0.5" value="${availableStudyHours(isoDay()).toFixed(1)}"></div><p style="font-size:11.5px;color:#9e9891">${state.settings.ollamaModel?'The local model can draft suggestions once connected.':'No local model is connected. You can still add manual study blocks; AI planning will remain queued.'}</p>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="draft-plan">Build draft</button>`));
  }
  function meetingModal() {
    openModal(modalShell('Record a meeting','Capture what happened and what you are actually responsible for.',`<div class="form-grid"><div class="field"><label for="meetingType">Meeting type</label><select id="meetingType"><option>Class or academic</option><option>Work</option><option>Club or group</option><option>Other</option></select></div><div class="field"><label for="meetingStarted">Date and time</label>${dtField('meetingStarted',Date.now())}</div><div class="field"><label for="meetingDuration">Duration (hours)</label><input id="meetingDuration" type="number" min="0.1" step="0.1" value="1"></div><div class="field"><label for="meetingAttendance">My role</label><select id="meetingAttendance"><option>Attended</option><option>Facilitated</option><option>Presented</option><option>Responsible for follow-up</option></select></div><div class="field full"><label for="meetingPeople">People or roles involved</label><input id="meetingPeople" placeholder="Names or roles"></div><div class="field full"><label for="meetingPurpose">Purpose</label><input id="meetingPurpose" placeholder="What was the meeting for?"></div><div class="field full"><label for="meetingResponsibility">My responsibilities (if any)</label><textarea id="meetingResponsibility" placeholder="Keep attendance distinct from assigned work"></textarea></div><div class="field full"><label for="meetingOutcome">Decisions and outcomes</label><textarea id="meetingOutcome"></textarea></div><div class="field full"><label for="meetingFollowup">Follow-up task and deadline</label><input id="meetingFollowup" placeholder="Optional"></div></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="save-meeting">Save meeting</button>`));
  }
  function editSessionModal(id) {
    const s=state.sessions.find(x=>x.id===id);if(!s)return;
    openModal(modalShell('Correct activity record','Manually correcting times is allowed and remains marked in the audit history.',`<div class="form-grid"><div class="field"><label for="editCategory">Activity</label><select id="editCategory">${cats().map(c=>`<option ${c===s.category?'selected':''}>${c}</option>`).join('')}</select></div><div class="field"><label for="editSubject">Subject</label><select id="editSubject">${subjectSelect(s.subjectId)}</select></div><div class="field full"><label for="editName">Description</label><input id="editName" value="${safe(s.activity)}"></div><div class="field"><label for="editStart">Start</label>${dtField('editStart',s.startedAt)}</div><div class="field"><label for="editEnd">End${state.activeSessionId===id?' (empty = still running)':''}</label>${dtField('editEnd',s.endedAt||(state.activeSessionId===s.id?null:Date.now()))}</div><div class="field"><label for="editFocus">Focus (1-5)</label><input id="editFocus" type="number" min="1" max="5" value="${safe(s.focus??'')}"></div><div class="field"><label for="editEnergy">Energy (1-5)</label><input id="editEnergy" type="number" min="1" max="5" value="${safe(s.energy??'')}"></div><div class="field full"><label for="editNote">Context</label><textarea id="editNote">${safe(s.note||'')}</textarea></div><div class="field"><label for="editUnderstood">Understood</label><textarea id="editUnderstood">${safe(s.understood||'')}</textarea></div><div class="field"><label for="editStruggled">Struggled with</label><textarea id="editStruggled">${safe(s.struggled||'')}</textarea></div><div class="field full"><label for="editReview">Need to review</label><input id="editReview" value="${safe(s.reviewNext||'')}"></div></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="save-session" data-id="${s.id}">Save correction</button>`));
  }
  function recoveryModal(defaultEnd=Date.now()) { const a=activeSession(); if(!a)return; openModal(modalShell('Confirm recovered timer','The app restored elapsed time from the saved timestamps. Adjust the end time if the computer was off.',`<div class="field"><label>Activity</label><input value="${safe(a.activity)}" disabled></div><div class="field"><label for="recoveryEnd">Actual end time (optional)</label>${dtField('recoveryEnd',defaultEnd)}</div><p style="font-size:13px;color:#a9a39c">Elapsed tracked time: ${formatDuration(activeSeconds(a))}</p>`,`<button class="secondary-button" data-action="close-modal">Leave running</button><button class="primary-button" data-action="save-recovery">Confirm and finish</button>`)); }
  function idleCheckModal(session) { openModal(modalShell('Still working on this?','Your PC has been inactive for a while. The timer has not been changed.',`<div class="insight-box"><strong>${safe(session.activity)}</strong><p>Should this time remain in the session, or were you away?</p></div>`,`<button class="secondary-button" data-action="keep-idle" data-id="${session.id}">Keep tracking</button><button class="primary-button" data-action="pause-idle" data-id="${session.id}">Pause now</button>`)); }

  // A timer or entry for an objective or habit must not default to "Study": use the category of what is being tracked.
  function categoryForSubject(category, subjectId) {
    const sub = subjectId ? subjectById(subjectId) : null;
    if (!sub || sub.projectKind !== 'habit' || String(category).toLowerCase() !== 'study') return category;
    if (sub.objective) return OBJ()?.categoryFor?.(state, sub.objective.area, sub.name, sub.objective.category) || category;
    const to = { fitness: 'Exercise', work: 'Work', personal: 'Personal', social: 'Social' }[sub.domain];
    return to && cats().includes(to) ? to : category;
  }
  function createSession({category='Study',subjectId='',activity='',note='',start=new Date(),end=null,entryType='timer',focus='',energy='',understood='',struggled='',reviewNext=''}) {
    category = categoryForSubject(category, subjectId);
    if (activeSession() && entryType==='timer') { toast('Finish or pause the active session first','There is one active timer at a time.'); return; }
    const s={id:uid(),category,subjectId:subjectId||'',subjectIds:subjectId?[subjectId]:[],activity:activity||category,startedAt:new Date(start).toISOString(),endedAt:end?new Date(end).toISOString():null,status:end?'finished':'running',entryType,pauses:[],note,focus:focus?Number(focus):null,energy:energy?Number(energy):null,understood,struggled,reviewNext,createdAt:new Date().toISOString()};
    state.sessions.unshift(s); if(!end) state.activeSessionId=s.id; audit(entryType==='manual'?'Manual activity added':'Activity started',s.activity,s.id); persist(); closeModal(); renderPage(); if(note) queueAI(`Activity note: ${note}`,s.id,'activity-note'); toast(end?'Activity saved':'Timer started',s.activity);if(!end)window.SFCats?.react('start'); return s;
  }
  function finishSession(force=false) { const s=activeSession(); if(!s)return;
    if(!force&&activeSeconds(s)<60){openModal(modalShell('Keep a session under a minute?',`"${safe(s.activity)}" ran for ${activeSeconds(s)} seconds.`,'<p class="wiz-lead">Very short sessions are usually a mis-tap. Discard it, or keep it in your history.</p>',`<button class="secondary-button" data-action="discard-short">Discard it</button><button class="primary-button" data-action="keep-short">Keep it</button>`));return;} if(s.status==='paused'){const p=s.pauses.at(-1);if(p&&!p.endedAt)p.endedAt=new Date().toISOString();} s.endedAt=new Date().toISOString();s.status='finished';state.activeSessionId=null;audit('Activity finished',s.activity,s.id);persist();renderPage();toast('Session finished',`${formatDuration(activeSeconds(s),false)} recorded`);window.SFCats?.react('finish'); }
  function toggleSession() { const s=activeSession(); if(!s)return;if(s.status==='paused'){const p=s.pauses.at(-1);if(p&&!p.endedAt)p.endedAt=new Date().toISOString();s.status='running';audit('Activity resumed',s.activity,s.id);}else{s.status='paused';s.pauses.push({startedAt:new Date().toISOString(),endedAt:null});audit('Activity paused',s.activity,s.id);}persist();renderPage(); }
  function switchSession() { const s=activeSession(); if(!s){startSessionModal();return;} openModal(modalShell('Switch activity?','The current activity will be finished at this time, then the new timer starts.',`<p style="font-size:14.5px;line-height:1.6;color:#ccc">Finish <strong>${safe(s.activity)}</strong> (${formatDuration(activeSeconds(s),false)} recorded) and start the next activity?</p>`,`<button class="secondary-button" data-action="close-modal">Keep current</button><button class="primary-button" data-action="confirm-switch">Choose next</button>`)); }
  let askHandler=null;
  // An in-app "are you sure?" (native dialogs look foreign and are not keyboard/screen-reader friendly here).
  let confirmHandler=null;
  function confirmAction(title,body,label,onYes) { confirmHandler=onYes; openModal(modalShell(safe(title),'',`<p class="wiz-lead">${safe(body)}</p>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button danger" data-action="confirm-yes">${safe(label)}</button>`)); $('#modal [data-action="confirm-yes"]')?.focus(); }
  function askText(title,label,value,onSubmit,{type='text',min=null,max=null}={}) {
    askHandler=onSubmit;
    openModal(modalShell(title,'',`<div class="field"><label for="askInput">${safe(label)}</label><input id="askInput" type="${type}" ${min!=null?`min="${min}"`:''} ${max!=null?`max="${max}"`:''} value="${safe(value??'')}"></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="ask-ok">OK</button>`));
    $('#askInput')?.select();
  }
  function taskExtra(old = null) { return { due: $('#taskDue').value || null, kind: $('#taskKind')?.value || 'other', time: $('#taskTime')?.value || '', endTime: $('#taskTime')?.value ? ($('#taskEnd')?.value || '') : '', details: ($('#taskDetails')?.value || '').trim().slice(0, 300), priority: $('#taskHigh')?.checked ? 'high' : old?.priority === 'low' ? 'low' : 'normal', ...(Number($('#taskEstimate')?.value) > 0 ? { estimateHours: Math.min(80, Math.max(0.25, Number($('#taskEstimate').value))) } : {}) }; }
  function addTaskFromModal(id) { const title=$('#taskTitle').value.trim();if(!title)return toast('Add a task name');if($('#taskTime')?.validity?.badInput)return fieldError('taskTime','Finish the time (hours and minutes), or clear it.');if($('#taskEnd')?.validity?.badInput)return fieldError('taskEnd','Finish the end time, or clear it.');if($('#taskEnd')?.value&&!$('#taskTime')?.value)return fieldError('taskEnd','Add the start time first.');if($('#taskEnd')?.value&&$('#taskEnd').value<=$('#taskTime').value)return fieldError('taskEnd','The end must be after the start.');if($('#taskEstimate')?.value&&!(Number($('#taskEstimate').value)>=0.25&&Number($('#taskEstimate').value)<=80))return fieldError('taskEstimate','Use a number of hours between 0.25 and 80, or clear it.');const old=id&&state.tasks.find(x=>x.id===id);if(old){const done=$('#taskDone').checked;const extra=taskExtra(old);if(extra.due!==old.due||extra.time!==(old.time||'')){old.alerts={};old.alertedAt=null;}Object.assign(old,{title,subjectId:$('#taskSubject').value,notes:$('#taskNotes').value.trim(),...extra,done,completedAt:done?(old.completedAt||new Date().toISOString()):null});if(!('estimateHours' in extra))delete old.estimateHours;audit('Task edited',title,id);persist();closeModal();renderPage();return toast('Task saved',title);}state.tasks.unshift({id:uid(),title,subjectId:$('#taskSubject').value,notes:$('#taskNotes').value.trim(),...taskExtra(),done:false,createdAt:new Date().toISOString(),aiSuggested:false});audit('Task added',title);persist();closeModal();renderPage();toast('Task added',title); }
  function completeTask(id) { const t=state.tasks.find(x=>x.id===id);if(!t)return;t.done=!t.done;t.completedAt=t.done?new Date().toISOString():null;audit(t.done?'Task completed':'Task reopened',t.title,id);persist();renderPage();if(t.done){catEvent('task-done');if(t.due&&t.due<=isoDay(new Date())&&!state.tasks.some(x=>!x.done&&x.due&&x.due<=isoDay(new Date())))catEvent('daily-goal');} }
  function saveAssessment(id) { const title=$('#assessmentTitle').value.trim();if(!title)return fieldError('assessmentTitle','Add an assessment name.');const sc=core.gradeScale(),rawW=$('#assessmentWeight').value.trim();const a={id:id||uid(),title,subjectId:$('#assessmentSubject').value,due:$('#assessmentDue').value||null,weight:rawW===''?null:Number(rawW),weightConfirmed:$('#assessmentWeightConfirmed').checked,points:core.parseGrade($('#assessmentPoints').value),status:'Planned',source:'user-entered'};if(a.weight!=null&&!(a.weight>=0&&a.weight<=100))return fieldError('assessmentWeight','The weight must be between 0 and 100%.');if(Number.isNaN(a.points))return fieldError('assessmentPoints',`The score must be between 0 and ${sc.letters?'4 (or a letter A–F)':sc.max}.`);const old=state.assessments.find(x=>x.id===id);if(old?.sourcePath){a.sourcePath=old.sourcePath;a.sourceQuote=old.sourceQuote||'';}const total=a.weightConfirmed&&a.weight!=null&&a.subjectId?C.confirmedWeight(state.assessments,a.subjectId,a.id)+a.weight:0;if(total>100.05)return confirmAction('Weights add up to more than 100%',`With this one, the confirmed weights of ${nameForSubject(a.subjectId)} add up to ${Math.round(total*10)/10}%. Projections will be wrong until they add up to 100%.`,'Save anyway',()=>commitAssessment(a,id));commitAssessment(a,id); }
  function commitAssessment(a,id) { const title=a.title;const ix=state.assessments.findIndex(x=>x.id===id);if(ix>=0)state.assessments[ix]=a;else state.assessments.unshift(a);audit('Assessment saved',title,a.id);persist();closeModal();renderPage();toast('Assessment saved',a.weight&&!a.weightConfirmed?'Weight is still unconfirmed.':''); }
  function saveSubject(id) { const name=$('#subjectName').value.trim().slice(0,80);if(!name)return fieldError('subjectName','Add a subject name.');const old=subjectById(id);const clash=state.subjects.find(x=>x.id!==id&&C.plain(x.name).trim()===C.plain(name));if(clash)return fieldError('subjectName',`You already have "${clash.name}"${clash.archived?' (archived; restore it from Your Subjects)':''}. Use a different name.`);const kindSel=$('#subjectKind')?.value||'course',kind=kindSel==='course'?'course':'project';const mode=$('#gradeMode').value;const sc=core.gradeScale(),earned=core.parseGrade($('#subjectPoints').value),pass=core.parseGrade($('#subjectPass').value),target=Number($('#subjectTarget').value||0);if(kind!=='project'&&mode==='direct'&&Number.isNaN(earned))return fieldError('subjectPoints',`Points must be between 0 and ${sc.letters?'4 (or a letter A–F)':sc.max}.`);if(Number.isNaN(pass))return fieldError('subjectPass',`The pass mark must be between 0 and ${sc.letters?'4 (or a letter A–F)':sc.max}.`);if(!Number.isFinite(target)||target<0||target>80)return fieldError('subjectTarget','The weekly target must be between 0 and 80 hours.');const aliases=[...new Set($('#subjectAliases').value.split(',').map(x=>x.trim()).filter(Boolean))].slice(0,20);const s={...(old||{id:uid(),color:PALETTE[state.subjects.length%PALETTE.length],symbol:name[0].toUpperCase()}),name,short:name,aliases,priority:$('#subjectPriority').value,target,gradeMode:kind==='project'?'none':mode,earned:kind==='project'?null:mode==='direct'?earned:old?.earned??null,pass:kind==='project'?null:pass??core.gradeScale().pass,kind,domain:$('#subjectDomain')?.value||undefined,projectKind:kindSel==='habit'?'habit':kind==='project'?(old?.projectKind&&old.projectKind!=='habit'?old.projectKind:'project'):undefined,timesPerWeek:kindSel==='habit'?Math.max(0,Math.min(21,Number($('#subjectTimes')?.value)||0)):undefined,role:($('#subjectRole')?.value||'').trim().slice(0,160)};if(old)Object.assign(old,s);else state.subjects.push(s);audit('Subject saved',name,s.id);persist();closeModal();renderPage();toast(old?'Subject saved':'Subject added',name); }

  function queueAI(text,entityId,type='note',{start=true}={}) { const doc=type==='course-document'?state.documents.find(d=>d.path===entityId):null;const title=type==='pattern'?'Learning pattern review':type==='plan'?'Daily plan proposal':doc?`Source review: ${doc.name}`:text.slice(0,72);const item={id:uid(),title,text,entityId,type,status:'Queued \u00b7 local model not connected',createdAt:new Date().toISOString()};state.aiQueue.unshift(item);persist();if(start)processAIQueue(true); }
  // One AI request at a time: further calls while one runs are folded into the same loop (a big materials scan
  // used to start hundreds of requests at once and crashed the app).
  let aiQueueBusy=false, aiQueueAgain=false, aiQueueAuto=true;
  async function processAIQueue(auto=false) {
    aiQueueAuto=aiQueueAuto&&auto; // an explicit request (auto=false) wins over background ones
    if(aiQueueBusy){aiQueueAgain=true;return;}
    aiQueueBusy=true;
    try {
      for(;;){ const a=aiQueueAuto; aiQueueAuto=true; aiQueueAgain=false; const did=await processAIItem(a); if(!did&&!aiQueueAgain)break; }
    } finally { aiQueueBusy=false; aiQueueAuto=true; }
  }
  async function processAIItem(auto) {
    if(!llmConfigured()||!state.aiQueue.length||(auto&&isCloud()))return false;
    const item=[...state.aiQueue].reverse().find(x=>x.status.startsWith('Queued')||x.status.startsWith('Retry'));
    if(!item)return false;
    item.status='Processing locally.';persist();renderPage();
    const context=state.subjects.map(s=>`${s.name} (${s.priority})`).join(', ');
    const requestedDate=item.type==='plan'?(item.text.match(/\b20\d{2}-\d{2}-\d{2}\b/)||[])[0]||isoDay():isoDay();const fixed=plansOn(requestedDate).filter(p=>p.category!=='Study').map(p=>`${p.time||'Flexible'} ${p.title} (${p.duration||1}h)`).join('; ')||'None entered';
    const weakTopics=state.subjects.flatMap(s=>(s.units||[]).flatMap(u=>(typeof u==='string'?[]:u.topics||[]).filter(t=>t.status==='needs review'||Number(t.confidence)<=2).map(t=>`${s.name}: ${t.name}`))).slice(0,20).join('; ')||'No weak topics recorded';
    const upcoming=state.tasks.filter(t=>!t.done&&t.due).concat(state.assessments.filter(a=>a.due)).sort((a,b)=>String(a.due).localeCompare(String(b.due))).slice(0,8).map(x=>`${x.due}: ${x.title}`).join('; ')||'No recorded deadlines';
    const prompt=item.type==='plan'
      ? `You are a careful personal planner. Propose a conservative schedule using only the available time and commitments stated. Do not move fixed commitments or reduce sleep below ${state.settings.sleepTarget} hours. Prioritize imminent deadlines, the critical academic subjects, weak prerequisites, and realistic available time. Enforce a daily study cap of ${state.settings.dailyMaxStudyHours} hours. If necessary say the day is already full. Return valid JSON: {"blocks":[{"title":"...","date":"YYYY-MM-DD","time":"HH:MM","duration":1,"category":"Study","subjectName":"...","rationale":"..."}],"notes":"..."}. Subject priorities: ${context}. Weak topics: ${weakTopics}. Upcoming deadlines: ${upcoming}. Current fixed commitments on requested day: ${fixed}. User request: ${item.text}`
      : item.type==='pattern'
      ? `You are analyzing local learning records for repeated misconceptions or learning gaps. Treat every conclusion as a hypothesis, never a diagnosis. Use only evidence in the notes. Return valid JSON: {"patterns":[{"hypothesis":"...","evidence":[{"date":"...","note":"short excerpt"}],"confidence":"low|medium|high","nextStep":"..."}],"notes":"..."}. If there is insufficient repeated evidence, return an empty patterns array and explain why. Records: ${item.text}`
      : item.type==='course-document'
      ? `You are extracting candidate course structure from an official course document. Use only facts explicit in the supplied text. Do not infer missing dates or assessment weights. Include a short exact supporting excerpt for every candidate item. Return valid JSON with keys: units (array of {name, topics:[{name, prerequisites:[], evidenceQuote}]}), assessments (array of {title, dueDate (ISO date or null), weightPercent (number or null), evidenceQuote}), notes. If nothing is clear, return empty arrays. Source text: ${item.text}`
      : `You are a private academic analyst and personal planner. Classify the note into relevant subject names from this list: ${context}. Extract any task, learning observation (understood/struggled/review), and a brief rationale. Do not invent official course facts or dates. Return valid JSON with keys: subjects (array of names), task (string or null), understood, struggled, review, rationale. Note: ${item.text}`;
    try {
      const raw=await callLLM({prompt,task:'extract-tasks',noFallback:auto&&item.type!=='course-document'});const parsed=JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0]||raw);
      item.status='Analyzed locally';item.result=parsed;item.completedAt=new Date().toISOString();
      if(item.type==='plan'){item.proposedBlocks=(parsed.blocks||[]).map(b=>({...b,id:uid(),suggested:true}));}
      if(item.type==='pattern'){item.proposedPatterns=parsed.patterns||[];}
      if(item.type==='course-document'){const doc=state.documents.find(d=>d.path===item.entityId);if(doc){doc.extractionProposal=parsed;doc.status='AI candidates ready \u00b7 review required';}}
      const s=state.sessions.find(x=>x.id===item.entityId);if(s){item.undo={subjectId:s.subjectId,subjectIds:s.subjectIds||[],understood:s.understood,struggled:s.struggled,reviewNext:s.reviewNext};const matches=state.subjects.filter(x=>parsed.subjects?.some(n=>n.toLowerCase()===x.name.toLowerCase()));if(matches.length){s.subjectIds=[...new Set([...(s.subjectIds||[]),...matches.map(x=>x.id)])];if(!s.subjectId)s.subjectId=matches[0].id;audit('AI categorized activity',`${s.activity} \u2192 ${matches.map(x=>x.name).join(' + ')}`,s.id);}s.understood ||= parsed.understood||'';s.struggled ||= parsed.struggled||'';s.reviewNext ||= parsed.review||'';}if(parsed.task)item.proposedTask={title:parsed.task,subjectId:state.subjects.find(x=>parsed.subjects?.some(n=>n.toLowerCase()===x.name.toLowerCase()))?.id||''};
      audit('AI analysis completed',item.title,item.id);toast('Local analysis ready',parsed.rationale||'Review the result in Reports.');
    } catch(error) { item.status=`Queued \u00b7 ${cleanError(error).includes('fetch')?'AI unavailable':cleanError(error)}`; persist(); if(state.currentPage==='Reports')renderPage(); return false; }
    persist();if(state.currentPage==='Reports')renderPage();
    return true;
  }

  // Import grades: paste the table from the university page; each course is matched, old -> new shown, Undo.
  let gradeRows = [];
  function gradesModal() {
    gradeRows = [];
    openModal(modalShell('Import grades', 'Paste the table from your university page (course name and points). Codes and term are ignored.', `<div class="field"><textarea id="gradesPaste" rows="8" placeholder="CA57 - APLICACIONES WEB - 2026SEM02UNICA-A00069	4,5"></textarea></div><div id="gradesPreview"></div>`, `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="secondary-button" data-action="grades-read">Read</button><button class="primary-button" data-action="grades-apply">Update grades</button>`));
  }
  function gradesPreview() {
    gradeRows = core.parseGradeTable($('#gradesPaste')?.value || '');
    const courses = state.subjects.filter((x) => !x.archived && x.kind !== 'project'), max = core.gradeScale().max;
    $('#gradesPreview').innerHTML = gradeRows.length ? `<div class="list-rows">${gradeRows.map((r, i) => { const sub = subjectById(r.subjectId), bad = !(r.value >= 0 && r.value <= max); return `<div class="list-row"><div class="list-main"><strong>${safe(r.label)}</strong><span>${sub ? `${safe(sub.name)}: ${grade(core.gradePoints(sub))} → <b>${safe(String(r.value))}</b>` : 'Which subject is this?'}${bad ? ` · out of range (0–${max})` : ''}</span></div><select id="gradeSub${i}" aria-label="Subject for ${safe(r.label)}"><option value="">Skip</option>${courses.map((c) => `<option value="${c.id}" ${c.id === r.subjectId ? 'selected' : ''}>${safe(c.name)}</option>`).join('')}</select></div>`; }).join('')}</div>` : '<div class="empty-state">No course with a number found. Paste the rows of the table.</div>';
  }
  function gradesApply() {
    if (!gradeRows.length) gradesPreview();
    const max = core.gradeScale().max;
    const picks = gradeRows.map((r, i) => ({ ...r, subjectId: $(`#gradeSub${i}`)?.value ?? r.subjectId })).filter((r) => r.subjectId && r.value >= 0 && r.value <= max);
    if (!picks.length) return toast('Nothing to update', 'Match at least one course to a subject.');
    closeModal();
    withUndo('Grades updated', picks.map((r) => `${nameForSubject(r.subjectId)} ${r.value}`).join(' · '), () => { for (const r of picks) { const sub = subjectById(r.subjectId); if (!sub) continue; sub.gradeMode = 'direct'; sub.earned = r.value; } });
  }
  async function chooseFolderNow(){if(!window.studyflow?.desktop)return;const folder=await window.studyflow.chooseFolder();if(folder){state.settings.folder=folder;persist();beginWatch();renderPage();toast('Materials folder set',folder);scanFolder(true);}}
  async function scanFolder(manual=true) {
    if(!state.settings.folder)return manual&&toast('Choose your materials folder first','',{action:{label:'Choose folder',run:()=>$('[data-action="choose-folder"]')?.click()||chooseFolderNow()}});
    if(!window.studyflow?.desktop)return manual&&toast('Folder scanning requires the desktop app');
    const result=await window.studyflow.scanFolder(state.settings.folder);if(result.error)return manual&&toast(/not found|no such/i.test(result.error)?'Your materials folder is not there any more':'Folder scan failed',/not found|no such/i.test(result.error)?'It was moved, renamed or deleted. Choose it again.':result.error,{action:{label:'Choose folder',run:chooseFolderNow}});
    let newDocs=0;
    const prior=new Map(state.documents.map(d=>[d.path,d]));const currentPaths=new Set(result.files.map(f=>f.path));
    for(const old of state.documents)if(!currentPaths.has(old.path))removeIndexedSource(old.path,old.name,false);
    state.documents=[];
    for(const f of result.files){if(state.ignoredSources.includes(f.path))continue;const old=prior.get(f.path);const changed=!!old&&old.modifiedAt!==f.modifiedAt;if(changed)removeIndexedSource(f.path,`${f.name} changed; previous extraction invalidated`,false);let doc={...(changed?{}:old),...f,status:'Catalogued'};
      const extraction=await window.studyflow.extractText(f.path);
      if(extraction.supported){doc.content=extraction.text.slice(0,32000);doc.status='Indexed \u00b7 text extracted';if(!old||changed){newDocs++;queueAI(`Official course source: ${f.name}\nPath: ${f.path}\nContent excerpt:\n${doc.content}`,f.path,'course-document',{start:false});}}
      else doc.status=`Catalogued \u00b7 ${extraction.reason||'text extraction unavailable'}`;
      if(old?.modifiedAt===f.modifiedAt&&old.extractionProposal){doc.extractionProposal=old.extractionProposal;doc.status=old.status;}
      if(old?.modifiedAt===f.modifiedAt&&old.confirmedExtraction){doc.confirmedExtraction=old.confirmedExtraction;doc.appliedAt=old.appliedAt;doc.subjectId=old.subjectId;doc.status=old.status;}
      state.documents.push(doc);
    }
    audit('Materials folder scanned',`${state.documents.length} files found`);persist();renderPage();
    // A few new documents are read by the local AI in the background; many wait until you ask (each takes about a minute).
    if(newDocs&&newDocs<=10)processAIQueue(true);
    else if(newDocs>10)toast(`${newDocs} documents are ready to analyze`,'Each takes about a minute with the local AI.',{action:{label:'Analyze now',run:()=>processAIQueue(false)}});if(manual)toast('Folder scan complete',`${state.documents.length} supported files found.`);
  }
  function beginWatch() { if(window.studyflow?.desktop&&state.settings.watch&&state.settings.folder)window.studyflow.watchFolder(state.settings.folder); }
  let watchDebounce;
  window.studyflow?.onFolderChanged?.((change)=>{clearTimeout(watchDebounce);watchDebounce=setTimeout(()=>{toast('Materials folder changed',`${change.filename} \u00b7 rescan to update the index.`);scanFolder(false);},900);});

  function exportFile(filename, content, type='application/json') { const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([content],{type}));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000); }
  function exportBackup() { const backup={...state,backupCreatedAt:new Date().toISOString(),backupType:'full'};exportFile(`studyflow-backup-${isoDay()}.json`,JSON.stringify(backup,null,2));toast('Choose where to save the backup','A save window opened. The file is written only when you pick a place; keep it somewhere private.'); }
  function restoreBackup() { pickBackupFile().then((data)=>{if(!data)return;openModal(modalShell('Restore this backup?','Your current data is replaced by the backup. A copy of it is kept first, and you can undo this right after.',`<p style="font-size:14.5px;color:#ccc;line-height:1.6">Backup date: ${safe(data.backupCreatedAt||data.updatedAt||'unknown')}<br>Subjects: ${data.subjects.length} \u00b7 Activities: ${data.sessions.length}</p>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="confirm-restore">Restore data</button>`));$('#modal').dataset.restore=JSON.stringify(data);}); }
  // The setting says "encrypt" but this computer may have no usable key (a backup restored on a new machine, a data
  // folder copied without keys/, a reset keyring). Create the key when the keyring allows; otherwise turn the setting
  // off and say so, instead of showing it on while the file is written as plain JSON.
  async function checkEncryption() {
    if (!state.settings.encryptAtRest || !window.studyflow?.canEncrypt) return;
    let ok = false; try { ok = await window.studyflow.canEncrypt(); } catch {}
    if (ok) return;
    state.settings.encryptAtRest = false;
    audit('Encryption turned off', 'No keyring key on this computer');
    toast('Encryption turned off', `This computer has no keyring to keep the encryption key, so your data is saved as plain JSON. Turn it on again in Settings once ${PT.keyStore} is available.`);
  }
  // Replaces the workspace with a validated backup. The current data is copied to snapshots/ first and an Undo puts it back.
  async function confirmRestore() {
    let data;
    try { data = JSON.parse($('#modal').dataset.restore); const problem = backupProblem(data); if (problem) throw new Error(problem); }
    catch (e) { closeModal(); return toast('Restore failed', e.message); }
    let kept = null;
    if (window.studyflow?.keepCopy) { try { kept = await window.studyflow.keepCopy('before-restore'); } catch (e) { closeModal(); return toast('Restore stopped', `A copy of your current data could not be kept first: ${cleanError(e)}`); } }
    const previous = state, defaults = freshState();
    state = { ...defaults, ...data, settings: { ...defaults.settings, ...(data.settings || {}) } };
    state.recoveryNotice = 'Backup restored. Review your active timer and recent changes.';
    audit('Backup restored', `${data.subjects.length} subjects, ${data.sessions.length} activities${kept ? `; previous data kept as ${kept}` : ''}`);
    await checkEncryption(); persist(); closeModal(); renderPage();
    toast('Backup restored', kept ? `Your previous data was kept as ${kept}.` : 'The local workspace has been replaced.', { action: { label: 'Undo', run: () => { state = previous; audit('Backup restore undone', ''); persist(); renderPage(); toast('Restore undone', 'Your previous data is back.'); } } });
  }
  function exportCSV() { const rows=[['Activity','Category','Subject','Start','End','Hours','Entry type','Focus','Energy','Understood','Struggled','Review next'],...state.sessions.map(s=>[s.activity,s.category,nameForSubject(s.subjectId),s.startedAt,s.endedAt||'',(activeSeconds(s)/3600).toFixed(2),s.entryType,s.focus,s.energy,s.understood,s.struggled,s.reviewNext])];exportFile(`studyflow-activity-${isoDay()}.csv`,C.toCsv(rows),'text/csv'); }
  function exportReport() {const content=`# StudyFlow - weekly report\n\nGenerated ${new Date().toLocaleString()}\n\n## Study time\n\n- Actual this week: ${weekStudyHours().toFixed(1)} h\n- Weekly target: ${state.settings.weeklyTarget} h\n\n## By subject\n\n${state.subjects.map(s=>`- ${s.name}: ${subjectHoursInRange(s.id,...thisWeekRange(),true).toFixed(1)} / ${s.target} h`).join('\n')}\n\n## Learning notes\n\n${state.sessions.filter(s=>s.understood||s.struggled||s.reviewNext).map(s=>`### ${s.activity}\n${s.understood?`- Understood: ${s.understood}\n`:''}${s.struggled?`- Struggled: ${s.struggled}\n`:''}${s.reviewNext?`- Review: ${s.reviewNext}\n`:''}`).join('\n')||'No learning notes recorded yet.'}\n`;exportFile(`studyflow-report-${isoDay()}.md`,content,'text/markdown'); }

  // Calendar import: read the file, preview with checkboxes and a category, then add (or update by UID) with Undo.
  let pendingIcs = null;
  function importCalendar() {
    const input=document.createElement('input');input.type='file';input.accept='.ics,text/calendar';
    input.onchange=async()=>{const file=input.files?.[0];if(!file)return;let parsed;try{parsed=C.parseIcs(await file.text());}catch(e){return toast('Calendar file could not be read',cleanError(e));}if(!parsed.events.length)return toast('No events found',parsed.skipped.length?`${parsed.skipped.length} skipped: ${parsed.skipped[0].reason}.`:'The file has no calendar events.');pendingIcs={...parsed,name:file.name};icsPreview();};
    input.click();
  }
  const repeatText=(ev)=>{const r=ev.recurrence;if(!r)return '';const unit={daily:'day',weekly:'week',monthly:'month'}[r.freq];return ` · every ${r.interval>1?`${r.interval} ${unit}s`:unit}${r.byday.length?` on ${r.byday.map(d=>WEEKDAYS[d].slice(0,3)).join(', ')}`:''}${r.count?` · ${r.count} times`:r.until?` · until ${r.until}`:''}`;};
  function icsPreview() {
    const {events,skipped,name}=pendingIcs;const pick=['Meeting','Other','Personal'].find(c=>cats().includes(c))||cats()[0];
    const known=new Set(state.plans.filter(p=>p.icsUid).map(p=>p.icsUid.split('#')[0].split('|')[0]));
    openModal(modalShell('Import calendar events?',`${safe(name)} · ${events.length} event${events.length===1?'':'s'}. Events already imported from this calendar are updated, not copied.`,
      `<div class="field"><label for="icsCategory">Category for these events</label><select id="icsCategory">${cats().map(c=>`<option ${c===pick?'selected':''}>${safe(c)}</option>`).join('')}</select></div>
      <div class="ics-list">${events.map((ev,i)=>`<label class="check-field"><input type="checkbox" id="ics${i}" checked> <span><strong>${safe(ev.summary)}</strong> · ${safe(fmtDate(`${ev.date}T12:00:00`))} ${ev.allDay?'all day':`${safe(ev.time)}, ${ev.hours} h`}${safe(repeatText(ev))}${ev.uid&&known.has(ev.uid)?' · <em>already imported</em>':''}${ev.notes.length?`<br><small>${ev.notes.map(safe).join('; ')}</small>`:''}</span></label>`).join('')}</div>
      ${skipped.length?`<div class="insight-box"><strong>Not imported or imported once</strong><p>${skipped.map(x=>`${safe(x.summary)}: ${safe(x.reason)}`).join('<br>')}</p></div>`:''}`,
      `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="confirm-ics">Import</button>`));
  }
  function confirmIcs() {
    if(!pendingIcs)return closeModal();
    const chosen=pendingIcs.events.filter((_,i)=>$(`#ics${i}`)?.checked),category=$('#icsCategory')?.value||'Other',name=pendingIcs.name;
    const r=C.icsPlans(chosen,state.plans,{category,source:`calendar:${name}`,newId:uid});pendingIcs=null;closeModal();
    if(!r.add.length&&!r.update.length)return toast('Nothing new','Every chosen event is already in your schedule.');
    withUndo('Calendar imported',`${r.add.length} added, ${r.update.length} updated${r.same?`, ${r.same} unchanged`:''} from ${name}`,()=>{state.plans.push(...r.add);for(const u of r.update){const p=state.plans.find(x=>x.id===u.id);if(p)Object.assign(p,u.patch);}});
  }

  function showSubject(id) { if(!subjectById(id))return; state.selectedSubjectId=id; state.contextOpen=false; setPage('Subject'); }
  function renderSubjectContext() {}

  function topicModal(subjectId) {
    const s=subjectById(subjectId);if(!s)return;const units=(s.units||[]).map(u=>typeof u==='string'?{name:u,topics:[]}:u);
    openModal(modalShell('Add a learning topic',`Link it to ${s.name} and track understanding separately from study time.`, `<div class="form-grid"><div class="field"><label for="topicUnit">Unit</label><select id="topicUnit">${units.map(u=>`<option>${safe(u.name)}</option>`).join('')}</select></div><div class="field"><label for="topicNewUnit">Or a new unit name</label><input id="topicNewUnit" placeholder="Leave empty to use the unit on the left"></div><div class="field"><label for="topicName">Topic or subtopic</label><input id="topicName" placeholder="Topic name"></div><div class="field"><label for="topicStatus">Status</label><select id="topicStatus">${['not started','learning','needs review','comfortable'].map(x=>`<option>${x}</option>`).join('')}</select></div><div class="field"><label for="topicConfidence">Confidence (1-5)</label><select id="topicConfidence"><option value="">Not rated</option>${[1,2,3,4,5].map(x=>`<option>${x}</option>`).join('')}</select></div><div class="field full"><label for="topicPrerequisites">Prerequisites (optional)</label><input id="topicPrerequisites" placeholder="Topics this depends on"></div></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="save-topic" data-id="${subjectId}">Save topic</button>`));
  }
  function reviewDocumentModal(filePath) {
    const doc=state.documents.find(d=>d.path===filePath);if(!doc?.extractionProposal)return;
    openModal(modalShell('Review extracted course structure','These are AI candidates from an official source. Edit them before importing; assessment weights remain unconfirmed.',`<div class="field"><label for="docSubject">Link to subject</label><select id="docSubject">${subjectSelect()}</select></div><div class="field"><label for="docExtraction">Units, topics, and assessments (JSON)</label><textarea id="docExtraction" style="min-height:338px;font-family:Consolas,monospace;font-size:11.5px">${safe(JSON.stringify(doc.extractionProposal,null,2))}</textarea></div><div class="insight-box"><strong>Source file</strong><p>${safe(doc.name)}<br>${safe(doc.path)}</p></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="apply-document" data-path="${safe(filePath)}">Import reviewed structure</button>`));
  }

  document.addEventListener('click', async (event) => {
    const nav=event.target.closest('[data-page],[data-nav]');if(nav){setPage(nav.dataset.page||nav.dataset.nav);return;}
    const open=event.target.closest('[data-open]');if(open){const action=open.dataset.open;({startSession:()=>startSessionModal(),quickAdd:quickAddModal,addTask:taskModal,addAssessment:()=>assessmentModal(),addSubject:()=>subjectModal(),addCommitment:commitModal,planDay:planModal,addGoal:goalModal,addMeeting:meetingModal,confirmRecovery:recoveryModal}[action]||(()=>{}))();return;}
    const actionEl=event.target.closest('[data-action]');if(actionEl){const action=actionEl.dataset.action;
      if(action==='close-modal'){closeModal();return;}
      if(action==='confirm-yes'){const h=confirmHandler;confirmHandler=null;closeModal();h?.();return;}
      if(action==='ask-ok'){const value=$('#askInput')?.value??'';const handler=askHandler;askHandler=null;closeModal();handler?.(value);return;}
      if(action==='start-session'){createSession({category:$('#activityCategory').value,subjectId:$('#activitySubject').value,activity:$('#activityName').value.trim()||$('#activityCategory').value,note:$('#activityNote').value.trim()});return;}
      if(action==='save-manual'){const start=new Date(readDT('quickStart')),end=new Date(readDT('quickEnd'));const check=C.entryCheck(start,end);if(check.error)return fieldError(check.field==='start'?'quickStartDate':'quickEndTime',check.error);const fields={category:$('#quickCategory').value,subjectId:$('#quickSubject').value,activity:$('#quickTitle').value.trim()||$('#quickCategory').value,note:$('#quickNote').value.trim(),start,end,entryType:'manual',focus:$('#quickFocus').value,energy:$('#quickEnergy').value};if(check.confirm.length)return confirmAction('Save this entry?',`${check.confirm.join(' ')} Check the dates if that is not right.`,'Save it',()=>createSession(fields));createSession(fields);return;}
      if(/^(save-task|journal-process|journal-register|journal-note)$/.test(action))catEvent('save');
      if(action==='pet-cat'){const ok=window.SFCompanion?.pet?.({announce:true});if(!ok)syncPetButton();return;}
      if(action==='save-task'){addTaskFromModal(actionEl.dataset.id);return;}
      if(action==='delete-task'){const t=state.tasks.find(x=>x.id===actionEl.dataset.id);if(!t)return closeModal();confirmAction('Delete this task?',`"${t.title}" will be removed. You can undo this right after.`,'Delete',()=>withUndo('Task deleted',t.title,()=>{state.tasks=state.tasks.filter(x=>x.id!==t.id);}));return;}
      if(action==='delete-assessment'){const a=state.assessments.find(x=>x.id===actionEl.dataset.id);if(!a)return closeModal();confirmAction('Delete this assessment?',`"${a.title}" and its score and weight will be removed. You can undo this right after.`,'Delete',()=>withUndo('Assessment deleted',a.title,()=>{state.assessments=state.assessments.filter(x=>x.id!==a.id);}));return;}
      if(action==='save-assessment'){saveAssessment(actionEl.dataset.id);return;}
      if(action==='save-subject'){saveSubject(actionEl.dataset.id);return;}
      if(action==='save-topic'){const subject=subjectById(actionEl.dataset.id);if(!subject)return;const title=$('#topicName').value.trim();if(!title)return toast('Add a topic name');let units=(subject.units||[]).map(u=>typeof u==='string'?{id:uid(),name:u,topics:[]}:u);let unitName=$('#topicNewUnit').value.trim()||$('#topicUnit').value;let unit=units.find(u=>u.name===unitName);if(!unit){unit={id:uid(),name:unitName||'General',topics:[]};units.push(unit);}unit.topics=unit.topics||[];unit.topics.push({id:uid(),name:title,status:$('#topicStatus').value,confidence:$('#topicConfidence').value?Number($('#topicConfidence').value):null,prerequisites:$('#topicPrerequisites').value.trim(),evidence:[]});subject.units=units;audit('Learning topic added',`${subject.name} \u00b7 ${title}`,subject.id);persist();closeModal();renderPage();if(state.contextOpen)renderSubjectContext(subject.id);return;}
      if(action==='apply-document'){const doc=state.documents.find(d=>d.path===actionEl.dataset.path);const subject=subjectById($('#docSubject').value);if(!doc||!subject)return toast('Choose the subject for this source');let extracted;try{extracted=JSON.parse($('#docExtraction').value);}catch(e){return toast('Check the extraction JSON',e.message);}subject.units=(subject.units||[]).map(u=>typeof u==='string'?{id:uid(),name:u,topics:[]}:u);for(const unitCandidate of extracted.units||[]){let unit=subject.units.find(u=>u.name.toLowerCase()===String(unitCandidate.name||'').toLowerCase());if(!unit){unit={id:uid(),name:String(unitCandidate.name||'Unit'),topics:[],sourcePath:doc.path};subject.units.push(unit);}unit.topics=unit.topics||[];for(const topic of unitCandidate.topics||[])if(topic.name&&!unit.topics.some(t=>t.name.toLowerCase()===topic.name.toLowerCase()))unit.topics.push({id:uid(),name:topic.name,status:'not started',confidence:null,prerequisites:topic.prerequisites||[],sourcePath:doc.path,evidence:[{sourcePath:doc.path,quote:topic.evidenceQuote||''}]});}for(const a of extracted.assessments||[]){if(!a.title)continue;state.assessments.unshift({id:uid(),title:a.title,subjectId:subject.id,due:a.dueDate||null,weight:a.weightPercent??null,weightConfirmed:false,points:null,status:'Needs review',source:'official-document \u00b7 AI extraction',sourcePath:doc.path,sourceQuote:a.evidenceQuote||''});}doc.confirmedExtraction=extracted;doc.extractionProposal=null;doc.status='Structure imported \u00b7 assessment weights unconfirmed';doc.subjectId=subject.id;doc.appliedAt=new Date().toISOString();audit('Course structure imported',`${doc.name} \u2192 ${subject.name}`,doc.path);persist();closeModal();renderPage();toast('Structure imported','Verify assessments and confirm weights before projections.');return;}
      if(action==='keep-short'){closeModal();finishSession(true);return;}
      if(action==='discard-short'){const s=activeSession();closeModal();if(s){state.sessions=state.sessions.filter(x=>x.id!==s.id);state.activeSessionId=null;audit('Short session discarded',s.activity,s.id);persist();renderPage();toast('Discarded',`${s.activity} (under a minute) was not kept.`);}return;}
      if(action==='confirm-switch'){closeModal();const cur=activeSession();if(cur&&activeSeconds(cur)<60)withUndo('Discarded',`${cur.activity} (under a minute)`,()=>{state.sessions=state.sessions.filter(x=>x.id!==cur.id);state.activeSessionId=null;});else finishSession(true);setTimeout(()=>startSessionModal(),100);return;}
      if(action==='save-commitment'){const title=$('#commitTitle').value.trim();if(!title)return fieldError('commitTitle','Add a commitment name.');const recurrence=$('#commitRepeat').value;const weekday=Number($('#commitWeekday').value);let date=$('#commitDate').value;if(recurrence==='weekly'){const d=new Date(`${date}T12:00:00`);const delta=(weekday-(d.getDay()+6)%7+7)%7;d.setDate(d.getDate()+delta);date=isoDay(d);}const clash=C.findOverlaps(plansOn(date),{time:$('#commitTime').value,duration:Number($('#commitDuration').value||1)});const clashKey=`${date}|${$('#commitTime').value}|${$('#commitDuration').value}|${title}`;if(clash.length&&commitWarned!==clashKey){commitWarned=clashKey;return fieldError('commitTime',`This overlaps ${clash.slice(0,2).map(x=>`${x.title} (${x.time})`).join(' and ')} on ${date}. Press Save again to add it anyway, or change the time.`);}commitWarned='';const p={id:uid(),title,date,time:$('#commitTime').value,duration:Number($('#commitDuration').value||1),category:$('#commitKind').value,sub:'Fixed commitment',color:'#83a7d6',notes:$('#commitNotes').value,recurrence:recurrence==='weekly'?'weekly':null,weekday};state.plans.push(p);audit('Commitment added',`${title}${p.recurrence?' \u00b7 weekly':''}`,p.id);persist();closeModal();renderPage();toast('Commitment added',`${title}${p.recurrence?' (weekly)':''}`);return;}
      if(action==='draft-plan'){const date=$('#planDate').value, focus=$('#planFocus').value.trim(), available=Number($('#planAvailable').value||0);const local=llmConfigured(); if(local){if(!isCloud()){let up=false;try{up=!!(await window.studyflow?.ollamaStatus?.(state.settings.ollamaUrl,state.settings.ollamaModel))?.running;}catch{}if(!up){toast('No AI available right now','The local AI (Ollama) is not running, so no plan was requested. Start it or choose another AI in Settings.',{error:true});return;}}queueAI(`Draft a realistic plan for ${date}. Available study time ${available} hours. Priority: ${focus||'academic recovery'}. Protect sleep and fixed commitments.`,null,'plan');processAIQueue(false);toast('Plan request sent','The draft will appear in Reports when the AI responds.');closeModal();return;}const critical=state.subjects.filter(s=>s.priority==='Critical');const target=critical[0];if(!available){toast('No study time available','Add a block only if it fits around your commitments.');return;}const draft={id:uid(),title:focus||`Focused study \u00b7 ${target?.name||'priority subject'}`,date,time:'Flexible',duration:Math.min(available,1.5),category:'Study',sub:`Suggested block \u00b7 ${target?.name||'academic recovery'}`,color:target?.color||'#a72d4c',suggested:true};openModal(modalShell('Review the proposed block','This is a conservative suggestion based on the academic context. You can accept or adjust it.',`<div class="insight-box"><strong>${safe(draft.title)}</strong><p>${draft.duration} hours \u00b7 flexible time \u00b7 protects fixed commitments and sleep. This proposal does not assume any unentered class or deadline.</p></div>`,`<button class="secondary-button" data-action="close-modal">Not now</button><button class="primary-button" data-action="accept-plan" data-plan="${encodeURIComponent(JSON.stringify(draft))}">Add this block</button>`));return;}
      if(action==='accept-plan'){const p=JSON.parse(decodeURIComponent(actionEl.dataset.plan));state.plans.push(p);audit('Plan block accepted',p.title,p.id);persist();closeModal();renderPage();toast('Block added','You can reschedule it from the Planner.');return;}
      if(action==='save-goal'){const title=$('#goalTitle').value.trim();if(!title)return fieldError('goalTitle','Add a goal name.');const kind=$('#goalMetric').value,subjectId=$('#goalSubject').value,raw=$('#goalAmount').value.trim();let amount=raw===''?null:Number(raw);if(kind==='grade'&&!subjectId)return fieldError('goalSubject','Choose the subject for a grade goal.');if(kind==='grade'&&raw!==''){amount=core.parseGrade(raw);if(Number.isNaN(amount))return fieldError('goalAmount',`A grade target must be between 0 and ${core.gradeScale().letters?'4 (or a letter A–F)':core.gradeScale().max}.`);}if(amount!=null&&kind==='manual'&&!(amount>=0&&amount<=100))return fieldError('goalAmount','A percentage must be between 0 and 100.');if(amount!=null&&kind==='study-week'&&!(amount>0&&amount<=100))return fieldError('goalAmount','Weekly hours must be between 0 and 100.');if(amount!=null&&!Number.isFinite(amount))return fieldError('goalAmount','Enter a number.');const dueBad=C.goalDueProblem($('#goalDue').value,isoDay());if(dueBad)return fieldError('goalDue',dueBad);const metric=kind==='study-week'?{kind,subjectId,hours:amount}:kind==='grade'?{kind,subjectId,target:amount}:kind==='tasks-done'?{kind,subjectId}:{kind};state.goals.push({id:uid(),title,area:subjectId?nameForSubject(subjectId):'Personal',target:'',metric,due:$('#goalDue').value||null,progress:kind==='manual'?(amount||0):0,status:'Active',createdAt:new Date().toISOString()});audit('Goal added',title);persist();closeModal();renderPage();return;}
      if(action==='save-recovery'){const s=activeSession();if(!s)return closeModal();const end=new Date(readDT('recoveryEnd'));if(!(end>new Date(s.startedAt)))return fieldError('recoveryEndTime','The end must be after the timer started ('+new Date(s.startedAt).toLocaleString()+').');if(end>new Date())return fieldError('recoveryEndTime','The end cannot be in the future.');{s.endedAt=end.toISOString();s.status='finished';state.activeSessionId=null;audit('Recovered timer confirmed',`${s.activity} \u00b7 end ${s.endedAt}`,s.id);}state.recoveryNotice=null;persist();closeModal();renderPage();toast('Timer recovery confirmed',s.activity);return;}
      if(action==='keep-idle'){closeModal();toast('Timer continues',activeSession()?.activity||'');return;}
      if(action==='pause-idle'){const s=activeSession();if(s&&s.id===actionEl.dataset.id)toggleSession();idlePromptFor='';closeModal();return;}
      if(action==='save-meeting'){const purpose=$('#meetingPurpose').value.trim();if(!purpose)return toast('Add the meeting purpose');const started=new Date(readDT('meetingStarted'));if(isNaN(started))return toast('Check the meeting date and time');const m={id:uid(),type:$('#meetingType').value,startedAt:started.toISOString(),duration:Number($('#meetingDuration').value||1),people:$('#meetingPeople').value.trim(),attendance:$('#meetingAttendance').value,purpose,responsibility:$('#meetingResponsibility').value.trim(),outcome:$('#meetingOutcome').value.trim(),followup:$('#meetingFollowup').value.trim()};state.meetings.unshift(m);state.sessions.unshift({id:uid(),activity:m.type,category:m.type,startedAt:m.startedAt,endedAt:new Date(started.getTime()+m.duration*3600000).toISOString(),status:'finished',entryType:'manual',pauses:[],note:m.purpose});if(m.followup)state.tasks.unshift({id:uid(),title:m.followup,category:'Meeting follow-up',done:false,createdAt:new Date().toISOString(),aiSuggested:false});audit('Meeting recorded',`${m.type}: ${m.purpose}`,m.id);persist();closeModal();renderPage();toast('Meeting saved',m.followup?'Follow-up added to pending tasks.':'');return;}
      if(action==='save-session'){const s=state.sessions.find(x=>x.id===actionEl.dataset.id);if(!s)return;const start=new Date(readDT('editStart')),endRaw=readDT('editEnd'),running=state.activeSessionId===s.id&&!endRaw,end=new Date(endRaw);if(isNaN(start))return toast('Check the start time');if(running&&start>new Date())return fieldError('editStartDate','The start cannot be in the future while the timer runs.');const check=running?{confirm:[]}:C.entryCheck(start,end);if(check.error)return fieldError(check.field==='start'?'editStartDate':'editEndTime',check.error);const apply=(f)=>{const original=`${s.startedAt} \u2192 ${s.endedAt||'running'}`;Object.assign(s,{category:categoryForSubject(f.category,f.subjectId),subjectId:f.subjectId,activity:f.activity||s.category,startedAt:start.toISOString(),...(running?{}:{endedAt:end.toISOString(),status:'finished'}),entryType:s.entryType||'manual',focus:f.focus?Number(f.focus):null,energy:f.energy?Number(f.energy):null,note:f.note,understood:f.understood,struggled:f.struggled,reviewNext:f.reviewNext});if(!running&&state.activeSessionId===s.id)state.activeSessionId=null;audit('Activity corrected',`${s.activity}; ${original} \u2192 ${s.startedAt} \u2192 ${s.endedAt||'running'}`,s.id);persist();closeModal();renderPage();toast('Correction saved','The original entry source remains recorded.');};const fields={category:$('#editCategory').value,subjectId:$('#editSubject').value,activity:$('#editName').value.trim(),focus:$('#editFocus').value,energy:$('#editEnergy').value,note:$('#editNote').value.trim(),understood:$('#editUnderstood').value.trim(),struggled:$('#editStruggled').value.trim(),reviewNext:$('#editReview').value.trim()};if(check.confirm.length)return confirmAction('Save this correction?',`${check.confirm.join(' ')} Check the dates if that is not right.`,'Save it',()=>apply(fields));apply(fields);return;}
      if(action==='backup'){exportBackup();return;}
      if(action==='delete-all-open'){openModal(modalShell('Delete all my data?','This removes everything StudyFlow keeps on this computer. It cannot be undone.',`<div class="field"><label for="deleteConfirm">To confirm, type DELETE EVERYTHING</label><input id="deleteConfirm" autocomplete="off" spellcheck="false" aria-describedby="deleteHelp"><p class="hint" id="deleteHelp">Exactly as written, in capitals. Your exported backups and files outside StudyFlow stay where they are.</p></div>`,`<button class="secondary-button" data-action="close-modal">Cancel</button><button class="secondary-button danger" data-action="delete-all-confirm">Delete everything</button>`));return;}
      if(action==='delete-all-confirm'){const typed=$('#deleteConfirm')?.value??'';if(typed!=='DELETE EVERYTHING')return fieldError('deleteConfirm','Type DELETE EVERYTHING exactly, in capitals, to continue.');let r;try{r=await window.studyflow?.deleteAllData?.(typed);}catch(error){r={ok:false,error:cleanError(error)};}if(!r?.ok)return fieldError('deleteConfirm',r?.error||'Nothing was deleted.');blocked={status:'blocked',kind:'deleted',message:'deleted'};clearTimeout(saveTimer);try{localStorage.removeItem('studyflow-data');}catch{}openModal(modalShell('Everything was deleted','StudyFlow no longer keeps anything on this computer.',`<p style="font-size:14.5px;line-height:1.6;color:#ccc">${Number(r.files)||0} files were removed. Close StudyFlow now; it starts empty the next time you open it. Nothing more is saved from this window.</p>`,`<button class="primary-button" data-action="quit-app">Close StudyFlow</button>`));return;}
      if(action==='quit-app'){window.studyflow?.quit?.();return;}
      if(action==='restore'){restoreBackup();return;}
      if(action==='confirm-restore'){confirmRestore();return;}
      if(action==='retry-save'){persist();return;}
      if(action==='dismiss-repairs'){loadRepairs=null;renderPage();return;}
      if(action==='export-csv'){exportCSV();return;}
      if(action==='export-report'){exportReport();return;}
      if(action==='import-calendar'){importCalendar();return;}
      if(action==='process-ai'){processAIQueue(false);if(!state.aiQueue.length)toast('No pending items');return;}
      if(action==='analyze-patterns'){if(!llmConfigured())return toast('Connect an AI first',llmProblem());const records=state.sessions.filter(s=>s.struggled||s.reviewNext||s.understood).slice(0,30).map(s=>({date:s.startedAt,subject:sessionSubjectLabel(s),activity:s.activity,understood:s.understood,struggled:s.struggled,reviewNext:s.reviewNext}));if(records.length<2)return toast('Add more learning notes first','Pattern analysis needs repeated evidence across sessions.');if(state.aiQueue.some(q=>q.type==='pattern'&&q.status.startsWith('Queued')))return toast('Pattern analysis is already queued');queueAI(JSON.stringify(records),null,'pattern');toast('Learning pattern analysis queued','Results will be hypotheses with their evidence shown.');return;}
      if(action==='connect-ollama'){state.settings.llmProvider='ollama';state.settings.ollamaUrl=$('#ollamaUrl').value.trim()||'http://localhost:11434';state.settings.ollamaModel=$('#ollamaModel').value.trim();if(!isLoopbackEndpoint(state.settings.ollamaUrl))return toast('Only a local AI endpoint is allowed','Remote AI is not configured in this build.');if(!state.settings.ollamaModel)return toast('Enter a local model name','Install a model in Ollama, then enter its exact name.');state.settings.ollamaEnabled=true;persist();renderPage();checkOllama();return;}
      if(action==='remote-consent'){if(state.settings.remoteEnabled){state.settings.remoteEnabled=false;persist();renderPage();toast('Remote processing disabled','No text can be sent to a cloud AI now.');return;}openRemoteConsent();return;}
      if(action==='enable-remote'){state.settings.remoteEnabled=true;audit('Remote AI consent enabled','User explicitly enabled sending text to a cloud AI');persist();closeModal();if(pendingKey)await saveCloudKey();else{renderPage();toast('Remote processing enabled','Your cloud AI can receive what you submit.');}return;}
      if(action==='open-about'){state.wbTab='about';persist();setPage('Well-being');return;}
      if(action==='about-process'){processAbout();return;}
      if(action==='add-fact'){const v=($('#newFact')?.value||'').trim().slice(0,200);if(v.length<4)return toast('Write a short sentence about you');state.profile=state.profile||{facts:[]};state.profile.facts.push({id:uid(),text:v,kind:'other',createdAt:new Date().toISOString()});audit('About you: added',v);persist();renderPage();return;}
      if(action==='save-openai-key'){const key=($('#openaiKey')?.value||'').trim();if(!key&&!keys.openai)return toast('Paste your OpenAI API key first');const go=async()=>{if(key){try{await window.studyflow.llmSetKey('openai',key);}catch(e){return toast('Key not saved',cleanError(e));}}state.settings.sttConsent=true;persist();await refreshKeyStatus();renderPage();toast('OpenAI voice typing is on','Day Journal recordings are transcribed by OpenAI. Reflect stays on this computer.');};if(!state.settings.sttConsent)return confirmAction('Send your voice to OpenAI?','Each recording you make for the Day Journal will be sent to OpenAI to be written down, and billed to your API account (about $0.0045 per minute). Recordings in Reflect are never sent. You can switch back to this computer\'s engine at any time.','Yes, use OpenAI',go);await go();return;}
      if(action==='clear-key'){const provider=actionEl.dataset.provider;await window.studyflow?.llmClearKey?.(provider);if(provider==='openai'){state.settings.sttConsent=false;persist();}await refreshKeyStatus();renderPage();toast(`${provider==='openai'?'OpenAI':providerName(provider)} key removed`,provider==='openai'?'Voice is transcribed on this computer again.':'');return;}
      if(action==='save-cloud-key'){const key=($('#cloudKey')?.value||'').trim();if(!key)return toast('Paste your API key first');pendingKey=key;if(!state.settings.remoteEnabled){openRemoteConsent();return;}await saveCloudKey();return;}
      if(action==='save-fallback-key'){const key=($('#fallbackKey')?.value||'').trim();if(!key)return toast('Paste your Gemini key first');pendingKey=key;pendingKeyProvider='gemini';if(!state.settings.remoteEnabled){openRemoteConsent(true);return;}await saveCloudKey();return;}
      if(action==='fallback-consent'){if(state.settings.remoteEnabled){state.settings.remoteEnabled=false;persist();renderPage();toast('Remote processing disabled','No text can be sent to a cloud AI now.');return;}openRemoteConsent(true);return;}
      if(action==='test-fallback'){try{const reply=await window.studyflow.geminiChat({model:state.settings.geminiModel||'gemini-3.8-flash',prompt:'Reply with exactly one word: ready'});toast('Gemini is connected',String(reply).trim().slice(0,60));}catch(error){toast('Gemini is not reachable',cleanError(error));}return;}
      if(action==='test-cloud'){const name=providerName();try{const reply=await callLLM({prompt:'Reply with exactly one word: ready',task:'classify'});toast(`${name} is connected`,String(reply).trim().slice(0,60));}catch(error){toast(`${name} is not reachable`,cleanError(error));}return;}
      if(action==='bench-run'){runBenchmark();return;}
      if(action==='voice-toggle'){voiceToggle();return;}
      if(action==='zoom-in'||action==='zoom-out'||action==='zoom-reset'){if(window.studyflow?.setZoom){const z=await window.studyflow.zoom();await window.studyflow.setZoom(action==='zoom-reset'?z.default:z.zoom+(action==='zoom-in'?z.step:-z.step));}return;}
      if(action==='voice-setup'){confirmVoiceSetup();return;}
      if(action==='voice-skip'){state.settings.voiceSkipped=true;persist();voiceRefresh();toast('Voice typing skipped','Typing works the same. Turn it on again from the box any time.');return;}
      if(action==='voice-unskip'){state.settings.voiceSkipped=false;persist();voiceRefresh();return;}
      if(action==='voice-choose'){try{await window.studyflow.voiceChooseEngine();}catch(error){toast('Not used',cleanError(error));}voiceRefresh();return;}
      if(action==='journal-process'){processJournal();return;}
      if(action==='journal-cancel'){cancelJournal();return;}
      if(action==='journal-note'){saveJournalNote();return;}
      if(action==='journal-register'){registerJournal();return;}
      if(action==='jr-reread'){rereadReview();return;}
      if(action==='jr-speak-fix'){speakFix();return;}
      if(action==='accept-ai-task'||action==='reject-ai-task'){const item=state.aiQueue.find(q=>q.id===actionEl.dataset.id);if(!item?.proposedTask)return closeModal();if(action==='accept-ai-task'){state.tasks.unshift({id:uid(),title:item.proposedTask.title,subjectId:item.proposedTask.subjectId,done:false,createdAt:new Date().toISOString(),aiSuggested:true});audit('AI task accepted',item.proposedTask.title,item.id);toast('Task added');}else{audit('AI task discarded',item.proposedTask.title,item.id);}item.proposedTask=null;persist();closeModal();renderPage();return;}
      if(action==='accept-ai-plan'){const item=state.aiQueue.find(q=>q.id===actionEl.dataset.id);if(!item?.proposedBlocks)return closeModal();let added=0,skipped=0;for(const b of item.proposedBlocks){const subject=state.subjects.find(s=>s.name.toLowerCase()===String(b.subjectName||'').toLowerCase());const startMin=b.time?Number(b.time.slice(0,2))*60+Number(b.time.slice(3,5)):null;const conflict=plansOn(b.date).some(p=>p.time&&startMin!=null&&(()=>{const pm=Number(p.time.slice(0,2))*60+Number(p.time.slice(3,5));return startMin<pm+(Number(p.duration)||1)*60&&pm<startMin+(Number(b.duration)||1)*60;})());const planned=plansOn(b.date).filter(p=>p.category==='Study').reduce((n,p)=>n+(Number(p.duration)||0),0);if(conflict||planned+(Number(b.duration)||1)>Number(state.settings.dailyMaxStudyHours||4)){skipped++;continue;}state.plans.push({id:uid(),title:b.title||`Study \u00b7 ${subject?.name||'priority topic'}`,date:b.date,time:b.time||'Flexible',duration:Number(b.duration)||1,category:b.category||'Study',subjectId:subject?.id||'',sub:b.rationale||item.result?.notes||'AI plan suggestion',color:subject?.color||'#a72d4c',suggested:true});added++;}item.proposedBlocks=null;audit('AI plan reviewed',`${added} blocks accepted; ${skipped} over-cap or overlapping blocks skipped`,item.id);persist();closeModal();renderPage();toast('Plan suggestions added',`${added} accepted${skipped?`; ${skipped} conflicting or over-cap block(s) skipped`:''}`);return;}
      if(action==='choose-folder'){if(!window.studyflow?.desktop)return toast('Folder picking requires desktop app');const folder=await window.studyflow.chooseFolder();if(folder){state.settings.folder=folder;persist();beginWatch();renderPage();toast('Materials folder set',folder);}return;}
      if(action==='scan-folder'){scanFolder();return;}
      if(action==='import-grades'){gradesModal();return;}
      if(action==='grades-read'){gradesPreview();return;}
      if(action==='grades-apply'){gradesApply();return;}
      if(action==='reindex-ignored'){state.ignoredSources=[];persist();scanFolder();return;}
      if(action==='delete-plan'){const id=actionEl.dataset.id;state.plans=state.plans.filter(p=>p.id!==id);persist();renderPage();return;}
    }
    const timer=event.target.closest('[data-timer]');if(timer){if(timer.dataset.timer==='toggle')toggleSession();else if(timer.dataset.timer==='finish')finishSession();else switchSession();return;}
    const fast=event.target.closest('[data-fast-start]');if(fast){startSessionModal(fast.dataset.fastStart);return;}
    const fastSub=event.target.closest('[data-fast-subject]');if(fastSub){startSessionModal('Study');setTimeout(()=>$('#activitySubject').value=fastSub.dataset.fastSubject,0);return;}
    const subject=event.target.closest('[data-subject]');if(subject){showSubject(subject.dataset.subject);return;}
    const complete=event.target.closest('[data-complete-task]');if(complete){completeTask(complete.dataset.completeTask);return;}
    const editGrade=event.target.closest('[data-edit-grade]');if(editGrade){subjectModal(subjectById(editGrade.dataset.editGrade));return;}
    const editAssessment=event.target.closest('[data-edit-assessment]');if(editAssessment){assessmentModal(state.assessments.find(a=>a.id===editAssessment.dataset.editAssessment));return;}
    const taskContext=event.target.closest('[data-task-context]');if(taskContext){const t=state.tasks.find(x=>x.id===taskContext.dataset.taskContext);if(t){state.contextOpen=true;$('#contextTitle').textContent=t.title;$('#contextBody').innerHTML=`<div class="context-section"><h4>Task</h4><p>${safe(t.notes||'No additional notes.')}</p></div><div class="context-section"><h4>Due</h4><p>${safe(t.due||'No date set')}</p></div><button class="text-button" data-complete-task="${t.id}">Mark complete</button>`;updateLayout();}return;}
    const goalProgress=event.target.closest('[data-goal-progress]');if(goalProgress){const g=state.goals.find(x=>x.id===goalProgress.dataset.goalProgress);if(!g)return;askText('Update progress',`Progress for "${g.title}" (0-100)`,g.progress||0,n=>{const was=g.progress||0;g.progress=Math.max(0,Math.min(100,Number(n)||0));if(g.progress===100){g.status='Done';if(was<100)catEvent('goal-done');}audit('Goal progress updated',`${g.title}: ${g.progress}%`,g.id);persist();renderPage();},{type:'number',min:0,max:100});return;}
    const delPlan=event.target.closest('[data-delete-plan]');if(delPlan){state.plans=state.plans.filter(p=>p.id!==delPlan.dataset.deletePlan);persist();renderPage();return;}
    const delDoc=event.target.closest('[data-delete-document]');if(delDoc){const doc=state.documents.find(d=>d.path===delDoc.dataset.deleteDocument);if(doc){removeIndexedSource(doc.path,doc.name);persist();renderPage();toast('Indexed data removed','The original file was not deleted.');}return;}
    const openDoc=event.target.closest('[data-open-doc]');if(openDoc){window.studyflow?.openFile(openDoc.dataset.openDoc);return;}
    const addUnit=event.target.closest('[data-add-unit]');if(addUnit){const s=subjectById(addUnit.dataset.addUnit);if(!s)return;askText('Add unit',`Unit name for ${s.name}`,'',name=>{if(!name.trim())return;s.units=(s.units||[]).map(u=>typeof u==='string'?{id:uid(),name:u,topics:[]}:u);s.units.push({id:uid(),name:name.trim(),topics:[]});audit('Unit added',`${s.name} \u00b7 ${name.trim()}`,s.id);persist();renderPage();if(state.contextOpen)renderSubjectContext(s.id);});return;}
    const addTopic=event.target.closest('[data-add-topic]');if(addTopic){topicModal(addTopic.dataset.addTopic);return;}
    const aiTask=event.target.closest('[data-ai-task]');if(aiTask){const item=state.aiQueue.find(q=>q.id===aiTask.dataset.aiTask);if(!item?.proposedTask)return;openModal(modalShell('Review AI task suggestion','This item will not be added to your priorities until you approve it.',`<div class="insight-box"><strong>${safe(item.proposedTask.title)}</strong><p>Subject: ${safe(nameForSubject(item.proposedTask.subjectId))}<br>Suggested from: ${safe(item.title)}</p></div>`,`<button class="secondary-button" data-action="reject-ai-task" data-id="${item.id}">Discard</button><button class="primary-button" data-action="accept-ai-task" data-id="${item.id}">Add to tasks</button>`));return;}
    const aiPlan=event.target.closest('[data-ai-plan]');if(aiPlan){const item=state.aiQueue.find(q=>q.id===aiPlan.dataset.aiPlan);if(!item?.proposedBlocks)return;const list=item.proposedBlocks.map(b=>`<div class="list-row"><div class="list-main"><strong>${safe(b.title||'Study block')}</strong><span>${safe(b.date)} \u00b7 ${safe(b.time||'Flexible')} \u00b7 ${Number(b.duration||1)}h \u00b7 ${safe(b.subjectName||'No subject')}</span><span>${safe(b.rationale||'')}</span></div></div>`).join('')||'<div class="empty-state">No blocks were returned.</div>';openModal(modalShell('Review AI plan suggestions','Only blocks you approve will be added. Suggestions that overlap existing scheduled commitments will be skipped.',`${item.result?.notes?`<div class="insight-box"><strong>Planner notes</strong><p>${safe(item.result.notes)}</p></div>`:''}<div class="panel-card">${list}</div>`,`<button class="secondary-button" data-action="close-modal">Review later</button><button class="primary-button" data-action="accept-ai-plan" data-id="${item.id}">Add non-conflicting blocks</button>`));return;}
    const aiPatterns=event.target.closest('[data-ai-patterns]');if(aiPatterns){const item=state.aiQueue.find(q=>q.id===aiPatterns.dataset.aiPatterns);if(!item?.proposedPatterns)return;const content=item.proposedPatterns.map(p=>`<div class="insight-box"><strong>Hypothesis \u00b7 ${safe(p.confidence||'uncertain')} confidence</strong><p>${safe(p.hypothesis)}<br><br><strong>Evidence</strong><br>${(p.evidence||[]).map(e=>`${safe(e.date||'')} \u00b7 ${safe(e.note||'')}`).join('<br>')}<br><br><strong>Possible next step</strong><br>${safe(p.nextStep||'Review this with your own course experience.')}</p></div>`).join('')||'<div class="empty-state">No repeated pattern was found in the records provided.</div>';openModal(modalShell('Learning pattern hypotheses','These are tentative signals from your notes, not definitive conclusions.',`${content}${item.result?.notes?`<p style="font-size:13px;color:#aaa">${safe(item.result.notes)}</p>`:''}`,`<button class="primary-button" data-action="close-modal">Done</button>`));return;}
    const reviewDoc=event.target.closest('[data-review-doc]');if(reviewDoc){reviewDocumentModal(reviewDoc.dataset.reviewDoc);return;}
    const undoAI=event.target.closest('[data-undo-ai]');if(undoAI){const item=state.aiQueue.find(q=>q.id===undoAI.dataset.undoAi);const s=state.sessions.find(x=>x.id===item?.entityId);if(item?.undo&&s){Object.assign(s,item.undo);item.undo=null;audit('AI change undone',item.title,s.id);persist();renderPage();toast('AI changes undone');}return;}
    const undoJ=event.target.closest('[data-journal-undo]');if(undoJ){confirmUndoJournal(undoJ.dataset.journalUndo);return;}
    const editSession=event.target.closest('[data-edit-session]');if(editSession){editSessionModal(editSession.dataset.editSession);return;}
    const meeting=event.target.closest('[data-meeting-context]');if(meeting){const m=state.meetings.find(x=>x.id===meeting.dataset.meetingContext);if(m){state.contextOpen=true;$('#contextTitle').textContent=m.type;$('#contextBody').innerHTML=`<div class="context-section"><h4>Purpose</h4><p>${safe(m.purpose)}</p></div><div class="context-section"><h4>People and roles</h4><p>${safe(m.people||'Not recorded')}</p></div><div class="context-section"><h4>Attendance</h4><p>${safe(m.attendance)}</p></div><div class="context-section"><h4>Responsibility</h4><p>${safe(m.responsibility||'No responsibility recorded')}</p></div><div class="context-section"><h4>Decisions and outcome</h4><p>${safe(m.outcome||'Not recorded')}</p></div><div class="context-section"><h4>Follow-up</h4><p>${safe(m.followup||'None recorded')}</p></div>`;updateLayout();}return;}
    const fastOpen=event.target.closest('#openSettings');if(fastOpen){setPage('Settings');return;}
  });

  // Settings > AI status: for the local AI it comes from a real check of Ollama (running? model installed?), never from the saved settings alone.
  let ollamaLive = null;
  function aiStatusInner() {
    if (!llmConfigured()) return `<strong>Not ready yet</strong><p>${safe(llmProblem())}</p>`;
    if (isCloud()) return `<strong>${safe(llmLabel())} is set up</strong><p>Day Journal and note analysis will use it.</p>`;
    const name = state.settings.ollamaModel;
    if (!ollamaLive) return `<strong>${safe(llmLabel())}</strong><p>Checking whether Ollama is running…</p>`;
    if (!ollamaLive.running) return `<strong>${safe(llmLabel())} is not available</strong><p>Ollama is not running, so AI actions will fail until it is started. Use "Check this computer" or "Open AI setup".</p>`;
    if (!ollamaLive.modelInstalled) return `<strong>${safe(llmLabel())} is not available</strong><p>Ollama is running, but the model "${safe(name)}" is not downloaded. Open AI setup to get it.</p>`;
    return `<strong>${safe(llmLabel())} is ready</strong><p>Ollama is running and the model is installed. Day Journal and note analysis will use it.</p>`;
  }
  async function refreshOllamaLive() {
    if (isCloud() || !state.settings.ollamaEnabled) { ollamaLive = null; return; }
    let r = null; try { r = await window.studyflow?.ollamaStatus?.(state.settings.ollamaUrl, state.settings.ollamaModel); } catch { r = null; }
    ollamaLive = r ? { running: !!r.running, modelInstalled: !!r.modelInstalled } : { running: false, modelInstalled: false };
    const card = $('#aiStatusCard'); if (card) card.innerHTML = aiStatusInner();
  }
  async function checkOllama() {
    const url=state.settings.ollamaUrl.replace(/\/$/,'');if(!isLoopbackEndpoint(url))return toast('Only local AI endpoints are allowed');try{const data=window.studyflow?.desktop?await window.studyflow.ollamaTags(url):await (await fetch(`${url}/api/tags`)).json();const found=(data.models||[]).some(m=>m.name===state.settings.ollamaModel||m.name?.startsWith(`${state.settings.ollamaModel}:`));toast(found?'Local model is available':'Ollama connected',found?state.settings.ollamaModel:'Model name was not found in local model list.');ollamaLive={running:true,modelInstalled:found};{const c=$('#aiStatusCard');if(c)c.innerHTML=aiStatusInner();}if(found)processAIQueue();}catch(error){ollamaLive={running:false,modelInstalled:false};const c=$('#aiStatusCard');if(c)c.innerHTML=aiStatusInner();aiErrorToast('Could not reach Ollama',error);}
  }

  function bindSettingsInputs() {
    $('#startupToggle')?.addEventListener('change',e=>setStartup(e.target.checked));
    $('#ollamaManageToggle')?.addEventListener('change',async e=>{ollamaManaged=await window.studyflow.setOllamaManaged(e.target.checked);toast(ollamaManaged?'Ollama will start and stop with the app':'Ollama is left to you',ollamaManaged?'Starting it now if it is not running.':'The app no longer starts or stops it.');});
    const flag=(id,key)=>$('#'+id)?.addEventListener('change',e=>{state.settings[key]=e.target.checked;persist();});
    window.SFModules?.KEYS.forEach((k)=>$('#mod_'+k)?.addEventListener('change',e=>{state.settings.modules={...window.SFModules.current(state.settings),[k]:e.target.checked};state.settings.modulesChosen=true;audit('Module '+(e.target.checked?'on':'off'),k);persist();renderPage();}));
    flag('briefsToggle','briefs');flag('weeklyAutoToggle','weeklyReviewAuto');flag('compactToggle','compactConfirm');flag('autoModelsToggle','autoModels');flag('spacedToggle','spacedReview');
    $('#briefTime')?.addEventListener('change',e=>{state.settings.briefTime=e.target.value||'08:00';persist();});
    $('#gpuUse')?.addEventListener('change',e=>{state.settings.gpuUse=e.target.value;persist();lastWarm=0;warmModel();toast('GPU use changed','The local AI reloads with the new setting (a few seconds).');});
    $('#voiceModel')?.addEventListener('change',async e=>{if(!window.studyflow?.voiceSetModel)return;await window.studyflow.voiceSetModel(e.target.value);await voiceRefresh();renderPage();if(voice.phase==='needs-setup')toast(e.target.value==='turbo'?'Set up the accurate model':'Set up voice typing',`Press "Set up voice typing" here: a one-time download of about ${voice.megabytes} MB${voice.info?.rebuild?' and a rebuild of the engine for your graphics card (a few minutes)':''}.`);else toast('Voice model changed',e.target.value==='turbo'?'Accurate model in use.':'Standard model in use.');});
    $('#sttProvider')?.addEventListener('change',e=>{state.settings.sttProvider=e.target.value;persist();renderPage();});
    $('#supportContact')?.addEventListener('change',e=>{state.settings.supportContact=e.target.value.trim().slice(0,120);persist();});
    $('#checkinTime')?.addEventListener('change',e=>{state.settings.checkinTime=e.target.value||'21:00';persist();});
    $('#encryptToggle')?.addEventListener('change',async e=>{if(e.target.checked&&!(await window.studyflow?.canEncrypt?.())){e.target.checked=false;return toast('No keyring available',`Encryption needs ${PT.keyStore} to keep the key.`);}state.settings.encryptAtRest=e.target.checked;const on=e.target.checked;persist();if(window.studyflow?.desktop){try{await window.studyflow.save(state);}catch(err){return toast('Could not save the data file',C.saveErrorText(err),{error:true});}}toast(on?'Your data file is now encrypted':'Your data file is now plain JSON',on?'It was just rewritten encrypted; the key stays in your system keyring. The calendar file and the status-bar file still show titles in plain text.':'It was just rewritten as plain JSON.');});
    $('#newCategory')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('[data-action="add-category"]')?.click();}});
    $('#llmProvider')?.addEventListener('change',e=>{state.settings.llmProvider=e.target.value;persist();renderPage();});
    $('#fallbackToggle')?.addEventListener('change',e=>{state.settings.geminiFallback=e.target.checked;persist();renderPage();});
    $('#fallbackSeconds')?.addEventListener('change',e=>{state.settings.fallbackSeconds=Math.min(300,Math.max(10,Number(e.target.value)||45));e.target.value=state.settings.fallbackSeconds;persist();});
    $('#geminiBackups')?.addEventListener('change',e=>{state.settings.geminiBackups=e.target.value.split(',').map(x=>x.trim()).filter(x=>/^[a-z0-9][a-z0-9.-]{1,60}$/i.test(x)).slice(0,6);e.target.value=state.settings.geminiBackups.join(', ');persist();});
    $('#cloudModel')?.addEventListener('change',e=>{if(state.settings.llmProvider==='gemini')state.settings.geminiModel=e.target.value.trim()||'gemini-3.8-flash';else state.settings.claudeModel=e.target.value.trim()||'claude-opus-5-5';persist();});
    $('#companionSelect')?.addEventListener('change',e=>{state.settings.companion=e.target.value;state.settings.cats=e.target.value!=='off';persist();applyAppearance();});
    $('#catReactionsSelect')?.addEventListener('change',e=>{state.settings.catReactions=e.target.value;persist();applyAppearance();});
    $('#heroAnimToggle')?.addEventListener('change',e=>{state.settings.heroAnimated=e.target.checked;persist();applyAppearance();});
    $('#watchToggle')?.addEventListener('change',e=>{state.settings.watch=e.target.checked;persist();if(e.target.checked)beginWatch();else window.studyflow?.watchFolder('');});
    $('#staleTimerHours')?.addEventListener('change',e=>{const v=Number(e.target.value);if(!(v>=1&&v<=72)){e.target.value=Number(state.settings.staleTimerHours)||8;return toast('Not changed','Use a number of hours between 1 and 72.');}state.settings.staleTimerHours=v;persist();});
    $('#weeklyTarget')?.addEventListener('change',e=>{const v=Number(e.target.value);if(!(e.target.value!==''&&v>=0&&v<=80)){e.target.value=state.settings.weeklyTarget;return toast('Weekly target not changed','Use a number of hours between 0 and 80.');}state.settings.weeklyTarget=v;persist();renderPage();});
    $('#sleepTarget')?.addEventListener('change',e=>{const v=Number(e.target.value);if(!(e.target.value!==''&&v>=4&&v<=12)){e.target.value=state.settings.sleepTarget;return toast('Sleep target not changed','Use a number of hours between 4 and 12.');}state.settings.sleepTarget=v;persist();renderPage();});
    $('#dailyMaxStudy')?.addEventListener('change',e=>{const v=Number(e.target.value);if(!(v>=0.5&&v<=16)){e.target.value=state.settings.dailyMaxStudyHours;return toast('Daily cap not changed','Use a number of hours between 0.5 and 16.');}state.settings.dailyMaxStudyHours=v;persist();renderPage();});
    $('#gradeScale')?.addEventListener('change',e=>{const g=C.GRADE_SCALES[e.target.value];state.settings.gradeScale={kind:g.kind,pass:g.pass};audit('Grade scale changed',g.label);persist();renderPage();toast('Grade scale changed',`${g.label}, pass mark ${g.pass}. Existing grades are not converted; edit them if they were on another scale.`);});
    $('#gradePass')?.addEventListener('change',e=>{const v=core.parseGrade(e.target.value);if(v==null||Number.isNaN(v)){e.target.value=core.gradeScale().pass;return toast('Check the pass mark',`Use ${core.gradeScale().label}.`);}state.settings.gradeScale={kind:core.gradeScale().kind,pass:v};persist();renderPage();});
    $('#quietStart')?.addEventListener('change',e=>{state.settings.quietStart=e.target.value;persist();});
    $('#quietEnd')?.addEventListener('change',e=>{state.settings.quietEnd=e.target.value;persist();});
    $('#folderPath')?.addEventListener('change',e=>{state.settings.folder=e.target.value.trim();persist();beginWatch();});
  }

  const toggleNav=()=>{state.settings.collapsedNav=!state.settings.collapsedNav;persist();updateLayout();};
  $('#collapseNav').addEventListener('click',toggleNav);
  $('.brand-mark').addEventListener('click',toggleNav);
  $('#closeContext').addEventListener('click',()=>{if(state.contextPinned){state.contextPinned=false;}state.contextOpen=false;persist();updateLayout();});
  $('#pinContext').addEventListener('click',()=>{state.contextPinned=!state.contextPinned;$('#pinContext span').textContent=state.contextPinned?'Unpin panel':'Pin panel open';});
  $('#backBtn').addEventListener('click',()=>movePageHistory(-1));$('#forwardBtn').addEventListener('click',()=>movePageHistory(1));
  let backdropDown=false;
  $('#modalBackdrop').addEventListener('mousedown',e=>{backdropDown=e.target.id==='modalBackdrop';});
  $('#modalBackdrop').addEventListener('click',e=>{if(e.target.id==='modalBackdrop'&&backdropDown)closeModal();backdropDown=false;});
  document.addEventListener('change',e=>{if(e.target.id==='voiceAuto'){state.settings.voiceAutoProcess=e.target.checked;persist();}if(e.target.id==='voiceLang'){state.settings.voiceLanguage=e.target.value;persist();}});
  document.addEventListener('input',e=>{if(e.target.id==='journalText'){state.journalDraft=e.target.value;persist();}const m=/^jrSchStart(\d+)$/.exec(e.target.id||'');if(m&&e.target.value){const box=$(`#jrSch${m[1]}`),end=$(`#jrSchEnd${m[1]}`);if(box)box.checked=true;if(end&&(!end.value||end.value<=e.target.value))end.value=addHours(e.target.value,1);}});
  document.addEventListener('change',e=>{if(e.target.id==='journalDate'&&e.target.value){rememberJournalDay(e.target.value);persist();if(state.currentPage==='Day Journal')renderPage();}});
  document.addEventListener('change',e=>{if(e.target.id==='planDate')$('#planAvailable').value=availableStudyHours(e.target.value).toFixed(1);});
  document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&!e.altKey&&window.studyflow?.setZoom&&['=','+','-','_','0'].includes(e.key)){e.preventDefault();window.studyflow.zoom().then(z=>window.studyflow.setZoom(e.key==='0'?z.default:z.zoom+(e.key==='-'||e.key==='_'?-z.step:z.step)));return;}if(e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='m'){e.preventDefault();voiceToggle();return;}if(e.key==='Enter'&&e.target.matches?.('#modal input:not([type=checkbox])')){e.preventDefault();$('#modal .modal-actions .primary-button')?.click();return;}if(e.key==='Escape')closeModal();if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();quickAddModal();}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='t'){e.preventDefault();startSessionModal();}});

  let lastClockDay='';
  let lastClockMinute=-1;
  function renderClock() {
    const now=new Date();
    const day=isoDay(now);
    const clock=$('#liveClock'), pill=$('#datePill');
    if(clock)clock.textContent=now.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',second:'2-digit'});
    if(pill)pill.textContent=`${dayName().toUpperCase()} \u00b7 ${new Intl.DateTimeFormat(undefined,{month:'short',day:'2-digit'}).format(now).toUpperCase()}`;
    const slot=Math.floor(now.getTime()/15000);if(slot!==lastClockMinute){lastClockMinute=slot;const hs=$('#homeSchedule');if(hs)hs.innerHTML=homeSchedulePanel();}
    if(lastClockDay&&lastClockDay!==day){lastClockDay=day;if($('#modalBackdrop').classList.contains('hidden'))renderPage();}
    lastClockDay=day;
  }
  let lastStatusAt = 0;
  // A gap between ticks (the laptop slept, or the clock jumped) with a timer running: ask when it really ended,
  // suggesting the moment the gap began.
  let lastTickAt = Date.now();
  function tick() {
    const nowMs = Date.now(), gap = nowMs - lastTickAt, gapStart = lastTickAt; lastTickAt = nowMs;
    const running = activeSession();
    if (gap > 5 * 60000 && running?.status === 'running' && $('#modalBackdrop').classList.contains('hidden')) {
      state.recoveryNotice = `"${running.activity}" kept counting while this computer was asleep or its clock changed (${formatDuration(Math.round(gap / 1000), false)}). Confirm when it actually ended.`;
      audit('Time gap detected', `${Math.round(gap / 60000)} min with a timer running`, running.id);
      recoveryModal(Math.max(gapStart, new Date(running.startedAt).getTime() + 60000));
    }
    renderClock();
    checkRhythm();
    // The bar status file shows minutes, so twice a minute is enough.
    if (Date.now() - lastStatusAt > 30000) { lastStatusAt = Date.now(); writeBarStatus(); }
    const act=activeSession();
    if(!act){checkStudyReminder();return;}
    $$('[data-clock]').forEach(node=>node.textContent=formatDuration(activeSeconds(act)));
    if(Date.now()-lastPersisted>45000)persist();
    checkIdle(act);checkStudyReminder();
  }


  function quietNow() {
    const now=new Date();const hm=`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;const a=state.settings.quietStart||'22:30',b=state.settings.quietEnd||'07:00';return a>b?(hm>=a||hm<b):(hm>=a&&hm<b);
  }
  function nonurgentSuppressed() {
    if(quietNow())return true;const active=activeSession();if(active&&['Study','Class','Meeting','Work','Sleep'].includes(active.category))return true;
    const now=new Date(),minute=now.getHours()*60+now.getMinutes();return plansOn(isoDay()).some(p=>['Class','Meeting','Work','Sleep'].includes(p.category)&&p.time&&(()=>{const start=Number(p.time.slice(0,2))*60+Number(p.time.slice(3,5));return minute>=start&&minute<start+Number(p.duration||1)*60;})());
  }
  async function checkIdle(session) {
    if(window.studyflow?.desktop&&session.status==='running'){try{const idle=await window.studyflow.idleSeconds();if(idle<idlePromptThresholdSeconds)idlePromptFor='';if(idle>=idlePromptThresholdSeconds&&idlePromptFor!==session.id&&$('#modalBackdrop').classList.contains('hidden')){idlePromptFor=session.id;window.studyflow.notify('Still tracking?',`Your PC has been inactive. Confirm the ${session.activity} timer when you return.`);idleCheckModal(session);}}catch{}}
  }
  function checkStudyReminder() {
    const now=Date.now(),today=isoDay();for(const p of plansOn(today)){if(p.category!=='Study'||!p.time||p.remindedAt===today)continue;const [h,m]=p.time.split(':').map(Number);const start=new Date();start.setHours(h,m,0,0);if(start.getTime()<=now&&start.getTime()>now-60000){p.remindedAt=today;persist();if(!nonurgentSuppressed()){if(window.studyflow?.desktop)window.studyflow.notify('Study block','Your planned block is ready if it still fits your day.');else toast('Study block',p.title);}}}
  }
  async function sendDeadlineAlerts() {
    if(!window.studyflow?.desktop)return;const now=Date.now(),nowDate=new Date();
    // Tasks and deadlines: staged reminders (see core.reminderStage).
    const due=state.tasks.map(t=>({t,stage:C.reminderStage(t,nowDate)})).filter(x=>x.stage).slice(0,3);
    for(const {t,stage} of due){t.alerts={...(t.alerts||{}),d3:true,...(stage!=='d3'?{d1:true}:{}),...(stage==='d0'?{d0:true}:{})};t.alertedAt=new Date().toISOString();persist();const urgent=stage==='d0'||(stage==='d1'&&t.priority==='high');const m=C.reminderText(t,stage,t.subjectId?nameForSubject(t.subjectId):'');if(urgent||!nonurgentSuppressed())await window.studyflow.notify(m.title,m.body);}
    // Goals: one reminder within a day of the date.
    const goals=state.goals.filter(g=>g.status!=='Done'&&g.due).filter(x=>{const d=new Date(`${x.due}T23:59:00`).getTime();return d>=now-86400000&&d<=now+86400000&&!x.alertedAt;}).slice(0,2);
    for(const item of goals){item.alertedAt=new Date().toISOString();persist();const urgent=item.due===isoDay()||new Date(`${item.due}T12:00:00`).getTime()-now<4*3600000;if(urgent||!nonurgentSuppressed())await window.studyflow.notify('Deadline coming up',item.title);}
  }


  // If the page is still here a moment later, the unload did not happen (a blocked navigation): not a clean exit.
  window.addEventListener('beforeunload',()=>{if(blocked)return;setTimeout(()=>{state.cleanExit=false;persist();},0);state.updatedAt=new Date().toISOString();state.cleanExit=true;window.studyflow?.clearStatus?.();try{if(window.studyflow?.saveSync)window.studyflow.saveSync(state);else localStorage.setItem('studyflow-data',JSON.stringify(state));}catch{}});
  // ===== English subject names, the term timetable, the LLM bridge and the Day Journal =====
  const pad2 = (n) => String(n).padStart(2, '0');
  const hhmm = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const addHours = (time, hours) => { const [h, m] = time.split(':').map(Number); const t = h * 60 + m + Math.round(hours * 60); return `${pad2(Math.floor(t / 60) % 24)}:${pad2(t % 60)}`; };


  function daySchedule(date) {
    const plans = plansOn(date);
    const dueToday = state.tasks.filter((x) => !x.done && x.due === date), byClass = new Map();
    for (const t of dueToday) { const c = classFor(t, date); if (c) byClass.set(c.id, [...(byClass.get(c.id) || []), t]); }
    const attachedFor = (id) => (byClass.get(id) || []).map((t) => ({ label: C.KIND_LABEL[t.kind] || 'Due', title: t.title, time: timeRange(t), high: t.priority === 'high' }));
    const timed = plans.filter((p) => /^\d{1,2}:\d{2}$/.test(p.time || '')).map((p) => ({ id: p.id, time: p.time.padStart(5, '0'), end: addHours(p.time, Number(p.duration) || 1), title: p.title, sub: p.sub || p.category, color: p.color || '#83a7d6', kind: 'plan', deadlines: (attachedFor(p.id)) }));
    const flexible = plans.filter((p) => !/^\d{1,2}:\d{2}$/.test(p.time || '')).map((p) => ({ id: p.id, time: p.allDay ? 'All day' : 'Flexible', end: '', title: p.title, sub: p.sub || p.category, color: p.color || '#83a7d6', kind: 'flex' }));
    const planIdsToday = new Set(plans.map((p) => p.id));
    // A finished objective session is the plan itself ticked off: it is not listed a second time as a logged entry.
    const logged = state.sessions.filter((s) => s.startedAt && isoDay(new Date(s.startedAt)) === date && !(s.source === 'objective' && s.planId && planIdsToday.has(s.planId))).map((s) => ({ id: s.id, time: hhmm(new Date(s.startedAt)), end: s.endedAt ? hhmm(new Date(s.endedAt)) : '', title: s.activity, sub: `${s.category}${s.subjectId ? ` · ${nameForSubject(s.subjectId)}` : ''}${s.source === 'day-journal' ? ' · from your journal' : ''}`, color: subjectById(s.subjectId)?.color || '#a72d4c', kind: 'logged' }));
    const holiday = holidayOn(date), cancelIds = new Map(cancelledOn(date).map((c) => [c.planId, c]));
    const struck = plansOn(date, true).filter((p) => /^\d{1,2}:\d{2}$/.test(p.time || '') && ((cancelIds.has(p.id) && !['moved', 'removed'].includes(cancelIds.get(p.id)?.reason)) || (holiday && p.category === 'Class'))).map((p) => ({ id: p.id, time: p.time.padStart(5, '0'), end: addHours(p.time, Number(p.duration) || 1), title: p.title, sub: `Cancelled${cancelIds.get(p.id)?.reason ? ` · ${cancelIds.get(p.id).reason}` : holiday ? ` · ${holiday.name || 'holiday'}` : ''}`, color: p.color || '#83a7d6', kind: 'cancelled' }));
    // Deadlines that day: an exam at 10:00 sits in the timeline; the rest are listed as due that day.
    const isAttached = new Set([...byClass.values()].flat().map((t) => t.id));
    const due = state.tasks.filter((t) => !t.done && t.due === date && !isAttached.has(t.id)).map((t) => ({ id: t.id, time: t.time && /^\d\d:\d\d$/.test(t.time) ? t.time : 'All day', end: t.time && t.endTime ? t.endTime : '', title: `${C.KIND_LABEL[t.kind] || 'Due'}: ${t.title}`, sub: `${t.subjectId ? nameForSubject(t.subjectId) : 'Task'}${t.priority === 'high' ? ' · important' : ''}${t.details ? ` · ${t.details}` : ''}`, color: subjectById(t.subjectId)?.color || '#d2a16e', kind: 'deadline' }));
    const banner = holiday ? [{ id: holiday.id, time: 'All day', end: '', title: holiday.name ? `Holiday: ${holiday.name}` : 'Holiday', sub: 'No classes today', color: '#d2a16e', kind: 'holiday' }] : [];
    return [...banner, ...due, ...timed, ...struck, ...logged, ...flexible].sort((a, b) => (a.time === 'Flexible' ? '99' : a.time === 'All day' ? '' : a.time).localeCompare(b.time === 'Flexible' ? '99' : b.time === 'All day' ? '' : b.time));
  }
  function scheduleRows(rows, nowTime = '', nowLine = false) {
    // A "now" marker between the last item that started and the next one, so the day reads as a live timeline.
    const marker = nowLine && nowTime ? rows.findIndex((e) => /^\d\d:\d\d$/.test(e.time) && e.time > nowTime) : -1;
    const line = `<div class="now-line" aria-label="Now ${nowTime}"><span>${nowTime}</span></div>`;
    const html = rows.map((e) => `<div class="schedule-row${e.kind === 'cancelled' ? ' is-cancelled' : ''}${e.kind === 'holiday' ? ' is-holiday' : ''}${nowTime && e.kind === 'plan' && e.end <= nowTime ? ' is-past' : ''}${nowTime && e.kind === 'plan' && e.time <= nowTime && nowTime < e.end ? ' is-now' : ''}"><div class="schedule-time">${safe(e.time)}${e.end ? `<br><span style="opacity:.6">${safe(e.end)}</span>` : ''}</div><div class="schedule-line"></div><div class="schedule-content" style="--item-color:${e.color || '#a72d4c'}"><strong>${safe(e.title)}</strong><span>${safe(e.sub || '')}</span>${(e.deadlines || []).map((d) => `<em class="class-due${d.high ? ' is-high' : ''}"><b>${safe(d.label)}</b> ${safe(d.title)}${d.time ? ` · ${safe(d.time)}` : ''}</em>`).join('')}</div></div>`);
    if (nowLine && nowTime) html.splice(marker === -1 ? html.length : marker, 0, line);
    return html.join('');
  }
  // "in 1 h 05 min" / "in 12 min" / "in 40 s"
  function untilText(seconds) {
    seconds = Math.max(0, Math.round(seconds));
    if (seconds < 60) return `${seconds} s`;
    const m = Math.round(seconds / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad2(m % 60)} min`;
  }
  function homeSchedulePanel() {
    const now = new Date(), today = isoDay(now), t = hhmm(now), rows = daySchedule(today);
    const at = (date, time) => new Date(`${date}T${time}:00`).getTime();
    let next = rows.find((r) => r.kind === 'plan' && r.end > t), label = 'Next up', nextDay = today;
    if (!next) { const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1); nextDay = isoDay(tomorrow); next = daySchedule(nextDay).find((r) => r.kind === 'plan'); label = next ? 'Tomorrow' : ''; }
    const live = next && label === 'Next up' && next.time <= t;
    let timing = '', progress = '';
    if (next && live) {
      const start = at(today, next.time), end = at(today, next.end), pct = Math.min(100, Math.max(0, (now - start) / (end - start) * 100));
      timing = `Ends in ${untilText((end - now) / 1000)}`;
      progress = `<div class="next-up-progress"><span style="width:${pct.toFixed(1)}%"></span></div>`;
    } else if (next) timing = `Starts in ${untilText((at(nextDay, next.time) - now) / 1000)}`;
    if (!rows.length && !state.subjects.length && !state.plans.length) return `<div class="empty-state"><strong>Nothing here yet.</strong>Add your subjects and weekly timetable to see your day here.<br><button class="primary-button small-button" style="margin-top:13px" data-action="open-onboarding">Set up my subjects and timetable</button></div>`;
    const hero = next ? `<div class="next-up${live ? ' is-live' : ''}" style="--item-color:${next.color}"><span>${live ? 'Happening now' : label}${timing ? ` \u00b7 ${timing}` : ''}</span><strong>${safe(next.title)}</strong><small>${safe(next.time)}\u2013${safe(next.end)} \u00b7 ${safe(next.sub || '')}</small>${progress}</div>` : '<div class="empty-state" style="padding:13px 5px">No more classes scheduled.</div>';
    return `${hero}<div class="schedule-list" style="margin-top:13px">${rows.length ? scheduleRows(rows, t, true) : '<div class="empty-state">Nothing scheduled or logged today.</div>'}</div>`;
  }
  function renderClassSchedule() {
    const names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const classes = state.plans.filter((p) => p.category === 'Class' && p.recurrence === 'weekly' && p.time && p.weekday != null);
    if (!classes.length) return '<div class="empty-state">No recurring classes yet. Add them as commitments or import a calendar.</div>';
    return names.map((name, wd) => {
      const items = classes.filter((p) => Number(p.weekday) === wd).sort((a, b) => a.time.localeCompare(b.time));
      if (!items.length) return '';
      return `<div class="list-row" style="align-items:flex-start"><div class="date-box"><b>${name.slice(0, 3)}</b></div><div class="list-main">${items.map((p) => `<div class="class-line"><div><strong>${safe(p.time)} – ${safe(addHours(p.time, Number(p.duration) || 1))} · ${safe(p.title)}</strong><span>${safe(p.location || p.sub || '')}</span></div><button class="text-button" data-edit-plan="${p.id}" aria-label="Edit ${safe(p.title)} on ${name}">Edit</button></div>`).join('')}</div></div>`;
    }).join('');
  }

  // ---- LLM bridge: Claude (cloud, key held by the main process) or Ollama (local) ----
  let keys = { claude: false, gemini: false, openai: false };
  let pendingKey = '', pendingKeyProvider = '';
  const isCloud = (provider = state.settings.llmProvider) => provider === 'claude' || provider === 'gemini';
  const providerName = (provider = state.settings.llmProvider) => ({ claude: 'Claude', gemini: 'Gemini', ollama: 'Ollama' }[provider] || provider);
  let keyStatus = null; // the full answer of llmKeyStatus: where each key comes from and whether a saved one decrypts here
  async function refreshKeyStatus() { try { const s = await window.studyflow?.llmKeyStatus?.(); keyStatus = s || null; keys = { claude: !!s?.claude, gemini: !!s?.gemini, openai: !!s?.openai }; } catch { keyStatus = null; keys = { claude: false, gemini: false, openai: false }; } }
  // Settings > AI provider: every saved key with its state and a Remove button, whatever provider is selected.
  function savedKeysHtml() {
    const rows = C.savedKeyRows(keyStatus);
    if (!rows.length) return '';
    return `<div class="field full" style="margin-top:13px"><label>Saved API keys</label>${rows.map((r) => `<div class="settings-row"><div><strong>${safe(r.name)}</strong><span>${safe(r.text)}</span></div>${r.removable ? `<button class="secondary-button small-button" data-action="clear-key" data-provider="${r.provider}" aria-label="Remove the ${safe(r.name)} key">Remove key</button>` : ''}</div>`).join('')}</div>`;
  }
  const cleanError = C.cleanError;
  function llmConfigured() {
    const s = state.settings;
    return isCloud() ? !!(window.studyflow?.claudeChat && window.studyflow?.geminiChat && s.remoteEnabled && keys[s.llmProvider]) : !!(s.ollamaEnabled && s.ollamaModel);
  }
  // Settings > GPU use: how much of the local model sits on the graphics card (the rest runs from RAM).
  const gpuUse = () => (['high', 'balanced', 'low', 'off'].includes(state.settings.gpuUse) ? state.settings.gpuUse : 'high');
  function llmLabel() { const s = state.settings; const dot = String.fromCharCode(183); return s.llmProvider === 'claude' ? `Claude ${dot} ${s.claudeModel || 'claude-opus-5-5'}` : s.llmProvider === 'gemini' ? `Gemini ${dot} ${s.geminiModel || 'gemini-3.8-flash'}` : `Ollama ${dot} ${s.ollamaModel || 'not set'}${fallbackReady() ? ` (Gemini backup)` : ''}`; }
  function llmProblem() {
    const s = state.settings;
    if (isCloud()) {
      if (!window.studyflow?.claudeChat) return `${providerName()} needs the desktop app.`;
      if (!s.remoteEnabled) return `Allow remote processing in Settings so ${providerName()} can receive the text you submit.`;
      if (!keys[s.llmProvider]) return `Add your ${providerName()} API key in Settings.`;
      return '';
    }
    return s.ollamaEnabled && s.ollamaModel ? '' : 'No AI model is chosen yet.';
  }
  // Gemini backup: only when Ollama is the chosen provider, the user switched it on, saved a Gemini key and consented to remote processing.
  function fallbackReady() { const s = state.settings; return s.llmProvider === 'ollama' && !!s.geminiFallback && !!s.remoteEnabled && !!keys.gemini && !!window.studyflow?.desktop && !!window.studyflow?.geminiChat; }
  // Ollama goes first. If it is still working after the wait, or it fails, the same request also goes to Gemini and the first good answer wins.
  async function askWithGeminiBackup(runLocal, requestId, { system, prompt, schema }) {
    const s = state.settings, wait = Math.min(300, Math.max(10, Number(s.fallbackSeconds) || 45)) * 1000;
    const local = runLocal().then((value) => ({ ok: true, value, by: 'Ollama' }), (error) => ({ ok: false, error }));
    const first = await Promise.race([local, new Promise((resolve) => setTimeout(() => resolve(null), wait))]);
    if (first?.ok) return first.value;
    toast(first ? 'Ollama failed' : 'Ollama is taking a while', 'Asking Gemini as well; the first answer is used.');
    const cloud = window.studyflow.geminiChat({ model: s.geminiModel || 'gemini-3.8-flash', system, prompt, schema, ...(Array.isArray(s.geminiBackups) ? { backups: s.geminiBackups } : {}) }).then((value) => ({ ok: true, value, by: 'Gemini' }), (error) => ({ ok: false, error }));
    const racers = first ? [cloud] : [local, cloud];
    const winner = await new Promise((resolve) => {
      let left = racers.length, lastError = first?.error;
      for (const racer of racers) racer.then((r) => { if (r.ok) resolve(r); else { lastError = r.error; if (--left === 0) resolve({ ok: false, error: lastError }); } });
    });
    if (!winner.ok) throw winner.error;
    if (winner.by === 'Gemini') { window.studyflow.cancelLocalAI?.(requestId); toast('Gemini answered', first ? 'Ollama failed, so the cloud answer was used.' : 'Ollama was too slow, so the cloud answer was used.'); }
    return winner.value;
  }
  async function callLLM({ system = '', prompt, schema = null, noFallback = false, requestId: givenId = '', task = '' }) {
    const s = state.settings;
    if (!llmConfigured()) throw new Error(llmProblem());
    if (s.llmProvider === 'claude') return window.studyflow.claudeChat({ model: s.claudeModel || 'claude-opus-5-5', system, prompt, schema });
    if (s.llmProvider === 'gemini') return window.studyflow.geminiChat({ model: s.geminiModel || 'gemini-3.8-flash', system, prompt, schema, ...(Array.isArray(s.geminiBackups) ? { backups: s.geminiBackups } : {}) });
    const url = s.ollamaUrl.trim(), model = s.ollamaModel.trim(), full = (system ? `${system}\n\n` : '') + prompt;
    if (!isLoopbackEndpoint(url)) throw new Error('Only a local Ollama endpoint is allowed.');
    if (window.studyflow?.desktop) {
      const requestId = givenId || uid();
      // Light flow: a task the router knows (summary, classify, extract-tasks…) goes to the model that fits it best
      // among the installed ones. The Day Journal passes no task and stays on your chosen, accuracy-tested model.
      const routed = task && s.autoModels !== false && window.studyflow.routedChat ? async () => {
        const t0 = Date.now(), r = await window.studyflow.routedChat({ endpoint: url, task, needsJson: !!schema, prompt, system, schema: schema || undefined, userOverrides: s.modelOverrides || undefined, requestId });
        (state.modelLog = state.modelLog || []).unshift({ at: new Date().toISOString(), task, model: r.model, why: String(r.rationale || '').slice(0, 300), ms: Date.now() - t0 }); state.modelLog = state.modelLog.slice(0, 100);
        return r.text;
      } : null;
      const runLocal = routed ? () => routed().catch((e) => { if (/cancel/i.test(e?.message || '')) throw e; return window.studyflow.askLocalAI(url, model, prompt, schema, system, requestId, gpuUse()); }) : () => window.studyflow.askLocalAI(url, model, prompt, schema, system, requestId, gpuUse());
      return noFallback || !fallbackReady() ? runLocal() : askWithGeminiBackup(runLocal, requestId, { system, prompt, schema });
    }
    const res = await fetch(`${url.replace(/\/$/, '')}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: [{ role: 'user', content: full }], stream: false }) });
    if (!res.ok) throw new Error(`Ollama returned ${res.status}`);
    return (await res.json()).message?.content || '';
  }

  // ---- Quick test: three made-up days scored against known answers, so AI providers can be compared fairly ----
  const nearTime = (a, b, minutes) => !!a && Math.abs(toMin(a) - toMin(b)) <= minutes;
  const BENCH = [
    { name: 'English day (classes, study, gym, task)', date: '2026-10-27', text: 'Woke up around 8. Went to physics at nine but skipped the lab because I was exhausted. Studied operating systems from 2 to 4 pm with the scheduling slides: I understood round robin but not MLFQ. Gym at 6. I have to finish the networks lab report by Thursday.', checks: [
      ['Study block: Operating Systems 14:00-16:00', (p) => p.activities.some((a) => a.category === 'Study' && a.subjectId === 'os' && nearTime(a.start, '14:00', 45) && nearTime(a.end, '16:00', 45))],
      ['Gym around 18:00', (p) => p.activities.some((a) => a.category === 'Gym' && nearTime(a.start, '18:00', 45))],
      ['Physics lecture marked attended', (p) => p.classes.some((c) => c.subjectId === 'physics' && c.attended && nearTime(c.start, '09:00', 30))],
      ['Physics lab marked skipped', (p) => p.classes.some((c) => c.subjectId === 'physics' && !c.attended && nearTime(c.start, '11:00', 30))],
      ['Networks task due Thursday 2026-10-29', (p) => p.tasks.some((t) => /network|redes|lab report/i.test(t.title) && t.due === '2026-10-29')],
      ['Learning note: MLFQ struggle in Operating Systems', (p) => p.learning.some((l) => l.subjectId === 'os' && /mlfq/i.test(l.struggled + l.review))],
      ['Nothing invented (4 activities or fewer)', (p) => p.activities.length <= 4]
    ] },
    { name: 'Spanish day (skipped class, study, social)', date: '2026-10-26', text: 'Hoy me desperté a las 10. No fui a redes. Estudié bases de datos de 3 a 5 de la tarde y luego salí con amigos de 8 a 11 de la noche, tomamos unas cervezas.', checks: [
      ['Networks class marked skipped', (p) => p.classes.some((c) => c.subjectId === 'networks' && !c.attended)],
      ['Study block: Databases 15:00-17:00', (p) => p.activities.some((a) => a.category === 'Study' && a.subjectId === 'database' && nearTime(a.start, '15:00', 45) && nearTime(a.end, '17:00', 45))],
      ['Evening social time about 20:00-23:00', (p) => p.activities.some((a) => ['Social', 'Alcohol'].includes(a.category) && nearTime(a.start, '20:00', 60) && nearTime(a.end, '23:00', 60))],
      ['Alcohol recorded factually (category or note)', (p) => p.activities.some((a) => a.category === 'Alcohol' || /cerveza|beer|alcohol/i.test(a.notes + a.activity)) || /beer|alcohol/i.test(p.summary)]
    ] },
    { name: 'Vague day (estimates, nothing invented)', date: '2026-10-21', text: 'Pretty lazy day. Mostly watched videos, did a little web apps homework in the evening, maybe an hour.', checks: [
      ['Web Applications homework in the evening', (p) => p.activities.some((a) => a.subjectId === 'web' && toMin(a.start) >= 17 * 60)],
      ['About one hour long', (p) => p.activities.some((a) => a.subjectId === 'web' && toMin(a.end) - toMin(a.start) >= 30 && toMin(a.end) - toMin(a.start) <= 90)],
      ['Time flagged as estimated', (p) => p.activities.some((a) => a.subjectId === 'web' && a.estimated)],
      ['No invented gym, sleep, class or alcohol', (p) => !p.activities.some((a) => ['Gym', 'Sleep', 'Class', 'Alcohol'].includes(a.category))],
      ['No class claimed as attended', (p) => p.classes.every((c) => !c.attended)]
    ] }
    ,
    { name: 'Mixed day (missed, attended, meal, deadline)', date: '2026-10-22', text: 'Overslept and missed my 7 am physics class. Made it to networks at eleven, then had lunch around 1:30 for about half an hour. I skipped agents. Spent two hours in the library from 5 working on the databases project. Homework: the operating systems problem set is due next Monday.', checks: [
      ['Physics 7 am class marked skipped', (p) => p.classes.some((c) => c.subjectId === 'physics' && !c.attended)],
      ['Networks class marked attended', (p) => p.classes.some((c) => c.subjectId === 'networks' && c.attended)],
      ['Agents class marked skipped', (p) => p.classes.some((c) => c.subjectId === 'agents' && !c.attended)],
      ['Databases project block about 17:00-19:00', (p) => p.activities.some((a) => a.subjectId === 'database' && nearTime(a.start, '17:00', 45) && nearTime(a.end, '19:00', 45))],
      ['Lunch recorded as a meal around 13:30', (p) => p.activities.some((a) => a.category === 'Meal' && nearTime(a.start, '13:30', 45))],
      ['Operating systems task due Monday 2026-10-26', (p) => p.tasks.some((t) => /operating|sistemas|problem set/i.test(t.title) && t.due === '2026-10-26')]
    ] },
    { name: 'Spanish wellness day (sleep, gym, classes)', date: '2026-10-23', text: 'Dormí hasta tarde y no fui a aplicaciones web. Fui a sistemas operativos a la 1 de la tarde y salí a las 4. Después fui al gimnasio de 5 a 6. Dormí poco anoche, como 5 horas.', checks: [
      ['Web Applications class marked skipped', (p) => p.classes.some((c) => c.subjectId === 'web' && !c.attended)],
      ['Operating Systems class marked attended', (p) => p.classes.some((c) => c.subjectId === 'os' && c.attended)],
      ['Gym 17:00-18:00', (p) => p.activities.some((a) => a.category === 'Gym' && nearTime(a.start, '17:00', 45) && nearTime(a.end, '18:00', 45))],
      ['Sleep recorded as about 5 hours', (p) => p.sleepHours !== null && p.sleepHours >= 4.5 && p.sleepHours <= 5.5]
    ] },
    { name: 'Rest day (nothing to record)', date: '2026-10-20', text: 'Nothing special today. Mostly rested and felt a bit down. I did not study at all.', checks: [
      ['No study activity invented', (p) => !p.activities.some((a) => a.category === 'Study')],
      ['No class claimed as attended', (p) => p.classes.every((c) => !c.attended)],
      ['No tasks invented', (p) => p.tasks.length === 0]
    ] }
  ];
  // The Quick test reads made-up days for a made-up student, so it never depends on (or sends) the person's own data.
  const BENCH_STATE = (() => {
    const sub = (id, name, aliases) => ({ id, name, short: name, aliases, target: 2 });
    const klass = (subjectId, wd, time, hours, title) => ({ id: `bench-${subjectId}-${wd}-${time}`, title, date: '2026-08-17', time, duration: hours, category: 'Class', subjectId, recurrence: 'weekly', weekday: wd, repeatUntil: '2026-12-18' });
    return {
      settings: { categories: ['Study', 'Class', 'Meeting', 'Gym', 'Sleep', 'Meal', 'Break', 'Rest', 'Personal', 'Social', 'Alcohol', 'Other'], weeklyTarget: 12, dailyMaxStudyHours: 4 },
      subjects: [sub('physics', 'Physics II', ['fisica', 'fisica ii', 'physics']), sub('os', 'Operating Systems', ['sistemas operativos', 'os']), sub('networks', 'Networks', ['redes', 'networking']), sub('agents', 'Intelligent Agents', ['agentes', 'agentes inteligentes', 'agents']), sub('web', 'Web Applications', ['aplicaciones web', 'web apps', 'web']), sub('database', 'Databases', ['bases de datos', 'database'])],
      plans: [klass('physics', 3, '07:00', 2, 'Physics II'), klass('physics', 1, '09:00', 2, 'Physics II'), klass('physics', 1, '11:00', 2, 'Physics II · Lab'), klass('database', 3, '17:00', 2, 'Databases'), klass('database', 0, '15:00', 3, 'Databases'), klass('os', 2, '07:00', 2, 'Operating Systems'), klass('os', 4, '13:00', 3, 'Operating Systems'), klass('networks', 3, '11:00', 2, 'Networks'), klass('networks', 0, '12:00', 3, 'Networks'), klass('agents', 3, '14:00', 3, 'Intelligent Agents'), klass('agents', 1, '17:00', 2, 'Intelligent Agents'), klass('web', 1, '15:00', 2, 'Web Applications'), klass('web', 4, '07:00', 3, 'Web Applications')],
      sessions: [], tasks: [], assessments: [], journals: [], scheduleChanges: [], goals: []
    };
  })();
  const benchCore = C.createCore({ getState: () => BENCH_STATE });
  async function runBenchmark() {
    if (!llmConfigured()) return toast('Connect an AI first', llmProblem());
    const button = $('[data-action="bench-run"]'), label = llmLabel(), provider = state.settings.llmProvider, samples = [];
    if (button) button.disabled = true;
    for (let i = 0; i < BENCH.length; i++) {
      const sample = BENCH[i], t0 = performance.now();
      if (button) button.textContent = `Testing ${i + 1} of ${BENCH.length}...`;
      try {
        const raw = await callLLM({ system: benchCore.journalSystem(), prompt: benchCore.journalPrompt(sample.text, sample.date), schema: benchCore.journalSchema(), noFallback: true });
        const seconds = (performance.now() - t0) / 1000, parsed = benchCore.parseJournal(raw, sample.text, sample.date);
        const results = sample.checks.map(([name, test]) => { let ok = false; try { ok = !!test(parsed); } catch {} return [name, ok]; });
        samples.push({ name: sample.name, seconds, passed: results.filter((r) => r[1]).map((r) => r[0]), failed: results.filter((r) => !r[1]).map((r) => r[0]), answer: String(raw).slice(0, 2500) });
      } catch (error) { samples.push({ name: sample.name, seconds: (performance.now() - t0) / 1000, passed: [], failed: sample.checks.map((c) => c[0]), error: cleanError(error) }); }
    }
    const total = BENCH.reduce((n, s) => n + s.checks.length, 0), score = samples.reduce((n, s) => n + s.passed.length, 0);
    state.benchmarks = state.benchmarks || {};
    state.benchmarks[provider] = { label, at: new Date().toISOString(), score, total, readable: samples.filter((s) => !s.error).length, of: samples.length, seconds: samples.reduce((n, s) => n + s.seconds, 0) / samples.length, samples };
    persist(); renderPage();
    openModal(modalShell(`Test results · ${safe(label)}`, `${score} of ${total} checks passed. Made-up sample days only; nothing of yours was sent.`,
      samples.map((s) => `<div class="insight-box"><strong>${safe(s.name)} · ${s.seconds.toFixed(1)} s${s.error ? ' · failed' : ''}</strong><p>${s.error ? safe(s.error) : `${s.passed.length} of ${s.passed.length + s.failed.length} correct${s.failed.length ? `<br><span style="opacity:.75">Missed: ${s.failed.map(safe).join('; ')}</span>` : ''}`}</p></div>`).join(''),
      '<button class="primary-button" data-action="close-modal">Done</button>'));
  }
  function benchTable() {
    const rows = Object.entries(state.benchmarks || {}).sort((a, b) => b[1].score - a[1].score);
    if (!rows.length) return '';
    return `<div class="table-wrap" style="margin-top:15.5px"><table class="data-table"><thead><tr><th>AI</th><th>Correct</th><th>Readable answers</th><th>Avg time per day</th><th>Tested</th></tr></thead><tbody>${rows.map(([, r]) => `<tr><td>${safe(r.label)}</td><td><strong>${r.score} / ${r.total}</strong> (${Math.round(r.score / r.total * 100)}%)</td><td>${r.readable} / ${r.of}</td><td>${r.seconds.toFixed(1)} s</td><td>${fmtDate(r.at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td></tr>`).join('')}</tbody></table></div>`;
  }


  // ---- Voice typing: offline Whisper. Audio is recorded here, turned into text on this PC and never uploaded. ----
  const voice = { phase: 'checking', megabytes: null, progress: 0, startedAt: 0 };
  let rec = null;
  const MIC_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z"/></svg>';
  const STOP_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
  function voiceBarHtml() {
    switch (voice.phase) {
      case 'unsupported': return '<span class="voice-hint">Voice typing needs the desktop app.</span>';
      case 'checking': return '<span class="voice-hint">Checking voice typing...</span>';
      case 'skipped': return '<span class="voice-hint">Voice typing is off.</span><button class="text-button" data-action="voice-unskip">Set it up</button>';
      case 'no-tools': return `<span class="voice-hint">${PT.voiceNoTools}</span><button class="secondary-button small-button" data-action="voice-choose">Choose whisper-cli…</button><button class="text-button" data-action="voice-skip">Skip voice typing</button>`;
      case 'needs-setup': return `<button class="secondary-button small-button" data-action="voice-setup" aria-describedby="voiceHint">${MIC_SVG} Set up voice typing</button><span class="voice-hint" id="voiceHint">One-time download${voice.megabytes ? ` of about ${voice.megabytes} MB` : ''}. Works offline afterwards; your audio never leaves this PC.</span>`;
      case 'downloading': return `<div class="voice-progress"><div><span style="width:${Math.round(voice.progress * 100)}%"></span></div><small>Downloading the speech engine and model... ${Math.round(voice.progress * 100)}%</small></div>`;
      case 'ready': return `<button class="mic-button" data-action="voice-toggle" title="Speak (Ctrl+Shift+M)">${MIC_SVG}<span>Speak</span></button><span class="voice-hint">Click, talk, click again. Your words are added to the box.</span><label class="voice-auto"><input type="checkbox" id="voiceAuto" ${state.settings.voiceAutoProcess ? 'checked' : ''}> Process when I stop</label><label class="voice-auto">Language <select id="voiceLang">${[['auto', 'Auto'], ['en', 'English'], ['es', 'Español']].map(([v, n]) => `<option value="${v}" ${(state.settings.voiceLanguage || 'auto') === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
      case 'recording': return `<button class="mic-button recording" data-action="voice-toggle" title="Stop (Ctrl+Shift+M)">${STOP_SVG}<span>Stop</span><b id="voiceTimer">0:00</b></button><div class="voice-level"><span id="voiceLevel"></span></div><span class="voice-hint">Listening...</span>`;
      case 'transcribing': return '<span class="voice-hint voice-busy">Writing down what you said...</span>';
      default: return '';
    }
  }
  function renderTopMic() {
    const mic = $('#topMic'); if (!mic) return;
    const phase = journalBusy ? 'processing' : voice.phase;
    mic.hidden = phase === 'unsupported';
    mic.className = `top-mic${phase === 'recording' ? ' recording' : ''}${phase === 'transcribing' || phase === 'processing' || phase === 'downloading' ? ' busy' : ''}`;
    mic.title = { recording: 'Stop and add to your day (Ctrl+Shift+M)', transcribing: 'Writing down what you said...', processing: 'Reading your day...', downloading: 'Setting up voice typing...', 'needs-setup': 'Set up voice typing', checking: 'Checking voice typing...' }[phase] || 'Tell me about your day (Ctrl+Shift+M)';
    mic.innerHTML = phase === 'recording' ? `${STOP_SVG}<b id="topMicTimer">0:00</b>` : MIC_SVG;
  }
  function renderVoiceBar() {
    renderTopMic();
    const bar = $('#voiceBar'); if (bar) bar.innerHTML = voiceBarHtml();
    const speaking = voice.phase === 'recording' || voice.phase === 'transcribing', process = $('#journalProcess');
    if (process) { process.disabled = speaking || journalBusy; process.title = speaking ? 'Finish speaking first' : journalBusy ? 'Reading your words…' : ''; }
    const cancel = $('#journalCancel'); if (cancel) cancel.hidden = !journalBusy;
  }
  async function voiceRefresh() {
    if (!window.studyflow?.voiceStatus) { voice.phase = 'unsupported'; return renderVoiceBar(); }
    if (['recording', 'transcribing', 'downloading'].includes(voice.phase)) return renderVoiceBar();
    try { const s = await window.studyflow.voiceStatus(); voice.info = s; voice.megabytes = s.megabytes; voice.phase = s.ready ? 'ready' : state.settings.voiceSkipped ? 'skipped' : !s.engine && !s.canBuild ? 'no-tools' : 'needs-setup'; } catch { voice.phase = 'needs-setup'; }
    renderVoiceBar();
  }
  window.studyflow?.onVoiceProgress?.((p) => { voice.progress = p.overall || 0; const fill = $('.voice-progress span'), label = $('.voice-progress small'); if (fill) fill.style.width = `${Math.round(voice.progress * 100)}%`; if (label) label.textContent = `${p.label || 'Setting up voice typing'}... ${Math.round(voice.progress * 100)}%`; });
  // Nothing is downloaded until this dialog is confirmed: it says how large the download is and what stays on the computer.
  function confirmVoiceSetup() {
    if (voice.phase === 'downloading') return;
    const size = voice.megabytes ? `about ${voice.megabytes} MB` : 'a large file (its size is shown once known)';
    confirmAction('Download voice typing?', `This downloads ${size} one time, to set up speech recognition on this computer. It needs a network connection now and works offline afterwards. Your audio never leaves this computer. Nothing starts until you press Download.`, voice.megabytes ? `Download ${voice.megabytes} MB` : 'Download', () => voiceSetup());
    $('#modal .primary-button')?.classList.remove('danger'); $('#modal [data-action="close-modal"]')?.focus();
  }
  async function voiceSetup() {
    if (voice.phase === 'downloading') return;
    voice.phase = 'downloading'; voice.progress = 0; renderVoiceBar();
    try { const s = await window.studyflow.voiceSetup(); voice.phase = s.ready ? 'ready' : 'needs-setup'; if (s.ready) toast('Voice typing is ready', 'Click Speak and talk.'); }
    catch (error) { voice.phase = 'needs-setup'; toast('Voice setup failed', cleanError(error)); }
    renderVoiceBar();
  }
  async function voiceStart() {
    if (voice.phase !== 'ready') return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const audioCtx = new AudioContext(), analyser = audioCtx.createAnalyser(); analyser.fftSize = 512;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      const recorder = new MediaRecorder(stream), chunks = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.start(500);
      rec = { stream, recorder, chunks, audioCtx, analyser, raf: 0 };
      voice.phase = 'recording'; voice.startedAt = Date.now(); renderVoiceBar(); window.SFCats?.react('listen');
      // Get the reading ready while the person talks: the linking network (processor) always; the chat model only when
      // the words go to the cloud transcriber, so it never takes the graphics card from this computer's voice engine.
      if (!reflectingNow()) { meaningWarm(); if (cloudSttReady()) warmModel(); }
      const samples = new Uint8Array(analyser.fftSize);
      const loop = () => {
        if (!rec) return;
        analyser.getByteTimeDomainData(samples); let peak = 0; for (const v of samples) peak = Math.max(peak, Math.abs(v - 128) / 128);
        const level = $('#voiceLevel'), timer = $('#voiceTimer'), s = Math.floor((Date.now() - voice.startedAt) / 1000);
        if (level) level.style.width = `${Math.min(100, peak * 180)}%`;
        if (timer) timer.textContent = `${Math.floor(s / 60)}:${pad2(s % 60)}`;
        const topTimer = $('#topMicTimer'); if (topTimer) topTimer.textContent = `${Math.floor(s / 60)}:${pad2(s % 60)}`;
        if (s >= 300) { voiceStop(); return; }
        rec.raf = requestAnimationFrame(loop);
      };
      rec.raf = requestAnimationFrame(loop);
    } catch (error) {
      voice.phase = 'ready'; renderVoiceBar();
      toast('Microphone unavailable', error.name === 'NotAllowedError' ? 'Check that a microphone is connected and not muted (your system sound settings), then try again.' : error.name === 'NotFoundError' ? 'No microphone was found.' : cleanError(error));
    }
  }
  // On the Well-being page (Reflect) the words go into the reflection box instead of the day log.
  const reflectingNow = () => state.currentPage === 'Well-being' && !['patterns', 'about'].includes(state.wbTab) && !!$('#reflectText');
  function appendToReflection(text) {
    const box = $('#reflectText'), current = box ? box.value : (state.reflectDraft || '');
    const next = current + (!current || /\s$/.test(current) ? '' : ' ') + text;
    if (box) { box.value = next; box.scrollTop = box.scrollHeight; box.focus(); }
    state.reflectDraft = next; persist();
  }
  let lastSttEngine = 'local';
  const cloudSttReady = () => state.settings.sttProvider === 'openai' && !!state.settings.sttConsent && !!keys.openai && !!window.studyflow?.openaiTranscribe;
  // Words the speech engine should expect: subject names and nicknames, categories.
  const sttKeywords = () => [...state.subjects.filter((x) => !x.archived).flatMap((x) => [x.name, ...(x.aliases || [])]), ...cats()].slice(0, 40);
  function appendToJournal(text) {
    const box = $('#journalText'), current = box ? box.value : (state.journalDraft || '');
    const next = current + (!current || /\s$/.test(current) ? '' : ' ') + text;
    if (box) { box.value = next; box.scrollTop = box.scrollHeight; }
    state.journalDraft = next; persist();
  }
  async function voiceStop(cancel = false) {
    if (!rec) return;
    const r = rec; rec = null; cancelAnimationFrame(r.raf);
    await new Promise((resolve) => { r.recorder.onstop = resolve; try { r.recorder.stop(); } catch { resolve(); } });
    r.stream.getTracks().forEach((t) => t.stop()); r.audioCtx.close().catch(() => {});
    window.SFCats?.react('listen-end');
    if (cancel) { voiceTarget = null; voice.phase = 'ready'; return renderVoiceBar(); }
    voice.phase = 'transcribing'; renderVoiceBar();
    let text = '';
    try {
      const decodeCtx = new AudioContext();
      const decoded = await decodeCtx.decodeAudioData(await new Blob(r.chunks, { type: r.recorder.mimeType }).arrayBuffer()); decodeCtx.close().catch(() => {});
      const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000);
      const source = offline.createBufferSource(); source.buffer = decoded; source.connect(offline.destination); source.start();
      const pcm = (await offline.startRendering()).getChannelData(0);
      let peak = 0; for (let i = 0; i < pcm.length; i += 16) peak = Math.max(peak, Math.abs(pcm[i]));
      if (peak < 0.01) toast('I could not hear anything', 'The microphone seems silent. Check the input device in your system sound settings.');
      else {
        // The browser's own gain control is off (it distorts speech for Whisper), so quiet recordings are brought up to a steady level here.
        if (peak < 0.5) { const gain = Math.min(10, 0.8 / peak); for (let i = 0; i < pcm.length; i++) pcm[i] *= gain; }
        const reflecting = reflectingNow();
        const hint = reflecting ? 'A private reflection about feelings and the day, in English or Spanish. Anxious, stressed, overwhelmed, lonely, grateful, tired, sad. Ansioso, estresada, agobiado, triste, cansada, agradecido, me siento.' : `A student's day journal, in English or Spanish. ${state.subjects.flatMap((s) => [s.name, ...(s.aliases || [])]).join(', ')}, lab report, problem set, gym. Clase, laboratorio, deberes, estudié, gimnasio.`;
        // OpenAI (opt-in, with consent) for the Day Journal; Reflect always stays on the local engine.
        const cloud = !reflecting && cloudSttReady();
        if (cloud) {
          try { text = (await window.studyflow.openaiTranscribe(pcm, { prompt: hint, keywords: sttKeywords(), languages: state.settings.voiceLanguage === 'es' ? ['es'] : ['en', 'es'] })).trim(); lastSttEngine = 'OpenAI'; }
          catch (error) { toast('OpenAI could not transcribe this; the local engine was used', cleanError(error)); text = (await window.studyflow.voiceTranscribe(pcm, hint, state.settings.voiceLanguage || 'auto')).trim(); lastSttEngine = 'local'; }
        } else { text = (await window.studyflow.voiceTranscribe(pcm, hint, state.settings.voiceLanguage || 'auto')).trim(); lastSttEngine = 'local'; }
        if (text && voiceTarget === 'review' && $('#jrHeard')) { voiceTarget = null; const box = $('#jrHeard'); box.value = `${box.value.trim()}\nCorrection: ${text}`; box.scrollTop = box.scrollHeight; voice.phase = 'ready'; renderVoiceBar(); rereadReview(true); return; }
        if (text) (reflecting ? appendToReflection : appendToJournal)(text); else toast('I did not catch any words', 'Try speaking a little closer to the microphone.');
      }
    } catch (error) { toast('Could not write down your voice', cleanError(error)); }
    voice.phase = 'ready'; renderVoiceBar();
    voiceTarget = null;
    if (text) spokenInput = !reflectingNow();
    // A reflection is never sent by itself: you read what was written down and press Send.
    if (text && reflectingNow()) { if (W.crisisCheck(text)) openReflectWithSupport($('#journalDate')?.value || journalDay()); return; }
    if (text && state.settings.voiceAutoProcess && $('#modalBackdrop').classList.contains('hidden')) processJournal();
    else if (text && state.currentPage !== 'Day Journal') toast('Added to your journal', `"${text.slice(0, 80)}${text.length > 80 ? '...' : ''}" Open Day Journal to process it.`);
  }
  function voiceToggle() {
    if (journalBusy) return toast('Still reading your last update', 'One moment.');
    if (voice.phase === 'recording') return voiceStop();
    if (voice.phase === 'ready') return voiceStart();
    if (['needs-setup', 'no-tools', 'skipped'].includes(voice.phase)) { if (state.currentPage !== 'Day Journal') setPage('Day Journal'); return toast('Set up voice typing first', `Press "Set up voice typing" here. It is a one-time download${voice.megabytes ? ` of about ${voice.megabytes} MB` : ''}.`); }
  }

  // ---- Day journal (the logic itself lives in core.js and is unit-tested there)
  const toMin = C.toMin;
  const journalSystem = () => core.journalSystem();
  const journalPrompt = (text, date) => core.journalPrompt(text, date);
  const parseJournal = (raw, text, date, links) => core.parseJournal(raw, text, date, links);
  // Linking by meaning ("web apps" is Web Applications, "had a date" is Dating): a small embedding network that Ollama
  // runs on the processor and RAM only, so the chat model keeps the graphics card. Item vectors are kept until the
  // tracked things change. When it is missing or fails, linking works as before (words and typos).
  const MEANING_MODEL = 'embeddinggemma';
  let meaningCache = { key: '', vectors: null }, meaningMissing = false, meaningAsked = false;
  async function meaningFor(raw, text) {
    if (meaningMissing || state.settings.meaningLinks === false || !window.studyflow?.embedLocal || !localReady()) return null;
    const url = state.settings.ollamaUrl || 'http://localhost:11434';
    try {
      const items = core.meaningItems(), queries = core.meaningQueries(raw, text);
      if (!items.length || !queries.length) return null;
      const key = items.map((i) => i.input).join('\n');
      if (meaningCache.key !== key) meaningCache = { key, vectors: await window.studyflow.embedLocal(url, MEANING_MODEL, items.map((i) => i.input)) };
      await embedPhrases(url, queries.map((q) => q.input));
      return core.meaningLinks(queries, queries.map((q) => phraseVectors.get(q.input)), items, meaningCache.vectors);
    } catch (error) {
      if (/404|not found/i.test(cleanError(error))) { meaningMissing = true; offerMeaningModel(url); }
      return null;
    }
  }
  // Phrase vectors by their exact words; the person's sentences are embedded while the chat model is still reading.
  const phraseVectors = new Map();
  async function embedPhrases(url, inputs) {
    const missing = [...new Set(inputs)].filter((x) => !phraseVectors.has(x));
    if (!missing.length) return;
    const vectors = await window.studyflow.embedLocal(url, MEANING_MODEL, missing);
    missing.forEach((x, i) => { if (Array.isArray(vectors[i])) phraseVectors.set(x, vectors[i]); });
    while (phraseVectors.size > 400) phraseVectors.delete(phraseVectors.keys().next().value);
  }
  function meaningPrefetch(text) {
    if (meaningMissing || state.settings.meaningLinks === false || !window.studyflow?.embedLocal || !localReady()) return Promise.resolve();
    return Promise.all([meaningWarm(), embedPhrases(state.settings.ollamaUrl || 'http://localhost:11434', core.meaningQueries('{}', text).map((q) => q.input)).catch(() => {})]);
  }
  // Item vectors made ahead of time (mic press, app start), so the reading only embeds the new phrases.
  async function meaningWarm() {
    if (meaningMissing || state.settings.meaningLinks === false || !window.studyflow?.embedLocal || !localReady()) return;
    try {
      const items = core.meaningItems(), key = items.map((i) => i.input).join('\n');
      if (items.length && meaningCache.key !== key) meaningCache = { key, vectors: await window.studyflow.embedLocal(state.settings.ollamaUrl || 'http://localhost:11434', MEANING_MODEL, items.map((i) => i.input)) };
    } catch {}
  }
  function offerMeaningModel(url) {
    if (meaningAsked) return; meaningAsked = true;
    toast('Better linking is one download away', 'A small model (about 620 MB, runs on the processor) lets the app understand "web apps" as Web Applications.', { action: { label: 'Download', run: async () => {
      toast('Downloading the linking model', 'You can keep using the app.');
      try { await window.studyflow.pullModel(url, MEANING_MODEL, uid()); meaningMissing = false; audit('AI model downloaded', MEANING_MODEL); persist(); toast('Linking model ready', 'Your next update uses it.'); }
      catch (error) { toast('Download failed', cleanError(error)); }
    } } });
  }
  let journalReview = null;
  // Set when the words came from the microphone: a spoken update always opens the full review (speech is where errors
  // creep in), and voiceTarget 'review' sends the next recording to the review as a spoken correction.
  let spokenInput = false, voiceTarget = null;
  // Current UI zoom (set by the main process; shown in Settings > Display).
  let uiZoom = 1;
  let ollamaManaged = true;
  window.studyflow?.ollamaManaged?.().then((v) => { ollamaManaged = v; }).catch(() => {});
  window.studyflow?.zoom?.().then((z) => { uiZoom = z.zoom; }).catch(() => {});
  window.studyflow?.onZoomChanged?.((z) => { uiZoom = z; const v = $('#zoomValue'); if (v) v.textContent = `${Math.round(z * 100)}%`; window.SFCats?.relayout?.(); });
  let journalBusy = false;
  // The question asked last is the one a short answer ("at 5") is meant for.
  const openQuestion = () => (state.pendingQuestions || []).filter((q) => q.date >= isoDay()).at(-1) || null;
  // One journal request at a time; Cancel stops the local request (a cloud answer is simply ignored).
  let journalRequest = null;
  function cancelJournal() {
    if (!journalRequest) return;
    journalRequest.cancelled = true;
    window.studyflow?.cancelLocalAI?.(journalRequest.id);
    toast('Stopped', 'Your words are still in the box.');
  }
  async function processJournal(opts = {}) {
    if (journalBusy) return;
    const text = String(opts.text ?? $('#journalText')?.value ?? state.journalDraft ?? '').trim(), date = opts.date || $('#journalDate')?.value || journalDay();
    const spoken = spokenInput || !!opts.spoken; spokenInput = false;
    if (voice.phase === 'recording' || voice.phase === 'transcribing') return toast('Finish speaking first');
    // A short answer to a pending "what time?" ("at 5", "a las cinco") is resolved here, without the AI.
    const pending = openQuestion();
    if (pending && text) { const answer = core.parseTimeAnswer(text, pending.date); if (answer) return answerQuestion(pending, answer, text); }
    if (text.length < 15) return opts.text == null && $('#journalText') ? fieldError('journalText', 'Tell me a little more: a few sentences about what you did is enough (at least 15 characters).') : toast('Tell me a little more', 'A few sentences about what you did is enough.');
    state.journalDraft = text; rememberJournalDay(date); persist();
    if (W.crisisCheck(text)) toast('You do not have to carry this alone', 'Support options are one click away. Nothing here was sent anywhere.', { action: { label: 'Open', run: () => openReflectWithSupport(date) } });
    if (!llmConfigured()) { toast('No AI connected yet', `${llmProblem()} Your text is kept.`, { action: { label: 'Open AI setup', run: openAISetup } }); return; }
    const button = $('#journalProcess'); if (button) { button.disabled = true; button.textContent = state.settings.llmProvider === 'ollama' ? 'Reading (local AI)...' : 'Reading...'; }
    const request = journalRequest = { id: uid(), cancelled: false };
    journalBusy = true; renderVoiceBar(); window.SFCats?.react('think');
    if (!button) toast('Reading what you said...', `${llmLabel()}. The result shows when it is ready.`);
    try {
      meaningPrefetch(text);
      const raw = await callLLM({ system: journalSystem(), prompt: journalPrompt(text, date), schema: core.journalSchema(), requestId: request.id });
      if (request.cancelled) return;
      const links = await meaningFor(raw, text);
      if (request.cancelled) return;
      const p = parseJournal(raw, text, date, links);
      // Danger said indirectly: the keywords, the AI's reading, and on a low day a dedicated local safety question.
      if (!W.crisisCheck(text)) { let concern = !!p.wellbeing?.concern; if (!concern && W.lowReading(p.wellbeing) && localReady()) { try { concern = W.parseSafety(await askLocalOnly(W.safetyRequest(text))); } catch {} } if (concern) toast('You do not have to carry this alone', 'Support options are one click away. Nothing here was sent anywhere.', { action: { label: 'Open', run: () => openReflectWithSupport(date) } }); }
      if (!spoken && state.settings.compactConfirm !== false && !core.reviewReasons(p).length) registerQuick(date, text, p);
      else openJournalReview(date, text, p, { spoken });
    } catch (error) { if (!request.cancelled) aiErrorToast('Could not process your day', error); }
    finally { journalBusy = false; journalRequest = null; const b = $('#journalProcess'); if (b) { b.disabled = false; b.textContent = state.currentPage === 'Home' ? 'Add to my day' : 'Process my day'; } renderVoiceBar(); }
  }
  // "Tell me about yourself": read by the same AI request as the journal; the review only offers facts, projects,
  // subjects, goals and tasks (nothing is logged as done).
  async function processAbout() {
    if (journalBusy) return;
    const text = ($('#aboutText')?.value || '').trim();
    if (text.length < 10) return toast('Tell me a little about yourself first');
    state.aboutDraft = text; persist();
    if (!llmConfigured()) return toast('No AI connected yet', llmProblem());
    journalBusy = true; renderPage();
    try {
      const raw = await callLLM({ system: journalSystem(), prompt: journalPrompt(text, isoDay()), schema: core.journalSchema(), requestId: uid() });
      const p = parseJournal(raw, text, isoDay(), await meaningFor(raw, text));
      Object.assign(p, { activities: [], classes: [], corrections: [], cancellations: [], holidays: [], scheduled: [], learning: [], followUps: [], questions: [] });
      if (!(p.aboutMe.length + p.newProjects.length + p.newSubjects.length + p.goals.length + p.tasks.length)) toast('Nothing new to save', 'The AI found nothing about you it does not already know. You can add a line by hand on the right.');
      else { state.aboutDraft = ''; openJournalReview(isoDay(), text, p); }
    } catch (error) { aiErrorToast('Could not read it', error); }
    finally { journalBusy = false; renderPage(); }
  }
  function answerQuestion(q, answer, text) {
    state.pendingQuestions = state.pendingQuestions.filter((x) => x.id !== q.id);
    state.journalDraft = ''; const box = $('#journalText'); if (box) box.value = '';
    if (answer.skip) { persist(); renderPage(); return toast('Dropped', `"${q.title}" stays off the schedule.`); }
    const journalId = uid();
    const plan = { id: uid(), title: q.title, date: q.date, time: answer.start, duration: Math.max(0.25, (toMin(answer.end) - toMin(answer.start)) / 60), category: q.category, subjectId: q.subjectId || '', sub: `${q.category}${q.subjectId ? ` · ${nameForSubject(q.subjectId)}` : ''} · from your journal`, color: subjectById(q.subjectId)?.color || '#a72d4c', source: 'day-journal', journalId };
    state.plans.push(plan);
    const summary = `${q.title} ${core.dayWord(q.date)} ${answer.start}`;
    state.journals = state.journals || [];
    state.journals.unshift({ id: journalId, date: q.date, text, summary, sessionIds: [], taskIds: [], scheduleChangeIds: [], planIds: [plan.id], changes: [], followUps: [], provider: 'answer', createdAt: new Date().toISOString() });
    audit('Question answered', summary, journalId); persist(); renderPage();
    toast(`Added: ${summary}`, '', { action: { label: 'Undo', run: () => undoJournal(journalId) } });
    window.SFCats?.react('finish');
  }
  // What a clear update registers without the review: everything except repeats.
  function defaultPicks(p) {
    return {
      activities: p.activities.map((a) => a.duplicate ? null : { date: a.date || '', name: a.activity, category: a.category, subjectId: a.subjectId, start: a.start, end: a.end }),
      classes: p.classes.map((c) => !!(c.attended && c.planId && !c.clash)),
      corrections: p.corrections.map(() => true),
      aboutMe: [], newProjects: [], newSubjects: [], goals: [],
      tasks: p.tasks.map((t) => t.updateOf ? { updateOf: t.updateOf, changes: t.changes } : { title: t.title, subjectId: t.subjectId, due: t.due || null, kind: t.kind || 'other', time: t.time || '', priority: t.priority || 'normal', details: t.details || '' }),
      cancellations: p.cancellations.map(() => true), holidays: p.holidays.map(() => true),
      scheduled: p.scheduled.map((s) => s.duplicate || s.needsTime ? null : { title: s.title, date: s.date, start: s.start, end: s.end }),
      spaced: state.settings.spacedReview !== false
    };
  }
  function readReviewForm(p) {
    const picks = { activities: [], classes: [], corrections: [], tasks: [], cancellations: [], holidays: [], scheduled: [], spaced: !!$('#jrSpaced')?.checked };
    for (let i = 0; i < p.activities.length; i++) {
      if (!$(`#jrOn${i}`)?.checked) { picks.activities.push(null); continue; }
      const start = $(`#jrStart${i}`).value, end = $(`#jrEnd${i}`).value;
      if (!start || !end || end <= start) return { error: `"${$(`#jrName${i}`).value}" must end after it starts.` };
      picks.activities.push({ date: p.activities[i].date || '', name: $(`#jrName${i}`).value.trim(), category: $(`#jrCat${i}`).value, subjectId: $(`#jrSub${i}`).value, start, end });
    }
    picks.classes = p.classes.map((_, i) => !!$(`#jrCls${i}`)?.checked);
    picks.corrections = p.corrections.map((_, i) => !!$(`#jrFix${i}`)?.checked);
    // A new task is only kept when you said Yes to tracking it; an update of a saved one uses its checkbox.
    const taskOn = (i) => (p.tasks[i].updateOf ? !!$(`#jrTaskOn${i}`)?.checked : !!$(`#jrTaskYes${i}`)?.checked);
    const unfinished = [...document.querySelectorAll('#modal input[type=time]')].find((x) => x.validity?.badInput);
    if (unfinished) return { error: 'A time is only half filled in: finish it (hours and minutes) or clear it.' };
    for (let i = 0; i < p.tasks.length; i++) { const a = $(`#jrTaskTime${i}`)?.value, b = $(`#jrTaskEnd${i}`)?.value; if (b && (!a || b <= a)) return { error: `"${p.tasks[i].title}": the end must be after the start.` }; }
    for (let i = 0; i < p.tasks.length; i++) if (!p.tasks[i].updateOf && !$(`#jrTaskYes${i}`)?.checked && !$(`#jrTaskNo${i}`)?.checked) return { error: `Tell me whether to track "${p.tasks[i].title}" for follow-up (Yes or No).` };
    for (let i = 0; i < p.tasks.length; i++) if (p.tasks[i].askSubject && !p.tasks[i].updateOf && taskOn(i) && !$(`#jrTaskSub${i}`)?.value) return { error: `Choose the subject of "${p.tasks[i].title}" (or "Not a subject").` };
    for (let i = 0; i < p.tasks.length; i++) if (p.tasks[i].askDate && taskOn(i) && !($(`#jrTaskAsk${i}`) || $(`#jrTaskDue${i}`))?.value) return { error: `Choose which day you meant by "${p.tasks[i].askDate.words}" for "${p.tasks[i].title}".` };
    for (let i = 0; i < p.scheduled.length; i++) if (p.scheduled[i].askDate && ($(`#jrSch${i}`)?.checked || $(`#jrSchStart${i}`)?.value) && !$(`#jrSchDate${i}`)?.value) return { error: `Choose which day you meant by "${p.scheduled[i].askDate.words}" for "${p.scheduled[i].title}".` };
    const yes = (id) => !!$(`#${id}Yes`)?.checked, answered = (id) => yes(id) || !!$(`#${id}No`)?.checked;
    for (const [list, id] of [[p.aboutMe, 'jrMe'], [p.newProjects, 'jrProj'], [p.newSubjects, 'jrNewSub'], [p.goals, 'jrGoal']]) for (let i = 0; i < (list || []).length; i++) if (!answered(`${id}${i}`)) return { error: 'Answer each question under "About you" (Yes or No).' };
    picks.aboutMe = (p.aboutMe || []).map((f, i) => yes(`jrMe${i}`) ? { ...f, fact: ($(`#jrMeText${i}`)?.value || f.fact).trim().slice(0, 200) } : null);
    picks.newProjects = (p.newProjects || []).map((a, i) => yes(`jrProj${i}`) ? { ...a, domain: $(`#jrProjDomain${i}`)?.value || a.domain, name: ($(`#jrProjName${i}`)?.value || a.name).trim().slice(0, 60), role: ($(`#jrProjRole${i}`)?.value ?? a.role).trim().slice(0, 160) } : null);
    picks.newSubjects = (p.newSubjects || []).map((n, i) => yes(`jrNewSub${i}`) ? { name: ($(`#jrNewSubName${i}`)?.value || n.name).trim().slice(0, 80), kind: $(`#jrNewSubKind${i}`)?.value === 'project' ? 'project' : 'course' } : null);
    picks.goals = (p.goals || []).map((g, i) => yes(`jrGoal${i}`) ? { ...g, title: ($(`#jrGoalTitle${i}`)?.value || g.title).trim().slice(0, 160), due: $(`#jrGoalDue${i}`)?.value || null } : null);
    picks.tasks = p.tasks.map((t, i) => !taskOn(i) ? null : t.updateOf ? { updateOf: t.updateOf, changes: t.askDate && $(`#jrTaskAsk${i}`)?.value ? { ...t.changes, due: $(`#jrTaskAsk${i}`).value } : t.changes } : { title: $(`#jrTask${i}`).value.trim(), subjectId: $(`#jrTaskSub${i}`).value === '__none' ? '' : $(`#jrTaskSub${i}`).value, due: $(`#jrTaskDue${i}`).value || null, kind: $(`#jrTaskKind${i}`)?.value || t.kind || 'other', time: $(`#jrTaskTime${i}`)?.value || '', endTime: $(`#jrTaskTime${i}`)?.value ? ($(`#jrTaskEnd${i}`)?.value || '') : '', priority: $(`#jrTaskHigh${i}`)?.checked ? 'high' : (t.priority === 'low' ? 'low' : 'normal'), details: ($(`#jrTaskDetails${i}`)?.value ?? t.details ?? '').trim() });
    picks.cancellations = p.cancellations.map((_, i) => !!$(`#jrCan${i}`)?.checked);
    for (let i = 0; i < p.holidays.length; i++) if (p.holidays[i].askDate && $(`#jrHol${i}`)?.checked && !$(`#jrHolDay${i}`)?.value) return { error: `Choose which day you meant by "${p.holidays[i].askDate.words}" for the holiday.` };
    picks.holidays = p.holidays.map((h, i) => !$(`#jrHol${i}`)?.checked ? false : h.askDate ? $(`#jrHolDay${i}`).value : true);
    picks.scheduled = p.scheduled.map((s, i) => {
      const start = $(`#jrSchStart${i}`)?.value || '', end = $(`#jrSchEnd${i}`)?.value || '';
      if (!$(`#jrSch${i}`)?.checked && !(s.needsTime && start)) return s.needsTime ? { ask: true } : null;
      return { title: $(`#jrSchName${i}`).value.trim() || s.title, date: $(`#jrSchDate${i}`).value || s.date, start, end };
    });
    return picks;
  }
  // Applies an update and remembers exactly what it created or changed, so removing the entry undoes it.
  function commitJournal(date, text, p, picks) {
    const journalId = uid(), sessionIds = [], taskIds = [], created = [], changes = [], scheduleChangeIds = [], planIds = [], asked = [];
    picks.activities.forEach((a, i) => {
      if (!a) return;
      created.push({ id: uid(), activity: a.name || a.category, category: a.category, subjectId: a.subjectId, subjectIds: a.subjectId ? [a.subjectId] : [], startedAt: new Date(`${a.date || date}T${a.start}:00`).toISOString(), endedAt: new Date(`${a.date || date}T${a.end}:00`).toISOString(), status: 'finished', entryType: 'manual', source: 'day-journal', journalId, pauses: [], note: p.activities[i].notes || '', createdAt: new Date().toISOString() });
    });
    p.classes.forEach((c, i) => {
      if (!picks.classes[i]) return;
      const plan = state.plans.find((pl) => pl.id === c.planId); if (!plan) return;
      created.push({ id: uid(), activity: plan.title, category: 'Class', subjectId: c.subjectId, subjectIds: [c.subjectId], startedAt: new Date(`${c.date || date}T${plan.time.padStart(5, '0')}:00`).toISOString(), endedAt: new Date(`${c.date || date}T${addHours(plan.time, Number(plan.duration) || 1)}:00`).toISOString(), status: 'finished', entryType: 'manual', source: 'day-journal', journalId, pauses: [], note: 'Attended', createdAt: new Date().toISOString() });
    });
    p.corrections.forEach((c, i) => {
      if (!picks.corrections[i]) return;
      if (c.planId) { const pl = state.plans.find((x) => x.id === c.planId); if (!pl) return; if (c.recurring) { state.scheduleChanges = state.scheduleChanges || []; const r = { id: uid(), kind: 'cancel', planId: pl.id, date: c.date, reason: 'did not happen', journalId }; state.scheduleChanges.push(r); scheduleChangeIds.push(r.id); } else { changes.push({ planRemoved: JSON.parse(JSON.stringify(pl)) }); state.plans = state.plans.filter((x) => x.id !== pl.id); } return; }
      const s = state.sessions.find((x) => x.id === c.sessionId); if (!s) return;
      if (c.action === 'remove') { changes.push({ id: s.id, removed: JSON.parse(JSON.stringify(s)) }); state.sessions = state.sessions.filter((x) => x.id !== s.id); return; }
      const before = { startedAt: s.startedAt, endedAt: s.endedAt, activity: s.activity }, day = isoDay(new Date(s.startedAt));
      if (c.start) s.startedAt = new Date(`${day}T${c.start}:00`).toISOString();
      if (c.end) s.endedAt = new Date(`${day}T${c.end}:00`).toISOString();
      if (c.activity) s.activity = c.activity;
      if (new Date(s.endedAt) <= new Date(s.startedAt)) { Object.assign(s, before); return; }
      changes.push({ id: s.id, before });
    });
    for (const l of p.learning) {
      const target = created.find((s) => s.subjectId === l.subjectId && isStudy(s)) || created.find((s) => s.subjectId === l.subjectId);
      if (target) { target.understood = [target.understood, l.understood].filter(Boolean).join(' '); target.struggled = [target.struggled, l.struggled].filter(Boolean).join(' '); target.reviewNext = [target.reviewNext, l.review].filter(Boolean).join(' '); }
    }
    for (const s of created) { state.sessions.unshift(s); sessionIds.push(s.id); }
    const taskChanges = [];
    picks.tasks.forEach((t) => {
      if (!t) return;
      if (t.updateOf) {
        const x = state.tasks.find((y) => y.id === t.updateOf); if (!x) return;
        const c = t.changes || {}, before = Object.fromEntries(['due', 'time', 'details', 'priority', 'kind', 'subjectId', 'done', 'cancelled', 'completedAt', 'alerts', 'alertedAt'].map((k) => [k, x[k] ?? null]));
        for (const k of ['due', 'time', 'details', 'priority', 'kind', 'subjectId']) if (c[k]) x[k] = c[k];
        if (c.due || c.time) { x.alerts = {}; x.alertedAt = null; } // a moved deadline is reminded again
        if (c.done) { x.done = true; x.completedAt = new Date().toISOString(); }
        if (c.cancelled) { x.cancelled = true; x.done = true; x.completedAt = null; }
        taskChanges.push({ id: x.id, before });
        return;
      }
      if (!t.title) return;
      const task = { id: uid(), title: t.title, subjectId: t.subjectId, due: t.due || null, kind: t.kind || 'other', time: t.time || '', endTime: t.endTime || '', priority: t.priority || 'normal', details: t.details || '', notes: 'From your day journal', done: false, createdAt: new Date().toISOString(), aiSuggested: true, journalId };
      state.tasks.unshift(task); taskIds.push(task.id);
    });
    state.scheduleChanges = state.scheduleChanges || [];
    p.cancellations.forEach((c, i) => { if (!picks.cancellations[i]) return; const r = { id: uid(), kind: 'cancel', planId: c.planId, date: c.date, reason: c.reason, journalId }; state.scheduleChanges.push(r); scheduleChangeIds.push(r.id); });
    p.holidays.forEach((h, i) => { if (!picks.holidays[i]) return; const r = { id: uid(), kind: 'holiday', date: typeof picks.holidays[i] === 'string' ? picks.holidays[i] : h.date, name: h.name, journalId }; state.scheduleChanges.push(r); scheduleChangeIds.push(r.id); });
    p.scheduled.forEach((s, i) => {
      const pick = picks.scheduled[i];
      if (pick?.ask || (!pick && s.needsTime)) { asked.push(s); return; }
      if (!pick) return;
      let { start, end } = pick; if (start && !(end > start)) end = addHours(start, 1);
      if (!start) { asked.push(s); return; }
      const plan = { id: uid(), title: pick.title, date: pick.date, time: start, duration: Math.max(0.25, (toMin(end) - toMin(start)) / 60), category: s.category, subjectId: s.subjectId, sub: `${s.category}${s.subjectId ? ` · ${nameForSubject(s.subjectId)}` : ''} · from your journal`, color: subjectById(s.subjectId)?.color || '#a72d4c', notes: s.notes || '', source: 'day-journal', journalId };
      state.plans.push(plan); planIds.push(plan.id);
    });
    // Something hard today gets a short review 1, 3 and 7 days from now.
    if (picks.spaced) for (const r of core.spacedReviews(p.learning, date > isoDay() ? date : isoDay())) {
      if (state.plans.some((x) => x.source === 'spaced-review' && x.date === r.date && x.subjectId === r.subjectId && C.plain(x.topic) === C.plain(r.topic))) continue;
      const plan = { ...r, id: uid(), color: subjectById(r.subjectId)?.color || '#b58ad1', journalId };
      state.plans.push(plan); planIds.push(plan.id);
    }
    // Plans still without a time wait for a spoken answer ("at 5").
    state.pendingQuestions = state.pendingQuestions || [];
    for (const s of asked) if (s.date >= isoDay() && !state.pendingQuestions.some((q) => C.plain(q.title) === C.plain(s.title) && q.date === s.date)) state.pendingQuestions.push({ id: uid(), title: s.title, category: s.category, subjectId: s.subjectId, date: s.date, createdAt: new Date().toISOString() });
    // About you: facts, areas (categories), subjects and goals, each remembered so removing the entry undoes it.
    const profileIds = [], addedCategories = [], subjectIdsAdded = [], goalIds = [];
    state.profile = state.profile || { facts: [] };
    for (const f of picks.aboutMe || []) { if (!f?.fact) continue; const r = { id: uid(), text: f.fact, kind: f.kind, createdAt: new Date().toISOString(), journalId }; state.profile.facts.push(r); profileIds.push(r.id); }
    for (const pr of picks.newProjects || []) { if (!pr?.name || core.findSubject(pr.name)) continue; const sub = { id: uid(), name: pr.name, short: pr.name, aliases: [...new Set(($(`#jrProjAliases${picks.newProjects.indexOf(pr)}`)?.value ?? (pr.aliases || []).join(', ')).split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 20), kind: 'project', projectKind: pr.kind, domain: pr.domain || core.domainOf({ kind: 'project', projectKind: pr.kind, name: pr.name }), role: pr.role || '', color: PALETTE[state.subjects.length % PALETTE.length], symbol: pr.name[0].toUpperCase(), priority: 'Steady', target: 0, gradeMode: 'none', earned: null, pass: null, journalId }; state.subjects.push(sub); subjectIdsAdded.push(sub.id); }
    for (const ns of picks.newSubjects || []) { const name = ns?.name; if (!name || core.findSubject(name)) continue; const proj = ns.kind === 'project'; const sub = { id: uid(), name, short: name, aliases: [], color: PALETTE[state.subjects.length % PALETTE.length], symbol: name[0].toUpperCase(), priority: 'Steady', target: proj ? 0 : 1, gradeMode: proj ? 'none' : 'direct', earned: null, pass: proj ? null : core.gradeScale().pass, ...(proj ? { kind: 'project', projectKind: 'project', role: '', domain: 'organizations' } : { domain: 'academic' }), journalId }; state.subjects.push(sub); subjectIdsAdded.push(sub.id); }
    for (const g of picks.goals || []) { if (!g?.title) continue; const gSub = g.subjectId ? subjectById(g.subjectId) : core.findSubject(g.area || ''); const goal = { id: uid(), title: g.title, subjectId: gSub?.id || '', area: gSub ? gSub.name : (g.area || 'Personal'), target: '', metric: { kind: 'manual' }, due: g.due || null, progress: 0, status: 'Active', createdAt: new Date().toISOString(), journalId }; state.goals.push(goal); goalIds.push(goal.id); }
    // Projects added in this same update: what this update says about them goes on their track too.
    if (subjectIdsAdded.length) {
      const link = (words) => { const x = core.subjectIn(words) || core.projectRef(words) || core.habitRef(words); return x && subjectIdsAdded.includes(x.id) ? x.id : ''; };
      for (const sx of state.sessions.filter((x) => sessionIds.includes(x.id) && !x.subjectId)) { const id = link(`${sx.activity} ${sx.note || ''}`); if (id) { sx.subjectId = id; sx.subjectIds = [id]; } }
      for (const tx of state.tasks.filter((x) => taskIds.includes(x.id) && !x.subjectId)) tx.subjectId = link(tx.title) || '';
      for (const px of state.plans.filter((x) => planIds.includes(x.id) && !x.subjectId)) px.subjectId = link(px.title) || '';
    }
    const entry = { id: journalId, date, text, summary: p.summary, profileIds, addedCategories, subjectIdsAdded, goalIds, aiSummary: p.aiSummary, mood: p.mood, energy: p.energy, sleepHours: p.sleepHours, sessionIds, taskIds, taskChanges, scheduleChangeIds, planIds, changes, followUps: p.followUps, provider: llmLabel(), createdAt: new Date().toISOString() };
    // Energy, sleep and feelings from the update feed the day's check-in (they never replace what was checked in).
    // The AI's reading of how the day felt (keywords only when it named nothing); never replaces what you entered yourself.
    const wbr = p.wellbeing || {}, named = wbr.emotions?.length ? wbr.emotions : W.emotionsInText(text);
    if (p.energy || p.sleepHours || named.length || wbr.mood || wbr.stress) state.wellbeing = W.mergeCheckin(state.wellbeing, { mood: wbr.mood, stress: wbr.stress, energy: p.energy, sleepHours: p.sleepHours, emotions: named }, date, 'journal');
    state.journals = state.journals || [];
    state.journals.unshift(entry);
    state.journalDraft = '';
    // The day picked for this update was a one-off: the box goes back to today.
    state.journalDate = '';
    audit('Day journal registered', `${date}: ${sessionIds.length} activities, ${taskIds.length} tasks, ${taskChanges.length} task updates, ${planIds.length} plans, ${changes.length} changes`, journalId);
    persist();
    return { entry, asked };
  }
  // Read the (corrected) words again: the review is replaced by a new one built from the whole text.
  function rereadReview(spoken = false) {
    if (!journalReview) return;
    const text = ($('#jrHeard')?.value || journalReview.text).trim(), date = journalReview.date;
    if (text.length < 15) return toast('Tell me a little more');
    state.journalDraft = text; const box = $('#journalText'); if (box) box.value = text; persist();
    const wasSpoken = journalReview.spoken || spoken;
    journalReview = null; closeModal();
    processJournal({ text, date, spoken: wasSpoken });
  }
  function speakFix() {
    if (voice.phase === 'recording') return voiceStop();
    if (voice.phase !== 'ready') return toast('Voice typing is not ready', 'Type the correction in the box instead, then press "Read it again".');
    voiceTarget = 'review'; voiceStart();
    toast('Listening for your correction', 'Say what is wrong, for example "no, it was chemistry, until 6". Click the button again when you are done.');
  }
  function registerQuick(date, text, p) {
    const { entry } = commitJournal(date, text, p, defaultPicks(p));
    renderPage();
    toast(`Added: ${entry.summary}`, '', { action: { label: 'Undo', run: () => undoJournal(entry.id) } });
    window.SFCats?.react('finish');
  }
  function registerJournal() {
    if (!journalReview) return closeModal();
    const { date, text, p } = journalReview;
    const picks = readReviewForm(p);
    if (picks.error) return toast('Check the review', picks.error);
    const { entry, asked } = commitJournal(date, text, p, picks);
    journalReview = null; closeModal(); renderPage();
    toast('Your update is registered', `${entry.summary}${asked.length ? ` · I'll ask the time for ${asked.length === 1 ? `"${asked[0].title}"` : `${asked.length} plans`} next time you speak.` : ''}`, { action: { label: 'Undo', run: () => undoJournal(entry.id) } });
    window.SFCats?.react('finish');
  }
  function openJournalReview(date, text, p, { spoken = false } = {}) {
    journalReview = { date, text, p, spoken };
    // "next Wednesday" that could be this week or the next: a required choice, never a guess.
    const dayChoice = (id, a) => `<select id="${id}" class="ask-day" aria-label="Which day?" required><option value="">Which ${safe(fmtDate(`${a.near}T12:00:00`, { weekday: 'long' }))}? Choose…</option>${[a.near, a.far].map((d) => { const n = daysUntil(d); return `<option value="${d}">${safe(fmtDate(`${d}T12:00:00`, { weekday: 'short', month: 'short', day: 'numeric' }))} (${n === 1 ? 'tomorrow' : `in ${n} days`})</option>`; }).join('')}</select>`;
    const dayLabel = (d) => fmtDate(`${d}T12:00:00`, { weekday: 'short', month: 'short', day: 'numeric' });
    const catOpts = (value) => cats().map((c) => `<option ${c === value ? 'selected' : ''}>${safe(c)}</option>`).join('');
    const classRows = p.classes.map((c, i) => {
      const label = `${nameForSubject(c.subjectId)}${c.date && c.date !== date ? ` (${dayLabel(c.date)})` : ''}${c.slot ? ` ${c.slot}` : ''}`;
      return c.attended && c.planId ? `<label class="check-field"><input type="checkbox" id="jrCls${i}" ${c.clash ? '' : 'checked'}> ${safe(label)}: attended (logged as class time)${c.clash ? ' <small style="opacity:.7">Unchecked: it overlaps a study block you described.</small>' : ''}</label>` : `<div class="list-row"><div class="list-main"><strong>${safe(label)}</strong><span>${c.attended ? 'attended, but no matching class in your schedule' : 'skipped (kept in your journal only)'}</span></div></div>`;
    }).join('');
    const rows = p.activities.map((a, i) => `<div class="jr-row"><label class="jr-check"><input type="checkbox" id="jrOn${i}" ${a.duplicate ? '' : 'checked'} aria-label="Include"></label><div class="jr-fields">${a.date && a.date !== date ? `<small class="on-day">${safe(dayLabel(a.date))}</small>` : ''}<input id="jrName${i}" value="${safe(a.activity)}" aria-label="Activity"><div class="jr-line"><select id="jrCat${i}" aria-label="Category">${catOpts(a.category)}</select><select id="jrSub${i}" aria-label="Subject">${subjectSelect(a.subjectId)}</select><input type="time" id="jrStart${i}" value="${a.start}" aria-label="Start"><span>–</span><input type="time" id="jrEnd${i}" value="${a.end}" aria-label="End"></div>${a.notes || a.estimated || a.duplicate || toMin(a.end) - toMin(a.start) >= 360 ? `<small>${[a.duplicate && `Unchecked: looks like "${a.duplicate.activity}" (${a.duplicate.start}–${a.duplicate.end}) which you already registered`, a.notes, a.estimated && 'time estimated', toMin(a.end) - toMin(a.start) >= 360 && '⚠ over 6 hours, check the times'].filter(Boolean).map(safe).join(' · ')}</small>` : ''}</div></div>`).join('');
    const fixes = p.corrections.map((c, i) => `<label class="check-field"><input type="checkbox" id="jrFix${i}" checked> ${c.planId ? `${c.recurring ? 'Cancel' : 'Remove'} the plan "${safe(c.oldActivity)}"${c.oldStart.trim() ? ` (${c.oldStart})` : ''}${c.date !== date ? ` on ${dayLabel(c.date)}` : ''}` : c.action === 'remove' ? `Remove "${safe(c.oldActivity)}" (${c.oldStart}–${c.oldEnd})` : `Change "${safe(c.oldActivity)}" ${c.oldStart}–${c.oldEnd} → ${c.activity ? `"${safe(c.activity)}" ` : ''}${c.start || c.oldStart}–${c.end || c.oldEnd}`}</label>`).join('');
    const cancels = p.cancellations.map((c, i) => `<label class="check-field"><input type="checkbox" id="jrCan${i}" checked> ${safe(c.label)} on ${dayLabel(c.date)} will show as cancelled${c.reason ? ` (${safe(c.reason)})` : ''}</label>`).join('');
    const hols = p.holidays.map((h, i) => `<label class="check-field"><input type="checkbox" id="jrHol${i}" checked> ${h.askDate ? `You said "${safe(h.askDate.words)}": ${dayChoice(`jrHolDay${i}`, h.askDate)}` : `<b>${dayLabel(h.date)}</b>`}${h.name ? `: ${safe(h.name)}` : ''} (holiday: that day's classes show as cancelled)</label>`).join('');
    const askRow = (id, question, body) => `<div class="jr-row is-new-task"><div class="jr-fields"><div class="track-ask" role="radiogroup" aria-label="${safe(question)}"><span>${safe(question)}</span><label><input type="radio" name="${id}" id="${id}Yes" value="yes"> Yes</label><label><input type="radio" name="${id}" id="${id}No" value="no"> No</label></div>${body}</div></div>`;
    const youRows = [
      ...(p.aboutMe || []).map((f, i) => askRow(`jrMe${i}`, 'Remember this about you?', `<input id="jrMeText${i}" value="${safe(f.fact)}" aria-label="About you">`)),
      ...(p.newProjects || []).map((a, i) => askRow(`jrProj${i}`, `Track this ${a.kind === 'organization' || a.kind === 'club' ? a.kind : a.kind === 'event' ? 'event' : a.kind === 'habit' ? 'habit' : 'project'} like a subject?`, `<input id="jrProjName${i}" value="${safe(a.name)}" aria-label="Name"><input id="jrProjRole${i}" value="${safe(a.role)}" placeholder="Your role" aria-label="Your role"><input id="jrProjAliases${i}" value="${safe((a.aliases || []).join(', '))}" placeholder="Other names, e.g. CCC (comma separated)" aria-label="Other names"><div class="jr-line"><label class="inline-check">Domain</label><select id="jrProjDomain${i}" aria-label="Domain">${core.domains().map((d) => `<option value="${d.id}" ${d.id === (a.domain || core.domainOf({ kind: 'project', projectKind: a.kind, name: a.name })) ? 'selected' : ''}>${safe(d.name)}</option>`).join('')}</select></div>`)),
      ...(p.newSubjects || []).map((n, i) => askRow(`jrNewSub${i}`, 'Add this to Your Subjects?', `<input id="jrNewSubName${i}" value="${safe(n.name)}" aria-label="Name"><div class="jr-line"><select id="jrNewSubKind${i}" aria-label="Type"><option value="course" ${n.kind !== 'project' ? 'selected' : ''}>Course (graded)</option><option value="project" ${n.kind === 'project' ? 'selected' : ''}>Project or organization (no grades)</option></select></div>`)),
      ...(p.goals || []).map((g, i) => askRow(`jrGoal${i}`, 'Add this goal?', `<input id="jrGoalTitle${i}" value="${safe(g.title)}" aria-label="Goal"><div class="jr-line"><input type="date" id="jrGoalDue${i}" value="${safe(g.due || '')}" aria-label="By"></div>`))
    ].join('');
    const sched = p.scheduled.map((s, i) => `<div class="jr-row${s.needsTime ? ' needs-time' : ''}"><label class="jr-check"><input type="checkbox" id="jrSch${i}" ${s.duplicate || s.needsTime ? '' : 'checked'} aria-label="Include"></label><div class="jr-fields"><input id="jrSchName${i}" value="${safe(s.title)}" aria-label="Title"><div class="jr-line">${s.askDate ? dayChoice(`jrSchDate${i}`, s.askDate) : `<input type="date" id="jrSchDate${i}" value="${safe(s.date)}" aria-label="Date">`}<input type="time" id="jrSchStart${i}" value="${s.start}" aria-label="Start"><span>–</span><input type="time" id="jrSchEnd${i}" value="${s.end}" aria-label="End"></div>${s.needsTime ? `<small class="ask">When? Set a time, or leave it empty and just say the time next ("at 5").</small>` : s.estimated || s.duplicate ? `<small>${[s.estimated && 'end time estimated', s.duplicate && 'Unchecked: already on your schedule'].filter(Boolean).join(' · ')}</small>` : ''}</div></div>`).join('');
    const kindSelect = (id, v) => `<select id="${id}" aria-label="Kind">${C.TASK_KINDS.map((k) => `<option value="${k}" ${k === (v || 'other') ? 'selected' : ''}>${k === 'other' ? 'Task' : k.charAt(0).toUpperCase() + k.slice(1)}</option>`).join('')}</select>`;
    const changeText = (t) => { const c = t.changes || {}, bits = []; if (c.done) bits.push('mark done'); if (c.cancelled) bits.push('mark cancelled'); if (c.due) bits.push(`move to ${fmtDate(`${c.due}T12:00:00`, { weekday: 'short', month: 'short', day: 'numeric' })}`); if (c.time) bits.push(`at ${c.time}`); if (c.details) bits.push('add details'); if (c.priority) bits.push('high priority'); if (c.kind) bits.push(`kind: ${c.kind}`); if (c.subjectId) bits.push(nameForSubject(c.subjectId)); return bits.join(', '); };
    const tasks = p.tasks.map((t, i) => t.updateOf
      ? `<div class="jr-row"><label class="jr-check"><input type="checkbox" id="jrTaskOn${i}" checked aria-label="Include"></label><div class="jr-fields"><strong>Update saved: ${safe(t.title)}</strong>${t.askDate ? `<div class="jr-line">You said "${safe(t.askDate.words)}": ${dayChoice(`jrTaskAsk${i}`, t.askDate)}</div>` : ''}<small>${safe(changeText(t))}${t.changes?.details ? ` · "${safe(t.details)}"` : ''}</small></div></div>`
      : `<div class="jr-row is-new-task"><div class="jr-fields"><div class="track-ask" role="radiogroup" aria-label="Track this task?"><span>Track this for follow-up (reminders)?</span><label><input type="radio" name="jrTrack${i}" id="jrTaskYes${i}" value="yes"> Yes</label><label><input type="radio" name="jrTrack${i}" id="jrTaskNo${i}" value="no"> No</label></div><input id="jrTask${i}" value="${safe(t.title)}" aria-label="Task"><div class="jr-line">${kindSelect(`jrTaskKind${i}`, t.kind)}<select id="jrTaskSub${i}" aria-label="Subject"${t.askSubject ? ' class="ask-day" required' : ''}>${t.askSubject ? `<option value="" selected>Which subject? Choose…</option><option value="__none">Not a subject</option>${state.subjects.filter((x) => !x.archived).map((x) => `<option value="${x.id}">${safe(x.name)}</option>`).join('')}` : subjectSelect(t.subjectId)}</select>${t.askDate ? dayChoice(`jrTaskDue${i}`, t.askDate) : `<input type="date" id="jrTaskDue${i}" value="${safe(t.due)}" aria-label="Due">`}<input type="time" id="jrTaskTime${i}" value="${safe(t.time || '')}" aria-label="Time"><input type="time" id="jrTaskEnd${i}" value="${safe(t.endTime || '')}" aria-label="Ends"><label class="inline-check"><input type="checkbox" id="jrTaskHigh${i}" ${t.priority === 'high' ? 'checked' : ''}> Important</label></div>${t.details ? `<input id="jrTaskDetails${i}" value="${safe(t.details)}" aria-label="Details">` : ''}${t.fromWords ? '<small>Taken straight from your words; check the title and date.</small>' : !t.due ? '<small class="ask">No due date found. Add one if there is a deadline.</small>' : ''}</div></div>`).join('');
    const hard = p.learning.filter((l) => l.struggled || l.review);
    const facts = [p.mood && `Mood: ${p.mood}`, p.energy && `Energy ${p.energy}/5`, p.sleepHours && `Slept ${p.sleepHours} h`].filter(Boolean).map(safe).join(' · ');
    openModal(modalShell('Review your update', `${fmtDate(`${date}T12:00:00`, { weekday: 'long', month: 'long', day: 'numeric' })}. Nothing is saved until you confirm.`,
      `<div class="heard-box"><label for="jrHeard"><strong>${spoken ? `What I heard${lastSttEngine === 'OpenAI' ? ' (OpenAI)' : ' (on this computer)'}` : 'What you wrote'}</strong> <span>Fix a word here, or say what is wrong, then read it again.</span></label><textarea id="jrHeard" rows="${Math.min(8, Math.max(3, Math.ceil(text.length / 90)))}">${safe(text)}</textarea><div class="btn-row"><button class="secondary-button small-button" data-action="jr-speak-fix">${MIC_SVG} Speak a correction</button><button class="secondary-button small-button" data-action="jr-reread">↻ Read it again</button></div></div><div class="insight-box"><strong>Summary</strong><p>${safe(p.summary)}${facts ? `<br><span style="opacity:.7">${facts}</span>` : ''}</p></div>${p.questions.length ? `<div class="insight-box"><strong>Worth clarifying</strong><p>${p.questions.map(safe).join('<br>')}</p></div>` : ''}
      ${rows ? `<h3 class="jr-head">New activities</h3>${rows}` : ''}${cancels ? `<h3 class="jr-head">Cancelled classes</h3>${cancels}` : ''}${hols ? `<h3 class="jr-head">Holidays</h3>${hols}` : ''}${sched ? `<h3 class="jr-head">Plans for your schedule</h3>${sched}` : ''}${fixes ? `<h3 class="jr-head">Changes to what you registered earlier</h3>${fixes}` : ''}${classRows ? `<h3 class="jr-head">Classes</h3>${classRows}` : ''}${youRows ? `<h3 class="jr-head">About you</h3>${youRows}` : ''}${tasks ? `<h3 class="jr-head">Tasks I found</h3>${tasks}` : ''}${p.learning.length ? `<h3 class="jr-head">Learning notes</h3>${p.learning.map((l) => `<div class="list-row"><div class="list-main"><strong>${safe(nameForSubject(l.subjectId))}</strong><span>${[l.understood && `Understood: ${l.understood}`, l.struggled && `Struggled: ${l.struggled}`, l.review && `Review: ${l.review}`].filter(Boolean).map(safe).join(' · ')}</span></div></div>`).join('')}${hard.length ? `<label class="check-field"><input type="checkbox" id="jrSpaced" ${state.settings.spacedReview !== false ? 'checked' : ''}> Schedule 20-minute reviews of ${hard.map((l) => `"${safe(l.review || l.struggled)}"`).join(', ')} in 1, 3 and 7 days</label>` : ''}` : ''}${p.followUps.length ? `<h3 class="jr-head">Follow-ups</h3><p style="font-size:14.5px;color:#b9b2ac;line-height:1.6">${p.followUps.map(safe).join('<br>')}</p>` : ''}`,
      `<button class="secondary-button" data-action="close-modal">Discard</button><button class="primary-button" data-action="journal-register">Register this update</button>`));
  }
  function saveJournalNote() {
    const text = ($('#journalText')?.value || '').trim(), date = $('#journalDate')?.value || isoDay();
    if (!text) return $('#journalText') ? fieldError('journalText', 'Write something first.') : toast('Write something first');
    state.journals = state.journals || [];
    state.journals.unshift({ id: uid(), date, text, summary: 'Saved as a note (not processed).', sessionIds: [], taskIds: [], changes: [], followUps: [], provider: 'none', createdAt: new Date().toISOString() });
    state.journalDraft = ''; state.journalDate = ''; persist(); renderPage(); toast('Saved as a note', 'You can process a day later by pasting it again.');
  }
  // How many records a journal entry created or changed (removing it takes them all back).
  const journalRecords = (e) => ['sessionIds', 'taskIds', 'planIds', 'scheduleChangeIds', 'changes'].reduce((n, k) => n + (e[k] || []).length, 0);
  function confirmUndoJournal(id) {
    const entry = (state.journals || []).find((j) => j.id === id); if (!entry) return;
    const n = journalRecords(entry);
    if (n <= 1) return undoJournal(id);
    confirmAction('Remove this update?', `It added or changed ${n} records (${[['sessionIds', 'activity', 'activities'], ['taskIds', 'task', 'tasks'], ['planIds', 'plan', 'plans'], ['scheduleChangeIds', 'cancellation', 'cancellations'], ['changes', 'correction', 'corrections']].map(([k, one, many]) => (entry[k] || []).length ? `${(entry[k] || []).length} ${(entry[k] || []).length === 1 ? one : many}` : '').filter(Boolean).join(', ')}). Removing it takes all of them back; you can redo it right after.`, 'Remove', () => undoJournal(id));
  }
  function undoJournal(id) {
    const entry = (state.journals || []).find((j) => j.id === id); if (!entry) return;
    withUndo('Undone', 'What it added is gone and anything it changed is back.', () => removeJournal(entry), { label: 'Redo' });
  }
  function removeJournal(entry) {
    const id = entry.id;
    state.sessions = state.sessions.filter((s) => !(entry.sessionIds || []).includes(s.id));
    state.tasks = state.tasks.filter((t) => !(entry.taskIds || []).includes(t.id));
    state.plans = state.plans.filter((p) => !(entry.planIds || []).includes(p.id));
    state.scheduleChanges = (state.scheduleChanges || []).filter((c) => !(entry.scheduleChangeIds || []).includes(c.id));
    for (const change of [...(entry.changes || [])].reverse()) {
      if (change.planRemoved) { if (!state.plans.some((x) => x.id === change.planRemoved.id)) state.plans.push(change.planRemoved); continue; }
      if (change.removed) { if (!state.sessions.some((s) => s.id === change.id)) state.sessions.unshift(change.removed); }
      else { const s = state.sessions.find((x) => x.id === change.id); if (s) Object.assign(s, change.before); }
    }
    if (state.profile?.facts) state.profile.facts = state.profile.facts.filter((f) => !(entry.profileIds || []).includes(f.id));
    if ((entry.addedCategories || []).length) state.settings.categories = cats().filter((c) => !entry.addedCategories.includes(c));
    state.subjects = state.subjects.filter((x) => !(entry.subjectIdsAdded || []).includes(x.id));
    state.goals = state.goals.filter((g) => !(entry.goalIds || []).includes(g.id));
    for (const c of [...(entry.taskChanges || [])].reverse()) { const t = state.tasks.find((x) => x.id === c.id); if (t) Object.assign(t, c.before); }
    state.journals = state.journals.filter((j) => j.id !== id);
    audit('Day journal entry removed', entry.date, id);
  }
  // A day picked in the journal is only kept until the next update is registered (or until midnight).
  // You always speak today; the AI puts each thing on the day it is about (no day picker).
  function journalDay() { return isoDay(); }
  function rememberJournalDay(date) { state.journalDate = date === isoDay() ? '' : date; state.journalDatePickedOn = isoDay(); }
  function journalSchedulePanel(date) {
    const sched = daySchedule(date);
    return `${cardTitle('That day', fmtDate(`${date}T12:00:00`, { weekday: 'long', month: 'long', day: 'numeric' }))}<div class="schedule-list">${sched.length ? scheduleRows(sched) : '<div class="empty-state">Nothing scheduled or logged for this day.</div>'}</div>`;
  }
  // The "tell me" box: voice + text + process. Home and Day Journal show the same one.
  function journalComposer(date, { home = false } = {}) {
    const ok = llmConfigured(), q = openQuestion();
    const sameDay = (state.journals || []).filter((j) => j.date === date && j.provider !== 'none').length;
    const hint = sameDay ? `${sameDay} update${sameDay === 1 ? '' : 's'} for this day so far. Say only what is new, or correct something.` : 'What you did, what you will do and when, what is due.';
    return `${cardTitle(home ? 'Tell me' : 'What happened?', hint, ok ? '' : '<span class="risk-tag">No AI</span>')}
        ${q ? `<div class="pending-q"><span>Waiting for a time:</span> <strong>${safe(q.title)}</strong> (${safe(core.dayWord(q.date))}). Say "at 5" or type it. <button class="text-button" data-action="skip-question">Skip</button></div>` : ''}
        <div class="voice-bar" id="voiceBar">${voiceBarHtml()}</div>
        <div class="field"><textarea id="journalText" aria-label="Your words" style="min-height:${home ? 109 : 247}px" placeholder="${q ? 'at 5' : 'e.g. Studied operating systems from 2 to 4; understood round robin but not MLFQ. Gym tomorrow at 6. Networks lab report due Thursday.'}">${safe(state.journalDraft || '')}</textarea></div>
        <div class="composer-actions"><button class="primary-button" id="journalProcess" data-action="journal-process" ${journalBusy ? 'disabled' : ''}>${journalBusy ? (state.settings.llmProvider === 'ollama' ? 'Reading (local AI)...' : 'Reading...') : home ? 'Add to my day' : 'Process my day'}</button><button class="secondary-button" id="journalCancel" data-action="journal-cancel" ${journalBusy ? '' : 'hidden'}>Cancel</button>${home ? '' : '<button class="secondary-button" data-action="journal-note">Save as note only</button>'}</div>
        ${ok ? '' : `<p class="muted-line">${safe(llmProblem())} <button class="text-button" data-action="ai-setup">Open AI setup</button></p>`}`;
  }
  // "Right now I feel": one tap, kept 12 hours, given to the AI as context and added to today's check-in.
  const FEEL_NOW = [['great', 'Great', 5, []], ['good', 'Good', 4, ['happy']], ['okay', 'Okay', 3, []], ['tired', 'Tired', 0, ['tired']], ['stressed', 'Stressed', 0, ['stressed']], ['anxious', 'Anxious', 0, ['anxious']], ['low', 'Low', 2, ['sad']], ['overwhelmed', 'Overwhelmed', 0, ['overwhelmed']]];
  const feelingNow = () => { const f = state.feelingNow; return f && Date.now() - new Date(f.at).getTime() < 12 * 3600e3 ? f : null; };
  function renderAboutMe() {
    const now = feelingNow(), facts = state.profile?.facts || [];
    return `<div class="page-grid wb-grid"><div class="panel-card">${cardTitle('Right now I feel…', now ? `You said "${safe(now.label)}" ${safe(core.dayWord(isoDay(new Date(now.at))))} at ${C.hhmm(new Date(now.at))}. The AI takes it into account for 12 hours.` : 'One tap. The AI takes it into account for the next 12 hours.')}
        <div class="feel-now">${FEEL_NOW.map(([id, label]) => `<button type="button" class="wb-emo" data-feel-now="${id}" aria-pressed="${now?.id === id}">${label}</button>`).join('')}${now ? '<button type="button" class="text-button" data-feel-now="">Clear</button>' : ''}</div>
        ${cardTitle('Tell me about yourself', 'Who you are, what you do, what you are responsible for. The AI reads it and asks before saving anything.')}
        <div class="field"><textarea id="aboutText" rows="5" aria-label="About you" placeholder="e.g. I am the president of the Computer Science Club. I am in charge of the web page and mobile app of the city hackathon…">${safe(state.aboutDraft || '')}</textarea></div>
        <div class="composer-actions"><button class="primary-button" data-action="about-process" ${journalBusy ? 'disabled' : ''}>${journalBusy ? 'Reading…' : 'Read it'}</button></div></div>
      <div class="panel-card">${cardTitle('What the AI knows about you', `${facts.length} thing${facts.length === 1 ? '' : 's'}`)}${facts.map((f) => `<div class="list-row"><div class="list-main"><strong>${safe(f.text)}</strong><span>${safe(f.kind || 'other')} · ${fmtDate(f.createdAt, { month: 'short', day: 'numeric' })}</span></div><button class="text-button" data-remove-fact="${f.id}" aria-label="Forget: ${safe(f.text)}">Forget</button></div>`).join('') || '<div class="empty-state">Nothing yet.</div>'}
        <div style="display:flex;gap:10.5px;margin-top:13px"><input id="newFact" maxlength="200" placeholder="Add one by hand, e.g. I work at a café on weekends" aria-label="Something about you"><button class="secondary-button small-button" data-action="add-fact">Add</button></div></div></div>`;
  }
  // Well-being: the daily check-in, the private Reflect conversation and the patterns over time, in their own page.
  function wbNote() {
    if (state.settings.wbNoteSeen) return '';
    return `<div class="notice-line" id="wbNote" role="region" aria-label="About Well-being"><span><strong>Before you start.</strong> This page is a private space, not medical advice, therapy or a diagnosis. What you write stays on this computer (only the local AI reads Reflect, never a cloud AI). It is optional: you can turn it off in Settings > Modules.</span> <button class="text-button" data-action="open-support">Support options</button> <button class="secondary-button small-button" data-action="wb-note-ok">Got it</button></div>`;
  }
  function renderWellbeing() {
    return wbNote() + renderWellbeingBody();
  }
  function renderWellbeingBody() {
    const tab = ['patterns', 'about'].includes(state.wbTab) ? state.wbTab : 'reflect';
    if (tab === 'about') return `${heading('Well-being', 'Who you are and how you are right now: the AI uses this to understand you. Only on this computer, and sent to a cloud AI only if you use one for the journal.', '')}${journalTabs(WB_TABS, tab, 'Well-being')}${renderAboutMe()}`;
    const sub = tab === 'patterns' ? 'How your mood, stress, sleep and days connect over time. Only your own check-ins count.' : 'A daily check-in and a private space to talk through your days and feelings. Only the AI on this computer reads it.';
    return `${heading('Well-being', sub, '')}${journalTabs(WB_TABS, tab, 'Well-being')}${tab === 'patterns' ? renderPatterns() : renderReflect(isoDay())}`;
  }
  function renderJournal() {
    const date = journalDay(), tab = state.journalTab === 'days' ? 'days' : 'log';
    if (tab !== 'log') {
      const sub = { reflect: 'A private space to talk through your days and feelings, and a daily check-in. Stays on this computer.', days: 'Every day you wrote about, checked in on or reflected on.', patterns: 'How your mood, stress, sleep and days connect over time.' }[tab] || '';
      return `${heading('Day Journal', sub, '')}${journalTabs()}${renderPastDays()}`;
    }
    const entries = (state.journals || []).slice(0, 15).map((j) => `<div class="list-row" style="align-items:flex-start"><div class="date-box"><b>${new Date(`${j.date}T12:00:00`).getDate()}</b><span>${new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(`${j.date}T12:00:00`))}</span></div><div class="list-main"><strong>${safe(j.summary || 'Journal entry')}</strong><span>${C.hhmm(new Date(j.createdAt))} · ${safe(j.provider || '')}${j.mood ? ` · ${safe(j.mood)}` : ''}${j.sleepHours ? ` · ${j.sleepHours} h sleep` : ''}</span>${j.text ? `<details class="said"><summary>What you said</summary><p>${safe(j.text).replace(/\n/g, '<br>')}</p></details>` : ''}</div><button class="text-button" data-journal-undo="${j.id}">Remove</button></div>`).join('') || '<div class="empty-state">Your processed updates will be listed here.</div>';
    return `${heading('Day Journal', 'Type or speak as often as you like. Each update only adds what is new, and you see it before anything is saved. Talk about any day ("yesterday", "this Friday"): each thing lands on the day you name.', '')}${journalTabs()}
      <div class="page-grid"><div class="panel-card">${journalComposer(date)}</div>
      ${date !== isoDay() ? `<div class="panel-card" id="journalSchedulePanel">${journalSchedulePanel(date)}</div>` : `<div class="panel-card">${cardTitle('Previous updates', 'Removing one removes what it created and puts back anything it changed.')}<div class="list-rows">${entries}</div></div>`}</div>
      ${date !== isoDay() ? `${section('Previous updates')}<div class="panel-card">${entries}</div>` : ''}`;
  }

  // ---- warm-up: the first local answer of the day waits ~60 s while Ollama loads the model; load it early instead
  let lastWarm = 0;
  function warmModel() {
    const s = state.settings;
    if (s.llmProvider !== 'ollama' || !s.ollamaEnabled || !s.ollamaModel || !window.studyflow?.warmLocalAI || Date.now() - lastWarm < 10 * 60000) return;
    lastWarm = Date.now();
    window.studyflow.warmLocalAI(s.ollamaUrl, s.ollamaModel, gpuUse()).catch(() => {});
  }

  // ---- morning brief, evening check-in, Sunday review: checked once a minute
  let lastRhythmMinute = '';
  function checkRhythm() {
    const now = new Date(), hm = C.hhmm(now), today = isoDay(now), s = state.settings;
    if (hm === lastRhythmMinute) return; lastRhythmMinute = hm;
    if (s.briefs !== false && !quietNow()) {
      const brief = s.briefTime || '08:00', checkin = s.checkinTime || '21:00';
      if (hm >= brief && toMin(hm) < toMin(brief) + 180 && s.lastBriefOn !== today) { s.lastBriefOn = today; persist(); sendBrief(); }
      if (hm >= checkin && toMin(hm) < toMin(checkin) + 120 && s.lastCheckinOn !== today) { s.lastCheckinOn = today; persist(); window.studyflow?.notify('How did today go?', 'Click here and tell me; the mic opens.', 'speak'); window.SFCats?.say('How did today go?'); }
    }
    if (s.weeklyReviewAuto !== false && now.getDay() === 0 && now.getHours() >= 17 && s.llmProvider === 'ollama' && llmConfigured() && !weeklyBusy) {
      const input = core.weeklyReviewInput(now);
      if (!(state.weeklyReviews || []).some((r) => r.from === input.from) && state.weeklyDraft?.from !== input.from && s.weeklyTriedOn !== today) { s.weeklyTriedOn = today; persist(); weeklyReview(true); }
    }
  }
  function sendBrief() {
    const today = isoDay(), rows = plansOn(today).filter((p) => /^\d{1,2}:\d{2}$/.test(p.time || '')).sort((a, b) => a.time.padStart(5, '0').localeCompare(b.time.padStart(5, '0')));
    const next = nextDeadline(), reviews = plansOn(today).filter((p) => p.source === 'spaced-review' && !p.done);
    const below = belowPass().map((s) => ({ s, g: core.gradeGap(s) })).sort((a, b) => (b.g.required || 0) - (a.g.required || 0))[0];
    const one = next && next.due <= addDays(today, 2) ? `${next.title} is due ${core.dayWord(next.due)}.` : below ? `${below.s.name}: ${below.g.text}.` : reviews.length ? `Review ${reviews[0].topic || reviews[0].title} (20 min).` : 'One focused block is enough.';
    const plan = rows.length ? rows.slice(0, 4).map((p) => `${p.time.padStart(5, '0')} ${p.title}`).join(', ') : 'No classes today.';
    window.studyflow?.notify('Good morning', `${plan}\n${one}`);
    window.SFCats?.say(one);
  }

  // ---- weekly review: the local AI drafts it, you review it like a journal update
  let weeklyBusy = false;
  async function weeklyReview(auto = false) {
    if (!llmConfigured()) return auto ? null : toast('Connect an AI first', llmProblem());
    if (weeklyBusy) return toast('Already writing it');
    const at = new Date(); if (at.getDay() !== 0 && !auto) at.setDate(at.getDate() - 1); // before Sunday, review the week so far
    const input = core.weeklyReviewInput(new Date());
    weeklyBusy = true; if (!auto) toast('Writing your weekly review...', 'The local AI takes a minute.');
    try {
      const raw = await callLLM({ prompt: core.weeklyReviewPrompt(input), schema: core.WEEKLY_SCHEMA, noFallback: auto, task: 'summary' });
      const data = JSON.parse(String(raw).match(/\{[\s\S]*\}/)?.[0] || raw);
      const blocks = (Array.isArray(data.blocks) ? data.blocks : []).map((b) => ({ title: String(b.title || 'Study').slice(0, 100), subjectId: core.findSubject(b.subject)?.id || '', date: /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : '', start: C.normTime(b.start), end: C.normTime(b.end), why: String(b.why || '').slice(0, 200) })).filter((b) => b.date && b.start && b.end > b.start && b.date > input.to).slice(0, 8);
      state.weeklyDraft = { id: uid(), from: input.from, to: input.to, summary: String(data.summary || '').slice(0, 900), wentWell: (data.wentWell || []).map(String).slice(0, 6), struggles: (data.struggles || []).map(String).slice(0, 6), slipped: (data.slipped || []).map(String).slice(0, 6), blocks, total: input.total, target: input.weeklyTarget };
      persist();
      if (auto) { window.studyflow?.notify('Your weekly review is ready', 'Open Reports to read it and accept next week\'s blocks.'); if (state.currentPage === 'Reports') renderPage(); }
      else openWeeklyDraft();
    } catch (error) { if (!auto) toast('Could not write the review', cleanError(error)); }
    finally { weeklyBusy = false; }
  }
  function openWeeklyDraft() {
    const d = state.weeklyDraft; if (!d) return;
    const list = (title, items) => items.length ? `<h3 class="jr-head">${title}</h3><p class="review-text">${items.map(safe).join('<br>')}</p>` : '';
    openModal(modalShell(`Week of ${fmtDate(`${d.from}T12:00:00`, { month: 'short', day: 'numeric' })}`, `${d.total} of ${d.target} h studied. Written by your local AI from your records; nothing is added until you confirm.`,
      `<p class="review-text">${safe(d.summary)}</p>${list('Went well', d.wentWell)}${list('Hard', d.struggles)}${list('Slipped', d.slipped)}
      <h3 class="jr-head">Next week's study blocks</h3>${d.blocks.map((b, i) => `<label class="check-field"><input type="checkbox" id="wkB${i}" checked> ${safe(fmtDate(`${b.date}T12:00:00`))} ${b.start}–${b.end} · ${safe(b.title)}${b.subjectId ? ` (${safe(nameForSubject(b.subjectId))})` : ''}${b.why ? ` <small style="opacity:.7">${safe(b.why)}</small>` : ''}</label>`).join('') || '<div class="empty-state">No blocks proposed.</div>'}`,
      `<button class="secondary-button" data-action="discard-weekly">Discard</button><button class="primary-button" data-action="accept-weekly">Save review and add blocks</button>`));
  }
  function acceptWeekly() {
    const d = state.weeklyDraft; if (!d) return closeModal();
    const planIds = [];
    d.blocks.forEach((b, i) => { if (!$(`#wkB${i}`)?.checked) return; const plan = { id: uid(), title: b.title, date: b.date, time: b.start, duration: Math.max(0.25, (toMin(b.end) - toMin(b.start)) / 60), category: 'Study', subjectId: b.subjectId, sub: `Study · weekly review${b.subjectId ? ` · ${nameForSubject(b.subjectId)}` : ''}`, color: subjectById(b.subjectId)?.color || '#a72d4c', source: 'weekly-review', reviewId: d.id }; state.plans.push(plan); planIds.push(plan.id); });
    state.weeklyReviews = [{ ...d, planIds, savedAt: new Date().toISOString() }, ...(state.weeklyReviews || [])].slice(0, 20);
    state.weeklyDraft = null; audit('Weekly review saved', `${d.from}: ${planIds.length} blocks added`, d.id); persist(); closeModal(); renderPage();
    toast('Weekly review saved', `${planIds.length} block${planIds.length === 1 ? '' : 's'} added to next week.`);
  }

  // ---- grade gap: free slots for study blocks before the next assessment
  function freeSlot(date, hours) {
    const busy = plansOn(date).filter((p) => /^\d{1,2}:\d{2}$/.test(p.time || '')).map((p) => [toMin(p.time.padStart(5, '0')), toMin(p.time.padStart(5, '0')) + (Number(p.duration) || 1) * 60]);
    const nowMin = date === isoDay() ? toMin(C.hhmm(new Date())) + 30 : 0;
    for (let m = Math.max(8 * 60, Math.ceil(nowMin / 30) * 30); m + hours * 60 <= 21 * 60; m += 30) if (!busy.some(([a, b]) => m < b + 15 && a < m + hours * 60 + 15)) return C.fromMin(m);
    return '';
  }
  function planGapBlocks(subjectId) {
    const s = subjectById(subjectId); if (!s) return;
    const g = core.gradeGap(s), hard = g.state !== 'needed' || g.required >= 7, count = hard ? 3 : 2, hours = hard ? 1.5 : 1;
    const last = g.next?.due ? addDays(g.next.due, -1) : addDays(isoDay(), 7), blocks = [];
    for (let d = addDays(isoDay(), 1); d <= last && blocks.length < count; d = addDays(d, 1)) {
      if (availableStudyHours(d) < hours) continue;
      const time = freeSlot(d, hours); if (time) blocks.push({ title: `${s.name}: study for ${g.next?.title || 'the remaining assessments'}`, date: d, time, duration: hours, category: 'Study', subjectId, sub: `Study · ${g.text}`, color: s.color, source: 'grade-gap' });
      d = addDays(d, 1); // leave a day between blocks
    }
    if (!blocks.length) return toast('No free time found', 'Your days before the next assessment are full or at the daily cap.');
    openModal(modalShell(`Study blocks for ${safe(s.name)}`, `${safe(g.text)}. Proposed in free time, at most one per day; nothing is added until you confirm.`, blocks.map((b, i) => `<label class="check-field"><input type="checkbox" id="gapB${i}" checked> ${safe(fmtDate(`${b.date}T12:00:00`))} ${b.time}–${addHours(b.time, b.duration)} · ${b.duration} h</label>`).join(''), `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="accept-gap" data-blocks="${encodeURIComponent(JSON.stringify(blocks))}">Add to my week</button>`));
  }

  // ---- drag to reschedule in Your Week
  let dragged = null;
  document.addEventListener('dragstart', (e) => { const el = e.target.closest?.('[data-drag-plan],[data-drag-task]'); if (!el) return; dragged = el.dataset.dragPlan ? { plan: el.dataset.dragPlan, from: el.dataset.dragFrom } : { task: el.dataset.dragTask }; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', 'studyflow'); } catch {} el.classList.add('dragging'); });
  document.addEventListener('dragend', (e) => { e.target.closest?.('.dragging')?.classList.remove('dragging'); $$('.drop-over').forEach((x) => x.classList.remove('drop-over')); });
  document.addEventListener('dragover', (e) => { const day = e.target.closest?.('[data-drop-day]'); if (!day || !dragged) return; e.preventDefault(); $$('.drop-over').forEach((x) => x !== day && x.classList.remove('drop-over')); day.classList.add('drop-over'); });
  document.addEventListener('drop', (e) => { const day = e.target.closest?.('[data-drop-day]'); if (!day || !dragged) return; e.preventDefault(); moveToDay(dragged, day.dataset.dropDay); dragged = null; });
  function moveToDay(item, date) {
    if (item.task) { const t = state.tasks.find((x) => x.id === item.task); if (!t) return; const old = t.due, oldAlerts = t.alerts, oldAlerted = t.alertedAt; t.due = date; if (old !== date) { t.alerts = {}; t.alertedAt = null; } audit('Task moved', `${t.title}: ${old || 'no date'} → ${date}`, t.id); persist(); renderPage(); return toast('Moved', `${t.title} is due ${core.dayWord(date)}.`, { action: { label: 'Undo', run: () => { t.due = old; t.alerts = oldAlerts; t.alertedAt = oldAlerted; persist(); renderPage(); } } }); }
    const p = state.plans.find((x) => x.id === item.plan); if (!p || item.from === date) return;
    if (p.recurrence === 'weekly') {
      // One occurrence of a repeating plan: skip it that day and add a one-off copy on the new day.
      const skip = { id: uid(), kind: 'cancel', planId: p.id, date: item.from, reason: 'moved' }, copy = { ...p, id: uid(), date, recurrence: null, weekday: null, repeatUntil: null, repeatCount: null, movedFrom: p.id };
      state.scheduleChanges = [...(state.scheduleChanges || []), skip]; state.plans.push(copy);
      audit('Plan moved', `${p.title}: ${item.from} → ${date}`, p.id); persist(); renderPage();
      return toast('Moved', `${p.title} → ${core.dayWord(date)} (this week only).`, { action: { label: 'Undo', run: () => { state.scheduleChanges = state.scheduleChanges.filter((c) => c.id !== skip.id); state.plans = state.plans.filter((x) => x.id !== copy.id); persist(); renderPage(); } } });
    }
    const old = p.date; p.date = date; audit('Plan moved', `${p.title}: ${old} → ${date}`, p.id); persist(); renderPage();
    toast('Moved', `${p.title} → ${core.dayWord(date)}.`, { action: { label: 'Undo', run: () => { p.date = old; persist(); renderPage(); } } });
  }

  // ---- asked once: start at sign-in?
  async function askStartupOnce() {
    if (!window.studyflow?.desktop || state.settings.startupAsked !== false) return;
    let installed = false; try { installed = await window.studyflow.isInstalled(); } catch {}
    if (!installed) return;
    openModal(modalShell('Open at sign-in?', 'StudyFlow can start hidden in the tray when you sign in, so the timer, the briefs and the voice shortcut are always ready.', '', `<button class="secondary-button" data-action="startup-no">Not now</button><button class="primary-button" data-action="startup-yes">Yes, start at sign-in</button>`));
  }
  async function setStartup(on) {
    state.settings.startup = on; state.settings.startupAsked = true; persist();
    if (window.studyflow?.desktop) { const r = await window.studyflow.setStartupResult(on); if (on && !r?.ok) toast('Saved', r?.reason || PT.startupNotSet); }
  }

  // ---- AI setup assistant: find Ollama, download a model with progress, or choose a cloud AI instead
  const MODEL_CHOICES = [
    { name: 'qwen2.5:7b', size: '4.7 GB', note: 'Best results in this app\'s own tests (Settings > Quick test). Needs about 6 GB of free memory, or a graphics card with 6 GB.' },
    { name: 'qwen2.5:3b', size: '1.9 GB', note: 'Faster and lighter (about 4 GB of memory). Not yet scored with this app: run the Quick test after downloading; expect more missed details in long or mixed-language days.' },
    { name: 'llama3.2:3b', size: '2.0 GB', note: 'Similar size. Not yet scored with this app; run the Quick test to compare.' },
    { name: 'qwen2.5:1.5b', size: '1.0 GB', note: 'For older computers. Not yet scored; expect mistakes and check each review carefully.' }
  ];
  let aiPull = null; // { id, model, completed, total, status }
  window.studyflow?.onPullProgress?.((p) => {
    if (!aiPull || p.requestId !== aiPull.id) return;
    Object.assign(aiPull, p);
    const pct = p.total ? Math.round(p.completed / p.total * 100) : 0;
    const bar = $('#pullBar span'), label = $('#pullLabel');
    if (bar) bar.style.width = `${pct}%`;
    if (label) label.textContent = `${p.status || 'Downloading'}${p.total ? ` · ${pct}% of ${(p.total / 1e9).toFixed(1)} GB` : ''}`;
  });
  async function openAISetup() {
    const s = state.settings, url = s.ollamaUrl || 'http://localhost:11434';
    openModal(modalShell('AI setup', 'Checking for the local AI…', '<p class="muted-line">One moment.</p>', '<button class="secondary-button" data-action="close-modal">Close</button>'));
    let st = { installed: false, running: false, models: [] };
    try { st = await window.studyflow.aiSetupStatus(url, s.ollamaModel || ''); } catch (error) { st.error = cleanError(error); }
    if (!$('#modalBackdrop') || $('#modalBackdrop').classList.contains('hidden')) return;
    const have = (m) => st.models.some((n) => n === m || n === `${m}:latest`);
    const local = !st.running
      ? `<div class="insight-box"><strong>${st.installed ? 'Ollama is installed but did not start' : 'The local AI (Ollama) is not installed'}</strong><p>${st.installed ? 'Turn on "Start Ollama with the app" in Settings, or start Ollama yourself, then press Check again.' : 'Ollama runs AI models on this computer, so your words never leave it. Install it from the official website (about 1 minute), then press Check again.'}</p></div>
        <div class="btn-row">${st.installed ? '' : `<a class="primary-button small-button" href="${PT.ollamaDownload}" target="_blank" rel="noopener">Get Ollama (ollama.com)</a>`}<button class="secondary-button small-button" data-action="ai-setup">Check again</button></div>`
      : `<p class="muted-line">Ollama ${safe(st.version || '')} is running. Pick a model; it downloads once and then works offline.</p>${MODEL_CHOICES.map((m) => `<div class="list-row"><div class="list-main"><strong>${safe(m.name)} · ${m.size}${s.ollamaModel === m.name && s.llmProvider === 'ollama' ? ' · in use' : ''}</strong><span>${safe(m.note)}</span></div>${have(m.name) ? `<button class="secondary-button small-button" data-ai-use="${safe(m.name)}">Use</button>` : `<button class="primary-button small-button" data-ai-pull="${safe(m.name)}" ${aiPull ? 'disabled' : ''}>Download</button>`}</div>`).join('')}
        ${aiPull ? `<div class="voice-progress" style="margin-top:13px"><div id="pullBar"><span style="width:${aiPull.total ? Math.round(aiPull.completed / aiPull.total * 100) : 0}%"></span></div><small id="pullLabel">Downloading ${safe(aiPull.model)}…</small></div><button class="secondary-button small-button" data-action="ai-pull-cancel">Cancel download</button>` : ''}
        ${st.models.length ? `<p class="muted-line">Installed: ${st.models.map(safe).join(', ')}</p>` : ''}`;
    openModal(modalShell('AI setup', 'The Day Journal and planning need an AI. A local one keeps everything on this computer.', `<h3 class="jr-head">Your computer</h3><div id="hwPanelDialog"></div><h3 class="jr-head">On this computer (private, offline)</h3>${local}
      <h3 class="jr-head">Or a cloud AI (needs your own API key)</h3><p class="muted-line">Your text is sent to the provider only when you press Process, after you agree. Gemini has a free tier; Claude needs a paid key.</p>
      <div class="btn-row"><button class="secondary-button small-button" data-ai-cloud="gemini">Use Gemini</button><button class="secondary-button small-button" data-ai-cloud="claude">Use Claude</button></div>`,
      '<button class="primary-button" data-action="close-modal">Done</button>'));
    window.SFHwPanel?.load('hwPanelDialog');
    // Focus starts on the first control of the dialog (not on its last button, "Done").
    [...$('#modal').querySelectorAll('button:not([disabled]),a[href]')].find((x) => !x.closest('.modal-head,.modal-actions'))?.focus();
  }
  async function pullModel(model) {
    if (aiPull) return;
    aiPull = { id: uid(), model, completed: 0, total: 0, status: 'Starting' };
    openAISetup();
    try {
      await window.studyflow.pullModel(state.settings.ollamaUrl || 'http://localhost:11434', model, aiPull.id);
      Object.assign(state.settings, { llmProvider: 'ollama', ollamaEnabled: true, ollamaModel: model });
      audit('AI model downloaded', model); persist();
      toast('AI model ready', `${model} is downloaded and in use.`);
    } catch (error) { toast(/cancelled/i.test(cleanError(error)) ? 'Download stopped' : 'Download failed', cleanError(error)); }
    aiPull = null;
    if (!$('#modalBackdrop').classList.contains('hidden') && $('#modal')?.innerText.includes('AI setup')) openAISetup();
    renderPage();
  }
  // Errors that point at the assistant get a button to open it.
  function aiErrorToast(title, error) { const text = cleanError(error); toast(title, text, /Open AI setup/.test(text) ? { action: { label: 'Open AI setup', run: openAISetup } } : {}); }

  // ---- deleting things: confirm first, then an Undo that restores every collection as it was
  function withUndo(title, detail, change, { label = 'Undo' } = {}) {
    const keys = ['subjects', 'sessions', 'tasks', 'plans', 'assessments', 'documents', 'goals', 'scheduleChanges', 'journals', 'wellbeing', 'reflections', 'profile', 'meetings', 'activeSessionId', 'currentPage', 'selectedSubjectId'];
    const before = structuredClone(Object.fromEntries(keys.map((k) => [k, state[k]])));
    change();
    audit(title, detail);
    persist(); renderPage();
    toast(title, detail, { action: { label, run: () => { Object.assign(state, before); audit(label === 'Redo' ? 'Redone' : 'Undone', title); persist(); renderPage(); toast(label === 'Redo' ? 'Redone' : 'Undone', label === 'Redo' ? 'The update is back.' : title); } } });
  }
  function linkedTo(id) {
    const on = (x) => x.subjectId === id || (x.subjectIds || []).includes(id);
    return { sessions: state.sessions.filter(on), tasks: state.tasks.filter(on), assessments: state.assessments.filter((a) => a.subjectId === id), plans: state.plans.filter((p) => p.subjectId === id), documents: state.documents.filter((d) => d.subjectId === id) };
  }
  function subjectDeleteModal(id) {
    const s = subjectById(id); if (!s) return;
    const l = linkedTo(id), n = (a, one, many) => `${a.length} ${a.length === 1 ? one : many}`;
    const any = Object.values(l).some((a) => a.length);
    openModal(modalShell(`Delete ${safe(s.name)}?`, any ? `Linked to it: ${[n(l.sessions, 'activity', 'activities'), n(l.tasks, 'task', 'tasks'), n(l.assessments, 'assessment', 'assessments'), n(l.plans, 'class or plan', 'classes or plans'), n(l.documents, 'document', 'documents')].join(', ')}.` : 'Nothing is linked to it.',
      `${any ? `<label class="check-field"><input type="radio" name="subjectDeleteMode" value="keep" checked> Keep those records, without the subject (activities stay in your history)</label><label class="check-field"><input type="radio" name="subjectDeleteMode" value="delete"> Delete them too (documents are only unlinked; files on disk are never touched)</label>` : ''}<p class="muted-line">To hide a subject but keep everything, use Archive instead. You can undo a delete right after.</p>`,
      `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button danger" data-action="confirm-subject-delete" data-id="${s.id}">Delete subject</button>`));
  }
  function deleteSubject(id, mode) {
    const s = subjectById(id); if (!s) return;
    withUndo('Subject deleted', s.name, () => {
      const l = linkedTo(id), drop = mode === 'delete';
      const unlink = (x) => { if (x.subjectId === id) x.subjectId = ''; if (Array.isArray(x.subjectIds)) x.subjectIds = x.subjectIds.filter((y) => y !== id); };
      if (drop) {
        const gone = new Set(l.sessions.filter((x) => core.sessionSubjectIds(x).length <= 1).map((x) => x.id));
        state.sessions = state.sessions.filter((x) => !gone.has(x.id));
        if (gone.has(state.activeSessionId)) state.activeSessionId = null;
        const tasks = new Set(l.tasks.map((x) => x.id)), plans = new Set(l.plans.map((x) => x.id));
        state.tasks = state.tasks.filter((x) => !tasks.has(x.id));
        state.assessments = state.assessments.filter((a) => a.subjectId !== id);
        state.plans = state.plans.filter((p) => !plans.has(p.id));
        state.scheduleChanges = (state.scheduleChanges || []).filter((c) => !plans.has(c.planId));
      } else { for (const a of state.assessments) if (a.subjectId === id) a.subjectId = ''; }
      for (const x of [...state.sessions, ...state.tasks, ...state.plans, ...state.documents]) unlink(x);
      for (const g of state.goals) if (g.metric?.subjectId === id) g.metric = { ...g.metric, subjectId: '' };
      state.subjects = state.subjects.filter((x) => x.id !== id);
      if (state.selectedSubjectId === id) { state.selectedSubjectId = null; state.currentPage = 'Your Subjects'; }
    });
  }
  function toggleArchive(id) {
    const s = subjectById(id); if (!s) return;
    withUndo(s.archived ? 'Subject restored' : 'Subject archived', s.name, () => { s.archived = !s.archived; });
  }
  // One editor for every plan: classes, commitments, study blocks. Weekly ones ask how far a change reaches.
  const isObjectivePlan = (p) => !!(p && (p.objectiveId || p.source === 'objective') && OBJ());
  // Applies a change of "every week" to the objective itself (time, hours, name), so plans and objective never disagree.
  function saveObjectivePlan(p, patch) {
    const o = OBJ(), subj = state.subjects.find((x) => x.id === (p.objectiveId || p.subjectId));
    if (!o || !subj || !subj.objective) return false;
    const upd = { time: /^\d{1,2}:\d{2}$/.test(patch.time || '') ? patch.time : subj.objective.time, hoursPerSession: patch.duration, name: patch.title };
    withUndo('Objective changed', subj.name, () => { const r = o.updateObjective(state, subj.id, upd, { today: isoDay() }); if (r && r.ok === false) toast('Not saved', r.error); });
    closeModal(); return true;
  }
  function planEditModal(id, date = '') {
    const p = state.plans.find((x) => x.id === id); if (!p) return;
    const weekly = p.recurrence === 'weekly', repeating = !!p.recurrence;
    // A weekly session of an objective follows the objective: "and later" and a different weekday would make the plan
    // drift from the objective's days, so those are only possible from the Objectives page.
    const ownedByObjective = weekly && isObjectivePlan(p);
    const scope = repeating ? `<div class="field full"><label for="planScope">Apply to</label><select id="planScope">${date ? `<option value="occurrence">Only ${safe(fmtDate(`${date}T12:00:00`))}</option>${ownedByObjective ? '' : `<option value="future">${safe(fmtDate(`${date}T12:00:00`))} and later</option>`}` : ''}<option value="all" ${date ? '' : 'selected'}>${ownedByObjective ? 'Every week (changes the objective)' : 'Every time'}</option></select></div>` : '';
    openModal(modalShell(`Edit ${safe(p.title)}`, repeating ? 'A repeating plan. Choose whether a change applies to one day, from a day on, or every week.' : 'A one-time plan.',
      `<div class="form-grid"><div class="field full"><label for="peTitle">Title</label><input id="peTitle" value="${safe(p.title)}"></div>
      <div class="field"><label for="peSubject">Subject</label><select id="peSubject">${subjectSelect(p.subjectId || '')}</select></div>
      <div class="field"><label for="peCategory">Category</label><select id="peCategory">${[...new Set([...cats(), p.category])].map((c) => `<option ${c === p.category ? 'selected' : ''}>${safe(c)}</option>`).join('')}</select></div>
      ${ownedByObjective ? '' : weekly ? `<div class="field"><label for="peWeekday">Weekday</label><select id="peWeekday">${WEEKDAYS.map((d, i) => `<option value="${i}" ${i === Number(p.weekday) ? 'selected' : ''}>${d}</option>`).join('')}</select></div>` : repeating ? '' : `<div class="field"><label for="peDate">Date</label><input id="peDate" type="date" value="${safe(p.date)}"></div>`}${repeating ? `<div class="field"><label for="peUntil">Repeats until</label><input id="peUntil" type="date" value="${safe(p.repeatUntil || '')}"></div>` : ''}
      <div class="field"><label for="peTime">Start</label><input id="peTime" type="time" value="${safe(/^\d{1,2}:\d{2}$/.test(p.time || '') ? p.time.padStart(5, '0') : '')}"></div>
      <div class="field"><label for="peDuration">Duration (hours)</label><input id="peDuration" type="number" min="0.25" max="24" step="0.25" value="${safe(p.duration ?? 1)}"></div>
      <div class="field full"><label for="peLocation">Place</label><input id="peLocation" value="${safe(p.location || '')}"></div>${scope}</div>`,
      `<button class="secondary-button danger" data-action="plan-delete" data-id="${p.id}" data-date="${safe(date)}">Delete…</button><button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="plan-save" data-id="${p.id}" data-date="${safe(date)}">Save</button>`));
  }
  function readPlanForm(p) {
    const time = $('#peTime').value, duration = Number($('#peDuration').value);
    if (!$('#peTitle').value.trim()) return { error: 'Add a title.' };
    if (!(duration > 0 && duration <= 24)) return { error: 'Duration must be between 15 minutes and 24 hours.' };
    const patch = { title: $('#peTitle').value.trim().slice(0, 120), subjectId: $('#peSubject').value, category: $('#peCategory').value, time: time || 'Flexible', duration, location: $('#peLocation').value.trim().slice(0, 200) };
    if (p.location !== patch.location || !p.sub) patch.sub = `${String(p.sub || patch.category).split(' · ')[0]}${patch.location ? ` · ${patch.location}` : ''}`;
    if (patch.subjectId !== (p.subjectId || '')) patch.color = subjectById(patch.subjectId)?.color || p.color;
    if (p.recurrence) { if (p.recurrence === 'weekly' && $('#peWeekday')) patch.weekday = Number($('#peWeekday').value); const until = $('#peUntil').value; if (until && until < p.date) return { error: 'The series cannot end before it starts.' }; patch.repeatUntil = until || null; }
    else { const d = $('#peDate').value; if (!d) return { error: 'Pick a date.' }; patch.date = d; }
    return { patch };
  }
  function applyPlanChange(id, date, opts, title) {
    const p = state.plans.find((x) => x.id === id); if (!p) return closeModal();
    const scope = $('#planScope')?.value || 'all';
    withUndo(title, `${p.title}${p.recurrence ? ` · ${scope === 'occurrence' ? `only ${date}` : scope === 'future' ? `from ${date}` : 'every time'}` : ''}`, () => {
      const r = C.changePlan({ plans: state.plans, scheduleChanges: state.scheduleChanges || [] }, id, { scope, date: date || null, newId: uid, ...opts });
      state.plans = r.plans; state.scheduleChanges = r.scheduleChanges;
    });
    closeModal();
  }

  // ---- first-run setup: name, term, grade scale, subjects, weekly timetable, optional calendar import.
  // Skippable at every step and re-runnable from Settings; it produces the same setup object as a setup file.
  const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  let wiz = null, wizSaved = null;
  document.addEventListener('click', (e) => { if (e.target.closest('[data-wiz-resume]') && wizSaved) { wiz = wizSaved; wizSaved = null; renderWizard(); } });
  let startupQueue = [];
  const needsOnboarding = () => !state.settings.onboarded && !state.subjects.length && !state.plans.length;
  // Runs the next first-launch step, but never over an open dialog or the tour.
  function runStartupQueue() {
    if (window.SFTour?.isOpen()) return;
    if (!$('#modalBackdrop').classList.contains('hidden')) return;
    const next = startupQueue.shift(); if (next) next();
  }
  function endOfSetup(then) { // after the wizard finished or was skipped: the tour, then whatever was waiting
    const after = () => { then?.(); setTimeout(runStartupQueue, 0); };
    if (window.SFTour && !window.SFTour.isSeen()) setTimeout(() => window.SFTour.start({ onDone: after }), 150); else after();
  }
  function openOnboarding() {
    const sc = core.gradeScale();
    wiz = { step: 0, name: state.settings.userName || '', term: { ...(state.settings.term || { start: isoDay(), end: addDays(isoDay(), 120) }) }, scale: sc.kind, pass: sc.pass, subjects: [{ name: '', color: PALETTE[state.subjects.length % PALETTE.length], target: 2 }], classes: [], ics: false, modules: window.SFModules ? window.SFModules.current(state.settings) : {} };
    renderWizard();
  }
  function readWizard() {
    if (!wiz) return;
    const v = (id) => document.getElementById(id)?.value ?? '';
    if (wiz.step === 0) wiz.name = v('wizName').trim().slice(0, 60);
    if (wiz.step === 1) { wiz.term = { start: v('wizStart'), end: v('wizEnd') }; wiz.scale = v('wizScale') || wiz.scale; wiz.pass = v('wizPass'); }
    if (wiz.step === 2) wiz.subjects = wiz.subjects.map((x, i) => ({ name: v(`wizSub${i}`).trim(), color: v(`wizCol${i}`) || x.color, target: Number(v(`wizTgt${i}`)) || 0 }));
    if (wiz.step === 3) wiz.classes = wiz.classes.map((x, i) => ({ subject: v(`wizCSub${i}`), weekday: Number(v(`wizCDay${i}`)), time: v(`wizCTime${i}`), hours: Number(v(`wizCHours${i}`)) || 1, location: v(`wizCRoom${i}`).trim() }));
    if (wiz.step === 4) wiz.modules = window.SFModules.readWizard((id) => document.getElementById(id)?.checked);
    if (wiz.step === 5) { wiz.ics = !!document.getElementById('wizIcs')?.checked; wiz.ai = !!document.getElementById('wizAi')?.checked; }
  }
  function renderWizard(error = '') {
    const steps = ['Welcome', 'Term and grades', 'Subjects', 'Weekly timetable', 'Modules', 'Finish'];
    const named = wiz.subjects.filter((x) => x.name);
    const body = [
      () => `<div class="wiz-hero" id="wizHero"></div><p class="wiz-lead">StudyFlow keeps your study time, timetable, deadlines and grades on this computer. A minute of setup makes Home and Your Week useful right away. Everything can be changed later.</p><div class="field"><label for="wizName">Your name (for the greeting; optional)</label><input id="wizName" value="${safe(wiz.name)}" maxlength="60" autocomplete="given-name"></div>`,
      () => `<div class="form-grid"><div class="field"><label for="wizStart">Term starts</label><input id="wizStart" type="date" value="${safe(wiz.term.start)}"></div><div class="field"><label for="wizEnd">Term ends</label><input id="wizEnd" type="date" value="${safe(wiz.term.end)}"></div><div class="field"><label for="wizScale">Grade scale</label><select id="wizScale">${Object.values(C.GRADE_SCALES).map((g) => `<option value="${g.kind}" ${wiz.scale === g.kind ? 'selected' : ''}>${safe(g.label)}</option>`).join('')}</select></div><div class="field"><label for="wizPass">Pass mark</label><input id="wizPass" value="${safe(wiz.pass)}"></div></div><p class="muted-line">Weekly classes repeat between these dates.</p>`,
      () => `${wiz.subjects.map((x, i) => `<div class="wiz-row wiz-subject"><input id="wizSub${i}" aria-label="Subject ${i + 1} name" maxlength="80" placeholder="Subject name" value="${safe(x.name)}"><input id="wizCol${i}" type="color" aria-label="Color" value="${safe(x.color)}"><label class="wiz-small">Study h/week <input id="wizTgt${i}" type="number" min="0" max="40" step="0.5" value="${safe(x.target)}" aria-label="Weekly study target in hours"></label><button class="icon-button" data-wiz="del-sub" data-i="${i}" aria-label="Remove subject ${i + 1}">×</button></div>`).join('')}<button class="text-button" data-wiz="add-sub">+ Another subject</button>`,
      () => named.length ? `${wiz.classes.map((x, i) => `<div class="wiz-row wiz-class"><select id="wizCSub${i}" aria-label="Class ${i + 1} subject">${named.map((n) => `<option ${n.name === x.subject ? 'selected' : ''}>${safe(n.name)}</option>`).join('')}</select><select id="wizCDay${i}" aria-label="Weekday">${WEEKDAYS.map((d, k) => `<option value="${k}" ${k === x.weekday ? 'selected' : ''}>${d}</option>`).join('')}</select><input id="wizCTime${i}" type="time" aria-label="Start time" value="${safe(x.time)}"><input id="wizCHours${i}" type="number" min="0.25" max="12" step="0.25" aria-label="Duration in hours" value="${safe(x.hours)}"><input id="wizCRoom${i}" aria-label="Room or place" placeholder="Room" value="${safe(x.location)}"><button class="icon-button" data-wiz="del-class" data-i="${i}" aria-label="Remove class ${i + 1}">×</button></div>`).join('') || '<p class="muted-line">No classes yet.</p>'}<button class="text-button" data-wiz="add-class">+ Add a class</button>` : '<p class="muted-line">Add at least one subject first, or skip this step.</p>',
      () => window.SFModules.wizardHtml(wiz.modules),
      () => `<p class="wiz-lead">${named.length} subject${named.length === 1 ? '' : 's'} and ${wiz.classes.length} weekly class${wiz.classes.length === 1 ? '' : 'es'} will be added.</p><label class="check-field"><input type="checkbox" id="wizIcs" ${wiz.ics ? 'checked' : ''}> Then import a calendar file (.ics) from my university or Google Calendar</label><label class="check-field"><input type="checkbox" id="wizAi" ${wiz.ai ? 'checked' : ''}> Then open the AI setup (optional: it opens after the tour, and nothing is turned on until you finish it)</label><p class="muted-line">Next: tell me about your day on Home, or start a timer in the bar at the bottom. AI and voice can be set up in Settings.</p>`
    ][wiz.step]();
    openModal(modalShell(`Set up · ${steps[wiz.step]}`, `Step ${wiz.step + 1} of ${steps.length}`, `${error ? `<p class="field-error" role="alert">${safe(error)}</p>` : ''}${body}`,
      `<button class="secondary-button" data-wiz="skip">Skip setup</button>${wiz.step ? '<button class="secondary-button" data-wiz="back">Back</button>' : ''}<button class="primary-button" data-wiz="${wiz.step === steps.length - 1 ? 'finish' : 'next'}">${wiz.step === steps.length - 1 ? 'Finish' : 'Next'}</button>`));
    mountHeroes();
  }
  function finishOnboarding() {
    const named = wiz.subjects.filter((x) => x.name).map((x) => ({ ...x, name: x.name.slice(0, 80) }));
    const setup = { studyflowSetup: 1, name: wiz.name, term: wiz.term, gradeScale: { kind: wiz.scale, pass: Number(wiz.pass) }, subjects: named, classes: wiz.classes };
    const r = C.setupRecords(setup, state);
    state.subjects.push(...r.subjects); state.plans.push(...r.plans);
    Object.assign(state.settings, r.settings, { onboarded: true, onboardingExplicit: true });
    const chosen = { ...(wiz.modules || {}) }; if (named.length) chosen.academic = true;
    if (window.SFModules) { state.settings.modules = { ...window.SFModules.current({ modules: chosen }) }; state.settings.modulesChosen = true; }
    const ics = wiz.ics, ai = !!wiz.ai && !llmConfigured(); wiz = null;
    audit('First-run setup', `${r.subjects.length} subjects, ${r.plans.length} weekly classes`);
    persist(); closeModal(); renderPage();
    toast('You are set up', `${r.subjects.length} subjects and ${r.plans.length} weekly classes added.${r.problems.length ? ` Skipped: ${r.problems[0]}` : ''}`);
    endOfSetup(() => { if (ics) importCalendar(); else if (ai) openAISetup(); });
  }
  document.addEventListener('click', (event) => {
    const b = event.target.closest('[data-wiz]'); if (!b || !wiz) return;
    const act = b.dataset.wiz;
    if (act === 'skip') {
      readWizard(); wizSaved = wiz; wiz = null;
      confirmAction('Skip setup?', 'Nothing you typed in the setup is saved, and StudyFlow stays empty. You can run it again from Settings > Your setup or from Home.', 'Yes, skip setup', () => { wizSaved = null; state.settings.onboarded = true; state.settings.onboardingExplicit = true; persist(); renderPage(); toast('Setup skipped', 'Run it again any time from Settings > Your setup.'); endOfSetup(); });
      const back = $('#modal .modal-actions .secondary-button'); if (back) { back.textContent = 'Go back to setup'; back.removeAttribute('data-action'); back.setAttribute('data-wiz-resume', ''); }
      return;
    }
    readWizard();
    if (act === 'add-sub') wiz.subjects.push({ name: '', color: PALETTE[(state.subjects.length + wiz.subjects.length) % PALETTE.length], target: 2 });
    if (act === 'del-sub') wiz.subjects.splice(Number(b.dataset.i), 1);
    if (act === 'add-class') { const last = wiz.classes.at(-1); wiz.classes.push({ subject: last?.subject || wiz.subjects.find((x) => x.name)?.name || '', weekday: last ? Math.min(6, last.weekday + 1) : 0, time: last?.time || '09:00', hours: last?.hours || 1.5, location: last?.location || '' }); }
    if (act === 'del-class') wiz.classes.splice(Number(b.dataset.i), 1);
    if (act === 'back') wiz.step = Math.max(0, wiz.step - 1);
    if (act === 'next') {
      if (wiz.step === 1) {
        if (!wiz.term.start || !wiz.term.end || wiz.term.end < wiz.term.start) return renderWizard('The term must end after it starts.');
        const max = C.GRADE_SCALES[wiz.scale].max, pass = wiz.scale === 'A-F' ? core.parseGrade(wiz.pass) : Number(wiz.pass);
        if (wiz.scale === 'A-F' && pass != null && !Number.isNaN(pass)) wiz.pass = pass;
        if (!(Number(wiz.pass) >= 0 && Number(wiz.pass) <= max)) return renderWizard(`The pass mark must be between 0 and ${max}.`);
      }
      if (wiz.step === 2) {
        const names = wiz.subjects.map((x) => x.name.toLowerCase()).filter(Boolean);
        if (new Set(names).size !== names.length) return renderWizard('Two subjects have the same name.');
        if (names.some((n) => state.subjects.some((x) => x.name.toLowerCase() === n))) return renderWizard('A subject with that name already exists.');
      }
      if (wiz.step === 3 && wiz.classes.some((c) => !c.time)) return renderWizard('Every class needs a start time.');
      wiz.step++;
    }
    if (act === 'finish') return finishOnboarding();
    renderWizard();
  });

  // ---- About: version, platform, license, privacy in plain words, where the data lives, third-party licenses
  let aboutInfo = null, aboutPaths = null;
  async function loadAbout() { try { aboutInfo = await window.studyflow?.about?.(); aboutPaths = await window.studyflow?.paths?.(); } catch {} const card = $('#aboutCard'); if (card) card.innerHTML = aboutHtml(); }
  function aboutHtml() {
    const a = aboutInfo || {};
    const row = (t, d) => `<div class="settings-row"><div><strong>${t}</strong><span>${d}</span></div></div>`;
    return row(`StudyFlow ${safe(a.version || '')}`, `Electron ${safe(a.electron || '?')} · Chromium ${safe(a.chrome || '?')} · ${safe(a.platform || '')}. ${PT.supported}`)
      + row('Updates', PT.updates)
      + row('Privacy', 'Your records, journal and keys stay on this computer. Nothing is sent anywhere unless you turn on a cloud AI (Gemini or Claude) with your own key and consent; then only what you submit is sent, and the consent screen lists exactly what. No telemetry, no accounts, no ads. ' + (state.settings.sttProvider === 'openai' && state.settings.sttConsent ? 'Voice: if you chose OpenAI voice typing, each recording is sent to OpenAI; otherwise it is transcribed on this computer.' : 'Voice is transcribed on this computer unless you turn on OpenAI voice typing in Settings.'))
      + (aboutPaths ? row('Where your data is', `${safe(aboutPaths.data)} (plus .bak and snapshots/), logs in ${safe(aboutPaths.logs)}`) : '')
      + `<div class="btn-row"><button class="secondary-button small-button" data-action="show-legal" data-which="license">License</button><button class="secondary-button small-button" data-action="show-legal" data-which="notices">Third-party licenses</button></div>`;
  }
  async function showLegal(which) {
    const text = (await window.studyflow?.legal?.(which)) || '';
    openModal(modalShell(which === 'notices' ? 'Third-party licenses' : 'License', which === 'notices' ? 'Software included in this app and its license terms.' : "StudyFlow", `<pre class="legal-text" tabindex="0">${safe(text)}</pre>`, '<button class="primary-button" data-action="close-modal">Close</button>'));
  }

  // ---- setup files (Settings > Import a setup file): preview first, then add, with Undo
  let pendingSetup = null;
  function importSetupFile() {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0]; if (!file) return;
      let setup; try { setup = JSON.parse(await file.text()); } catch (e) { return toast('Setup file could not be read', e.message); }
      previewSetup(setup);
    };
    input.click();
  }
  function previewSetup(setup) {
    const r = C.setupRecords(setup, state);
    if (!r.subjects.length && !r.plans.length && !r.goals.length && !r.updated.length && !r.categories.length && !Object.keys(r.settings).length) return toast('Nothing to add', r.problems[0] || 'Everything in this file is already here.');
    pendingSetup = r;
    const line = (n, what) => n ? `<li>${n} ${what}</li>` : '';
    openModal(modalShell('Add this setup?', 'Nothing you already have is changed or removed. You can undo this right after.', `<ul class="plain-list">${line(r.subjects.length, `new subject${r.subjects.length === 1 ? '' : 's'}: ${r.subjects.map((x) => safe(x.name)).join(', ')}`)}${line(r.plans.length, `weekly class${r.plans.length === 1 ? '' : 'es'}`)}${line(r.goals.length, `goal${r.goals.length === 1 ? '' : 's'}`)}${line(r.categories.length, `categor${r.categories.length === 1 ? 'y' : 'ies'}: ${r.categories.map(safe).join(', ')}`)}${line(r.updated.length, 'existing subjects get more other names (aliases)')}${r.settings.term ? `<li>Term ${safe(r.settings.term.start)} to ${safe(r.settings.term.end)}</li>` : ''}</ul>${r.problems.length ? `<div class="insight-box"><strong>Skipped</strong><p>${r.problems.map(safe).join('<br>')}</p></div>` : ''}`, `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="confirm-setup">Add to my data</button>`));
  }
  function applySetup(r) {
    if (!r) return;
    const before = { subjects: structuredClone(state.subjects), plans: structuredClone(state.plans), goals: structuredClone(state.goals), settings: structuredClone(state.settings) };
    state.subjects.push(...r.subjects);
    for (const u of r.updated) { const x = subjectById(u.id); if (x) x.aliases = u.aliases; }
    state.plans.push(...r.plans); state.goals.push(...r.goals);
    if (r.categories.length) state.settings.categories = [...cats(), ...r.categories];
    Object.assign(state.settings, r.settings);
    audit('Setup imported', `${r.subjects.length} subjects, ${r.plans.length} weekly classes, ${r.goals.length} goals`);
    persist(); renderPage();
    toast('Setup added', `${r.subjects.length} subjects, ${r.plans.length} weekly classes.`, { action: { label: 'Undo', run: () => { Object.assign(state, before); audit('Setup import undone', ''); persist(); renderPage(); } } });
  }

  function goalModal() {
    openModal(modalShell('Add a goal', 'Pick how it is measured; measured goals update themselves from your records.', `<div class="form-grid"><div class="field full"><label for="goalTitle">Goal</label><input id="goalTitle"></div>
      <div class="field"><label for="goalMetric">Measured by</label><select id="goalMetric"><option value="study-week">Study hours this week</option><option value="grade">A subject's grade</option><option value="subjects-passing">All subjects at the pass mark</option><option value="tasks-done">Tasks done</option><option value="manual">By hand (a percentage)</option></select></div>
      <div class="field"><label for="goalSubject">Subject (optional)</label><select id="goalSubject">${subjectSelect()}</select></div>
      <div class="field"><label for="goalAmount">Target number (hours or points, optional)</label><input id="goalAmount" type="number" min="0" step="0.5" placeholder="From the subject or Settings"></div>
      <div class="field"><label for="goalDue">Target date (optional)</label><input id="goalDue" type="date"></div></div>`, `<button class="secondary-button" data-action="close-modal">Cancel</button><button class="primary-button" data-action="save-goal">Save goal</button>`));
  }

  // New actions; the older ones stay in the main click handler above.
  document.addEventListener('click', async (event) => {
    const el = event.target.closest('[data-action],[data-quick-start],[data-review-done],[data-plan-gap],[data-remove-category],[data-remove-fact],[data-delete-goal],[data-add-assessment],[data-edit-plan],[data-edit-task],[data-subject-archive],[data-subject-delete],[data-ai-pull],[data-ai-use],[data-ai-cloud]');
    if (!el) return;
    if (el.dataset.quickStart) { createSession({ category: el.dataset.quickStart, activity: el.dataset.quickStart }); return; }
    if (el.dataset.reviewDone) { const p = state.plans.find((x) => x.id === el.dataset.reviewDone); if (p) { p.done = !p.done; audit(p.done ? 'Review done' : 'Review reopened', p.title, p.id); persist(); renderPage(); if (p.done) window.SFCats?.react('task'); } return; }
    if (el.dataset.planGap) { planGapBlocks(el.dataset.planGap); return; }
    if (el.dataset.aiPull) { pullModel(el.dataset.aiPull); return; }
    if (el.dataset.aiUse) { Object.assign(state.settings, { llmProvider: 'ollama', ollamaEnabled: true, ollamaModel: el.dataset.aiUse }); persist(); closeModal(); renderPage(); toast('AI model in use', el.dataset.aiUse); return; }
    if (el.dataset.aiCloud) { state.settings.llmProvider = el.dataset.aiCloud; persist(); closeModal(); setPage('Settings'); setTimeout(() => showInContent($('#cloudKey')), 50); $('#cloudKey')?.focus({ preventScroll: true }); toast(`${providerName()} chosen`, 'Paste your API key and allow remote processing.'); return; }
    if (el.dataset.editTask) { const t = state.tasks.find((x) => x.id === el.dataset.editTask); if (t) taskModal(t); return; }
    if (el.dataset.editPlan) { planEditModal(el.dataset.editPlan, el.dataset.date || ''); return; }
    if (el.dataset.subjectArchive) { toggleArchive(el.dataset.subjectArchive); return; }
    if (el.dataset.subjectDelete) { subjectDeleteModal(el.dataset.subjectDelete); return; }
    if (el.dataset.addAssessment) { assessmentModal({ subjectId: el.dataset.addAssessment }); return; }
    if (el.dataset.removeFact) { const f = (state.profile?.facts || []).find((x) => x.id === el.dataset.removeFact); if (f) withUndo('Forgotten', f.text, () => { state.profile.facts = state.profile.facts.filter((x) => x.id !== f.id); }); return; }
    if (el.dataset.removeCategory) { const c = el.dataset.removeCategory; if (cats().length <= 2) return toast('Keep at least two categories'); state.settings.categories = cats().filter((x) => x !== c); audit('Category removed', c); persist(); renderPage(); return; }
    if (el.dataset.deleteGoal) { const g = state.goals.find((x) => x.id === el.dataset.deleteGoal); if (!g) return; withUndo('Goal removed', g.title, () => { state.goals = state.goals.filter((x) => x.id !== g.id); }); return; }
    const action = el.dataset.action;
    if (action === 'add-category') { const v = ($('#newCategory')?.value || '').trim().slice(0, 40); if (!v) return; if (cats().some((c) => c.toLowerCase() === v.toLowerCase())) return toast('Already there', v); state.settings.categories = [...cats(), v]; audit('Category added', v); persist(); renderPage(); return; }
    if (action === 'skip-question') { const q = openQuestion(); if (q) answerQuestion(q, { skip: true }, ''); return; }
    if (action === 'weekly-review') { if (state.weeklyDraft) openWeeklyDraft(); else weeklyReview(false); return; }
    if (action === 'open-weekly-draft') { openWeeklyDraft(); return; }
    if (action === 'accept-weekly') { acceptWeekly(); return; }
    if (action === 'discard-weekly') { state.weeklyDraft = null; persist(); closeModal(); renderPage(); return; }
    if (action === 'accept-gap') { const blocks = JSON.parse(decodeURIComponent(el.dataset.blocks)); let n = 0; blocks.forEach((b, i) => { if ($(`#gapB${i}`)?.checked) { state.plans.push({ ...b, id: uid() }); n++; } }); audit('Study blocks added', `${n} for ${nameForSubject(blocks[0]?.subjectId)}`); persist(); closeModal(); renderPage(); toast('Added to your week', `${n} block${n === 1 ? '' : 's'}.`); return; }
    if (action === 'export-calendar') { exportFile(`studyflow-${isoDay()}.ics`, core.buildIcs(), 'text/calendar'); toast('Choose where to save the calendar', 'A save window opened. Then import it in Google Calendar, or subscribe to the live file shown in the Planner.'); return; }
    if (action === 'import-setup') { importSetupFile(); return; }
    if (action === 'show-legal') { showLegal(el.dataset.which); return; }
    if (action === 'confirm-ics') { confirmIcs(); return; }
    if (action === 'ai-setup') { openAISetup(); return; }
    if (action === 'enable-module') { const k = el.dataset.module; if (window.SFModules?.KEYS.includes(k)) { state.settings.modules = { ...window.SFModules.current(state.settings), [k]: true }; state.settings.modulesChosen = true; audit('Module on', k); persist(); renderPage(); toast('Module turned on', window.SFModules.MODULES.find((m) => m.key === k)?.label || k); } return; }
    if (action === 'wb-note-ok') { state.settings.wbNoteSeen = true; persist(); renderPage(); return; }
    if (action === 'open-support') { openSupportDialog(); return; }
    if (action === 'support-open-wellbeing') { closeModal(); setPage('Well-being'); return; }
    if (action === 'open-modules') { setPage('Settings'); setTimeout(() => showInContent($('#modulesCard')), 50); return; }
    if (action === 'hw-check') { window.SFHwPanel?.load('hwPanelSettings').then(refreshOllamaLive); return; }
    if (action === 'ai-pull-cancel') { if (aiPull) window.studyflow?.cancelLocalAI?.(aiPull.id); return; }
    if (action === 'confirm-subject-delete') { const mode = $('input[name="subjectDeleteMode"]:checked')?.value || 'keep'; closeModal(); deleteSubject(el.dataset.id, mode); return; }
    if (action === 'plan-save') { const p = state.plans.find((x) => x.id === el.dataset.id); if (!p) return closeModal(); const r = readPlanForm(p); if (r.error) return toast('Check the plan', r.error); if (p.recurrence === 'weekly' && isObjectivePlan(p) && ($('#planScope')?.value || 'all') === 'all' && saveObjectivePlan(p, r.patch)) return; applyPlanChange(p.id, el.dataset.date, { patch: r.patch }, 'Plan changed'); return; }
    if (action === 'plan-delete') { const p = state.plans.find((x) => x.id === el.dataset.id); if (!p) return closeModal(); const scope = $('#planScope')?.value || 'all', date = el.dataset.date;
      if (p.recurrence === 'weekly' && isObjectivePlan(p) && scope === 'all') { const subj = state.subjects.find((x) => x.id === (p.objectiveId || p.subjectId)); const days = ((subj && subj.objective && subj.objective.days) || []).filter((d) => d !== Number(p.weekday)); if (!days.length) return toast('Keep at least one day', 'To remove the whole objective, delete it on the Objectives page.'); return confirmAction('Remove this weekday?', `${p.title} will no longer happen on ${WEEKDAYS[Number(p.weekday)] || 'this day'}. Your other days stay.`, 'Remove', () => { withUndo('Objective changed', subj.name, () => { const r = OBJ().updateObjective(state, subj.id, { days }, { today: isoDay() }); if (r && r.ok === false) toast('Not saved', r.error); }); }); }
      const what = !p.recurrence ? `"${p.title}"` : scope === 'occurrence' ? `"${p.title}" on ${date}` : scope === 'future' ? `"${p.title}" from ${date} on` : `every "${p.title}"`; confirmAction('Delete this plan?', `Delete ${what}? You can undo this right after.`, 'Delete', () => { const r = C.changePlan({ plans: state.plans, scheduleChanges: state.scheduleChanges || [] }, p.id, { scope, date: date || null, remove: true, newId: uid }); withUndo('Plan deleted', what, () => { state.plans = r.plans; state.scheduleChanges = r.scheduleChanges; }); }); return; }
    if (action === 'open-onboarding') { openOnboarding(); return; }
    if (action === 'start-tour') { window.SFTour?.start(); return; }
    if (action === 'skip-onboarding') { confirmAction('Skip setup?', 'StudyFlow stays empty. You can run the setup again from Settings > Your setup.', 'Yes, skip setup', () => { state.settings.onboarded = true; state.settings.onboardingExplicit = true; persist(); renderPage(); endOfSetup(); }); return; }
    if (action === 'export-setup') { exportFile(`studyflow-setup-${isoDay()}.json`, JSON.stringify(C.exportSetup(state), null, 2)); toast('Choose where to save your setup', 'A save window opened; nothing is written until you pick a place. Subjects, classes, goals and term. No activity history or journal text is included.'); return; }
    if (action === 'confirm-setup') { applySetup(pendingSetup); pendingSetup = null; closeModal(); return; }
    if (action === 'startup-yes') { closeModal(); setStartup(true); return; }
    if (action === 'startup-no') { closeModal(); setStartup(false); return; }
  });


  // "studyflow --speak" (a desktop shortcut) or a click on the evening check-in opens the mic in the running app.
  async function speakNow() { if (voice.phase === 'recording' || journalBusy) return; if (voice.phase === 'checking') await voiceRefresh(); if (voice.phase === 'ready') voiceStart(); else voiceToggle(); }
  window.studyflow?.onSpeak?.(speakNow);

  // ---- the data file exists but cannot be used: explain, offer the safe ways out, and save nothing
  const BLOCKED_TEXT = {
    'newer-schema': ['This data was made by a newer version', 'Install the newer version of StudyFlow to open it. This version will not change the file.'],
    'unknown-schema': ['Your data is in a format this version does not know', 'The file was left exactly as it is. It may come from a different app or a damaged copy.'],
    damaged: ['Your data could not be read', 'Nothing has been overwritten.'],
    'keyring-locked': ['Your encrypted data is locked', 'The system keyring did not unlock the key. Unlock it, then press Try again. Nothing can be changed until then, so nothing is lost.'],
    'key-missing': ['The key for your encrypted data is missing', 'This happens on a new computer, after a keyring reset, or when the data folder was copied without its keys folder. Encrypted data only opens with its key, so restore a JSON backup instead.']
  };
  function blockedActions(info) {
    return [info.kind === 'keyring-locked' && window.studyflow?.retryKey && '<button class="primary-button" data-blocked="retry">Try again</button>', window.studyflow?.showDataFolder && '<button class="secondary-button" data-blocked="folder">Show the data file</button>', window.studyflow?.quit && '<button class="secondary-button" data-blocked="quit">Quit</button>'].filter(Boolean).join('');
  }
  function renderBlocked(info = blocked) {
    let screen = $('#blockingScreen');
    if (!screen) { screen = document.createElement('div'); screen.id = 'blockingScreen'; screen.className = 'blocking-screen'; screen.setAttribute('role', 'alertdialog'); screen.setAttribute('aria-modal', 'true'); screen.setAttribute('aria-labelledby', 'blockingTitle'); document.body.append(screen); }
    const [title, advice] = BLOCKED_TEXT[info.kind] || BLOCKED_TEXT.damaged;
    screen.innerHTML = `<div class="blocking-card"><h1 id="blockingTitle">${safe(title)}</h1><p>${safe(advice)}</p><p class="blocking-detail">${safe(info.message || '')}</p>${info.dataFile ? `<p class="blocking-detail">Data file: ${safe(info.dataFile)}</p>` : ''}<div class="blocking-extra">${blockedExtra(info)}</div><div class="btn-row">${blockedActions(info)}</div></div>`;
    $('.app-shell')?.setAttribute('inert', ''); $('.app-shell')?.setAttribute('aria-hidden', 'true');
    screen.querySelector('button')?.focus();
  }
  // The ways out when the file cannot be used. A newer-version file only offers Quit: the fix is the newer app.
  const fmtWhen = (iso) => { try { return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)); } catch { return iso; } };
  function blockedExtra(info) {
    if (info.kind === 'newer-schema') return '';
    const o = info.options || { snapshots: [], kept: [] };
    const snaps = o.snapshots.slice(0, 8).map((x) => `<div class="list-row"><div class="list-main"><strong>${safe(x.name)}</strong><span>${safe(fmtWhen(x.modifiedAt))} · ${x.readable ? `${x.subjects} subjects, ${x.sessions} activities` : safe(x.reason)}</span></div>${x.readable ? `<button class="secondary-button small-button" data-blocked="snapshot" data-name="${safe(x.name)}">Restore this snapshot</button>` : ''}</div>`).join('');
    const kept = o.kept.length ? `<p class="blocking-detail">Kept for inspection (never deleted): ${o.kept.slice(0, 4).map(safe).join(', ')}${o.kept.length > 4 ? ` and ${o.kept.length - 4} more` : ''}</p>` : '';
    return `${snaps ? `<h2 class="section-title" style="margin:18px 0 5px">Daily snapshots</h2>${snaps}` : '<p class="blocking-detail">No snapshots were found next to the data file.</p>'}${kept}
      <div class="btn-row"><button class="primary-button" data-blocked="backup">Restore a backup file…</button><button class="secondary-button" data-blocked="empty">${info.kind === 'key-missing' || info.kind === 'keyring-locked' ? 'Start empty, keep the encrypted file' : 'Start empty, keep the damaged files'}</button></div>`;
  }
  async function blockedAction(kind, el) {
    try {
      if (kind === 'folder') return window.studyflow?.showDataFolder?.();
      if (kind === 'quit') return window.studyflow?.quit?.();
      if (kind === 'retry') { if (await window.studyflow.retryKey()) return location.reload(); return toast('Still locked', PT.unlockKey); }
      if (kind === 'snapshot') { await window.studyflow.restoreSnapshot(el.dataset.name); return location.reload(); }
      if (kind === 'empty') {
        return confirmAction('Start with empty data?', 'The unreadable files are renamed and kept in the data folder; nothing is deleted.', 'Start empty', async () => { try { await window.studyflow.startEmpty(); location.reload(); } catch (error) { toast('That did not work', cleanError(error)); } });
      }
      if (kind === 'backup') {
        const data = await pickBackupFile(); if (!data) return;
        await window.studyflow.replaceData(data); return location.reload();
      }
    } catch (error) { toast('That did not work', cleanError(error)); }
  }
  document.addEventListener('click', (event) => { const b = event.target.closest('[data-blocked]'); if (b) blockedAction(b.dataset.blocked, b); });
  // Reads a JSON backup chosen by the person; resolves to the data or null (and explains why).
  function pickBackupFile() {
    return new Promise((resolve) => {
      const input = document.createElement('input'); input.type = 'file'; input.accept = '.json,application/json';
      input.onchange = async () => {
        const file = input.files?.[0]; if (!file) return resolve(null);
        try { const data = JSON.parse(await file.text()); const problem = backupProblem(data); if (problem) throw new Error(problem); resolve(data); }
        catch (e) { toast('Backup could not be used', e.message); resolve(null); }
      };
      input.click();
    });
  }
  // A backup must have the right format, the two core lists, and every list must hold proper records.
  function backupProblem(data) {
    if (!data || typeof data !== 'object' || data.schema !== 1) return 'This file is not a StudyFlow backup (or it was made by a newer version).';
    if (!Array.isArray(data.subjects) || !Array.isArray(data.sessions)) return 'This backup has no subjects or activities list.';
    const v = C.validateState(data);
    return v.ok ? '' : `This backup is damaged: ${v.problems.slice(0, 4).join(' ')}${v.problems.length > 4 ? ` (${v.problems.length - 4} more problems)` : ''} Nothing was changed.`;
  }

  // ===== Reflect and well-being (the Well-being page). Logic in wellbeing.js; reflections only ever go to the LOCAL AI.
  const W = window.SFWellbeing;
  let reflectBusy = false, reflectSuggestions = [], wbQuery = '';
  const JOURNAL_TABS = [['log', 'Log my day'], ['days', 'Past days']];
  const WB_TABS = [['reflect', 'Check-in & Reflect'], ['about', 'About me'], ['patterns', 'Patterns']];
  function journalTabs(list = JOURNAL_TABS, tab = JOURNAL_TABS.some(([id]) => id === state.journalTab) ? state.journalTab : 'log', label = 'Day Journal') {
    return `<div class="journal-tabs" role="tablist" aria-label="${label}">${list.map(([id, label]) => `<button role="tab" id="wbtab-${id}" class="journal-tab${tab === id ? ' is-on' : ''}" aria-selected="${tab === id}" aria-controls="wbpanel" tabindex="${tab === id ? 0 : -1}" data-wb-tab="${id}">${label}</button>`).join('')}</div>`;
  }
  function checkinFor(date) { return (state.wellbeing || []).find((c) => c.date === date) || null; }
  function reflectionFor(date) { return (state.reflections || []).find((r) => r.date === date) || null; }
  // The local model only: reflections never leave this computer, whichever provider the journal uses.
  function localReady() { const s = state.settings; return !!(window.studyflow?.askLocalAI && s.ollamaEnabled !== false && s.ollamaModel && isLoopbackEndpoint(s.ollamaUrl || '')); }
  async function askLocalOnly({ system, prompt, schema }) {
    const s = state.settings;
    if (!localReady()) throw new Error('Reflections use only the local AI on this computer, and none is set up. Your words are saved privately.');
    return window.studyflow.askLocalAI(s.ollamaUrl.trim(), s.ollamaModel.trim(), prompt, schema, system, uid(), gpuUse());
  }
  const scaleButtons = (group, labels, value) => `<div class="wb-scale" role="group" aria-label="${group}">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="wb-step" data-wb-scale="${group}" data-value="${n}" aria-pressed="${value === n}" title="${labels[n]}"><b>${n}</b><span>${labels[n]}</span></button>`).join('')}</div>`;
  function checkinCard(date) {
    const c = checkinFor(date) || {};
    return `${cardTitle('Check-in', `How ${date === isoDay() ? 'today is' : 'that day was'}. Only you see it.`)}
      <div class="wb-form">
        <label class="wb-label">Mood</label>${scaleButtons('mood', W.MOOD_LABELS, c.mood || 0)}
        <label class="wb-label">Stress</label>${scaleButtons('stress', W.STRESS_LABELS, c.stress || 0)}
        <label class="wb-label">Energy</label>${scaleButtons('energy', W.ENERGY_LABELS, c.energy || 0)}
        <div class="field"><label for="wbSleep">Sleep last night (hours)</label><input id="wbSleep" type="number" min="0" max="16" step="0.5" value="${c.sleepHours || ''}"></div>
        <label class="wb-label">Feelings</label><div class="wb-emotions">${W.EMOTIONS.map((e) => `<button type="button" class="wb-emo${W.HARD.has(e) ? ' is-hard' : ''}" data-wb-emo="${e}" aria-pressed="${(c.emotions || []).includes(e)}">${e}</button>`).join('')}</div>
        <div class="field"><label for="wbNote">A line about it (optional)</label><textarea id="wbNote" rows="2" placeholder="What made today what it was?">${safe(c.note || '')}</textarea></div>
        <div class="composer-actions"><button class="primary-button" data-wb="save-checkin">Save check-in</button>${c.updatedAt ? `<span class="muted-line">Saved ${C.hhmm(new Date(c.updatedAt))}</span>` : ''}</div>
      </div>`;
  }
  // Support options are reachable even when the Well-being module is off: a small dialog, no diagnosis, region-neutral.
  function openSupportDialog() {
    const contact = String(state.settings.supportContact || '').trim();
    const wb = window.SFModules?.pageVisible(state.settings, 'Well-being');
    openModal(modalShell(safe(W.SUPPORT_TEXT.title), 'Support options. Nothing here is a diagnosis, and none of it leaves this computer.', `<div id="supportDialog"><ul class="support-list">${W.SUPPORT_TEXT.lines.map((l) => `<li>${safe(l)}</li>`).join('')}${contact ? `<li>Your support contact: <b>${safe(contact)}</b></li>` : ''}</ul><p class="muted-line">If you are in immediate danger, call your local emergency number now.</p></div>`, `${wb ? '<button class="secondary-button" data-action="support-open-wellbeing">Open Well-being</button>' : '<button class="secondary-button" data-action="enable-module" data-module="personal">Turn on Well-being</button>'}<button class="primary-button" data-action="close-modal" data-initial-focus>Close</button>`));
  }
  function supportPanel() {
    const contact = String(state.settings.supportContact || '').trim();
    return `<div class="support-panel" role="note"><strong>${safe(W.SUPPORT_TEXT.title)}</strong><ul>${W.SUPPORT_TEXT.lines.map((l) => `<li>${safe(l)}</li>`).join('')}${contact ? `<li>Your support contact: <b>${safe(contact)}</b></li>` : ''}</ul>${contact ? '' : '<button class="text-button" data-wb="support-contact">Add a person or number you trust (Settings)</button>'}</div>`;
  }
  function reflectCard(date) {
    const r = reflectionFor(date), msgs = r?.messages || [];
    const thread = msgs.map((m) => `<div class="wb-msg ${m.role === 'ai' ? 'is-ai' : 'is-me'}"><p>${safe(m.text).replace(/\n/g, '<br>')}</p><span>${C.hhmm(new Date(m.at))}${m.role === 'ai' ? ' · local AI' : m.private ? ' · private note' : ''}</span></div>`).join('');
    const sug = reflectSuggestions.filter((x) => x.date === date).map((x, i) => `<div class="wb-suggest"><span>${x.task.updateOf ? 'Update' : 'Add'} <b>${safe(C.KIND_LABEL[x.task.kind] || 'Task')}: ${safe(x.task.title)}</b>${x.task.due ? ` · ${safe(fmtDate(`${x.task.due}T12:00:00`, { weekday: 'short', month: 'short', day: 'numeric' }))}` : ''}${x.task.time ? ` ${safe(x.task.time)}` : ''}</span><button class="text-button" data-wb-task-add="${x.id}">${x.task.updateOf ? 'Update' : 'Add to my tasks'}</button><button class="text-button" data-wb-task-skip="${x.id}">Dismiss</button></div>`).join('');
    const ai = localReady() ? `Replies come from ${safe(state.settings.ollamaModel)} on this computer. Reflections are never sent to a cloud AI.` : 'No local AI is set up, so there is no reply: what you write is saved privately. Reflections never use a cloud AI.';
    return `${cardTitle('Reflect', 'Talk about your day, how you feel, or something that is hard to carry.', msgs.length ? '<button class="text-button" data-wb="reflect-delete">Delete this conversation…</button>' : '')}
      ${r?.crisis ? supportPanel() : ''}
      <div class="wb-thread" id="wbThread" aria-live="polite" tabindex="0" aria-label="Conversation">${thread || '<div class="empty-state">Nothing written for this day yet. There is no right way to start: what is on your mind?</div>'}${reflectBusy ? '<div class="wb-msg is-ai is-typing"><p>…</p></div>' : ''}</div>
      ${sug}
      <div class="voice-bar" id="voiceBar">${voiceBarHtml()}</div>
      <div class="field"><textarea id="reflectText" rows="4" aria-label="Your words" placeholder="Write freely. Nothing here is graded or shared.">${safe(state.reflectDraft || '')}</textarea></div>
      <div class="composer-actions"><button class="primary-button" data-wb="reflect-send" ${reflectBusy ? 'disabled' : ''}>${reflectBusy ? 'Listening…' : 'Send'}</button><button class="secondary-button" data-wb="reflect-note" ${reflectBusy ? 'disabled' : ''}>Save without a reply</button></div>
      <p class="muted-line">${ai}</p>`;
  }
  function renderReflect(date) { return `<div class="page-grid wb-grid"><div class="panel-card">${reflectCard(date)}</div><div class="panel-card">${checkinCard(date)}</div></div>`; }
  function moodDot(m) { return m ? `<span class="mood-dot mood-${m}" title="Mood: ${W.MOOD_LABELS[m]}">${m}</span>` : '<span class="mood-dot">·</span>'; }
  function renderPastDays() {
    const days = W.pastDays(state, { query: wbQuery, limit: 90 });
    const list = days.map((d) => {
      const c = d.checkin, r = d.reflection, mood = c?.mood || 0;
      const facts = [c?.mood ? `mood ${W.MOOD_LABELS[c.mood].toLowerCase()}` : '', c?.stress ? `stress ${W.STRESS_LABELS[c.stress].toLowerCase()}` : '', c?.sleepHours ? `${c.sleepHours} h sleep` : '', ...(c?.emotions || [])].filter(Boolean).join(' · ');
      return `<article class="day-card"><header>${moodDot(mood)}<div><strong>${safe(fmtDate(`${d.date}T12:00:00`, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}</strong>${facts ? `<span>${safe(facts)}</span>` : ''}</div></header>
        ${c?.note ? `<p class="day-note">${safe(c.note)}</p>` : ''}
        ${d.journals.map((j) => `<details class="day-entry"><summary><b>${C.hhmm(new Date(j.createdAt))}</b> ${safe(j.summary || 'Note')}</summary><p>${safe(j.text || '').replace(/\n/g, '<br>')}</p></details>`).join('')}
        ${r ? `<details class="day-entry is-reflection"><summary><b>Reflection</b> ${safe(r.summary || `${r.messages.length} messages`)}${r.themes?.length ? ` <small>${safe(r.themes.join(', '))}</small>` : ''}</summary>${r.messages.map((m) => `<p class="${m.role === 'ai' ? 'is-ai' : ''}"><b>${m.role === 'ai' ? 'Reply' : 'You'}:</b> ${safe(m.text).replace(/\n/g, '<br>')}</p>`).join('')}</details>` : ''}
      </article>`;
    }).join('');
    return `<div class="panel-card"><div class="field"><label for="wbSearch">Search your days</label><input id="wbSearch" type="search" value="${safe(wbQuery)}" placeholder="a word, a feeling, a subject…"></div></div>
      <div id="wbDays" class="day-list">${list || `<div class="panel-card empty-state">${wbQuery ? 'Nothing matches that search.' : 'Days you write about, check in on or reflect on will be listed here.'}</div>`}</div>`;
  }
  function moodChart(series) {
    const w = 640, h = 170, padX = 28, padY = 16, n = series.length, x = (i) => padX + (n <= 1 ? 0 : i * (w - padX * 2) / (n - 1)), y = (v) => h - padY - (v - 1) * (h - padY * 2) / 4;
    const line = (key) => { let d = '', pen = false; series.forEach((p, i) => { if (p[key]) { d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`; pen = true; } else pen = false; }); return d; };
    const dots = (key, cls) => series.map((p, i) => p[key] ? `<circle class="${cls}" cx="${x(i).toFixed(1)}" cy="${y(p[key]).toFixed(1)}" r="3.2"><title>${p.date}: ${key} ${p[key]}</title></circle>` : '').join('');
    const grid = [1, 2, 3, 4, 5].map((v) => `<line x1="${padX}" x2="${w - padX}" y1="${y(v)}" y2="${y(v)}" class="chart-grid"/><text x="4" y="${y(v) + 4}" class="chart-axis">${v}</text>`).join('');
    const ticks = series.map((p, i) => (i % Math.ceil(n / 6) === 0 || i === n - 1) ? `<text x="${x(i)}" y="${h - 1}" class="chart-axis" text-anchor="middle">${new Date(`${p.date}T12:00:00`).getDate()}</text>` : '').join('');
    return `<svg class="mood-chart" viewBox="0 0 ${w} ${h + 8}" role="img" aria-label="Mood and stress over the last ${n} days">${grid}<path d="${line('stress')}" class="line-stress"/><path d="${line('mood')}" class="line-mood"/>${dots('stress', 'dot-stress')}${dots('mood', 'dot-mood')}${ticks}</svg><div class="chart-legend"><span class="lg-mood">Mood</span><span class="lg-stress">Stress</span></div>`;
  }
  function studyHoursOn(date) { return state.sessions.filter((s) => s.startedAt && s.endedAt && isoDay(new Date(s.startedAt)) === date && isStudy(s)).reduce((n, s) => n + activeSeconds(s) / 3600, 0); }
  function exercisedOn(date) { return state.sessions.some((s) => s.startedAt && isoDay(new Date(s.startedAt)) === date && (/exercise|gym|sport|deporte/i.test(s.category || '') || /\b(gym|run|running|workout|swim|correr|gimnasio|nadar)\b/i.test(s.activity || ''))); }
  function renderPatterns() {
    const days = Number(state.wbRange) === 90 ? 90 : 30;
    const p = W.patterns(state, { days, studyHours: studyHoursOn, exercised: exercisedOn });
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return `<div class="panel-card">${cardTitle('Mood and stress', p.logged ? `${p.logged} of the last ${days} days have a mood${p.average ? ` · average ${p.average} / 5` : ''}` : 'Save a check-in or reflect to start seeing patterns.', `<select id="wbRange" aria-label="Range"><option value="30" ${days === 30 ? 'selected' : ''}>30 days</option><option value="90" ${days === 90 ? 'selected' : ''}>90 days</option></select>`)}${p.logged ? moodChart(p.series) : ''}</div>
      ${p.careNote ? `<div class="panel-card care-note"><strong>The last couple of weeks look heavy.</strong><p>Several low days in a row is worth taking seriously. Talking to someone (a friend, family, or your university's counseling service) can make it lighter, and a psychologist can help with what keeps coming back.</p>${supportPanel()}</div>` : ''}
      <div class="page-grid"><div class="panel-card">${cardTitle('What the records say', 'Simple comparisons from your own days; not a diagnosis.')}${p.insights.length ? `<ul class="insight-list">${p.insights.map((i) => `<li>${safe(i.text)}</li>`).join('')}</ul>` : '<div class="empty-state">Patterns appear after about a week of check-ins.</div>'}
        ${p.byWeekday.some((v) => v != null) ? `<div class="wd-bars">${p.byWeekday.map((v, i) => `<div><span style="height:${v ? (v / 5 * 64).toFixed(0) : 2}px" title="${v ?? 'no data'}"></span><small>${names[i]}</small></div>`).join('')}</div>` : ''}</div>
        <div class="panel-card">${cardTitle('Feelings you named', `Last ${days} days`)}${p.emotions.length ? `<div class="chip-list">${p.emotions.map((e) => `<span class="chip${e.hard ? ' is-hard' : ''}">${safe(e.name)} <b>${e.n}</b></span>`).join('')}</div>` : '<div class="empty-state">Pick feelings in the check-in, or reflect, to see them here.</div>'}</div></div>`;
  }
  function saveCheckin(date) {
    const pick = (g) => Number($(`[data-wb-scale="${g}"][aria-pressed="true"]`)?.dataset.value || 0);
    const raw = { mood: pick('mood'), stress: pick('stress'), energy: pick('energy'), sleepHours: $('#wbSleep')?.value, emotions: [...document.querySelectorAll('[data-wb-emo][aria-pressed="true"]')].map((b) => b.dataset.wbEmo), note: $('#wbNote')?.value || '' };
    const sleepBad = W.sleepProblem(raw.sleepHours); if (sleepBad) return fieldError('wbSleep', sleepBad);
    const before = structuredClone(state.wellbeing || []);
    state.wellbeing = W.mergeCheckin(state.wellbeing, raw, date, 'check-in');
    audit('Check-in saved', date); persist(); renderPage();
    toast('Check-in saved', W.crisisCheck(raw.note) ? 'If you are struggling right now, support options are one click away.' : '', { action: { label: 'Undo', run: () => { state.wellbeing = before; persist(); renderPage(); } } });
    if (W.crisisCheck(raw.note)) { openReflectWithSupport(date); }
  }
  function openReflectWithSupport(date) {
    if (window.SFModules && !window.SFModules.pageVisible(state.settings, 'Well-being')) return openSupportDialog();
    const r = ensureReflection(date); r.crisis = true; state.wbTab = 'reflect'; persist(); setPage('Well-being'); }
  function ensureReflection(date) {
    state.reflections = state.reflections || [];
    let r = reflectionFor(date);
    if (!r) { r = { id: uid(), date, messages: [], themes: [], emotions: [], mood: 0, summary: '', crisis: false, createdAt: new Date().toISOString() }; state.reflections.push(r); }
    return r;
  }
  async function reflectSend(withReply) {
    if (reflectBusy) return;
    const text = ($('#reflectText')?.value || '').trim(), date = $('#journalDate')?.value || journalDay();
    if (!text) return toast('Write something first');
    const r = ensureReflection(date), crisis = W.crisisCheck(text);
    if (crisis) r.crisis = true;
    r.messages.push({ role: 'me', text: text.slice(0, 8000), at: new Date().toISOString(), ...(withReply ? {} : { private: true }) });
    r.updatedAt = new Date().toISOString();
    // Feelings named in the words count for the day's patterns even without the AI.
    const named = W.emotionsInText(text);
    if (named.length) state.wellbeing = W.mergeCheckin(state.wellbeing, { emotions: named }, date, 'reflection');
    state.reflectDraft = ''; persist();
    if (!withReply || !localReady()) { if (withReply) toast('Saved privately', 'No local AI is set up, so there is no reply.'); renderPage(); return; }
    reflectBusy = true; renderPage(); $('#wbThread')?.scrollTo?.(0, 1e6);
    const thread = r.messages.slice(0, -1).map((m) => ({ role: m.role, text: m.text }));
    const deadlines = upcomingDeadlines(10).slice(0, 6).map((x) => `${x.label}: ${x.title}, ${x.due}${x.time ? ' ' + x.time : ''}`);
    const dayLog = state.sessions.filter((s) => s.startedAt && isoDay(new Date(s.startedAt)) === date).slice(0, 8).map((s) => `${C.hhmm(new Date(s.startedAt))} ${s.activity}`);
    try {
      const raw = await askLocalOnly({ system: W.reflectSystem(W.languageOf(text)), prompt: W.reflectPrompt(text, { date, thread, checkins: state.wellbeing, reflections: state.reflections, deadlines, dayLog, profile: (state.profile?.facts || []).map((f) => f.text), feelingNow: feelingNow()?.label || '' }), schema: W.REFLECT_SCHEMA });
      const a = W.parseReflection(raw, text);
      if (W.needsTranslation(text, a.reply)) { try { const fixed = JSON.parse(String(await askLocalOnly(W.translateRequest(a.reply, W.languageOf(text)))).match(/\{[\s\S]*\}/)?.[0] || '{}').reply; if (fixed && !W.needsTranslation(text, fixed)) a.reply = String(fixed).slice(0, 2000); } catch {} }
      const live = reflectionFor(date); if (!live) return; // deleted meanwhile
      if (a.concern) live.crisis = true; // the AI read danger in the words, even said indirectly
      else if (!live.crisis && W.lowReading(a)) { try { if (W.parseSafety(await askLocalOnly(W.safetyRequest(text)))) live.crisis = true; } catch {} }
      live.messages.push({ role: 'ai', text: a.reply, at: new Date().toISOString() });
      live.themes = [...new Set([...(live.themes || []), ...a.themes])].slice(0, 8);
      live.emotions = [...new Set([...(live.emotions || []), ...a.emotions])].slice(0, 8);
      if (a.mood) live.mood = a.mood;
      if (a.summary) live.summary = live.summary && live.messages.length > 2 ? `${live.summary} ${a.summary}`.slice(0, 400) : a.summary;
      if (a.emotions.length) state.wellbeing = W.mergeCheckin(state.wellbeing, { emotions: a.emotions }, date, 'reflection');
      // Deadlines mentioned while reflecting are offered, never added silently.
      if (a.tasks.length || /\b(exam|quiz|test|midterm|project|presentation|examen|prueba|parcial|proyecto|exposicion|deadline|due)\b/i.test(C.plain(text))) {
        const p = parseJournal(JSON.stringify({ summary: '', mood: '', energy: 0, sleepHours: 0, activities: [], classes: [], cancellations: [], holidays: [], scheduled: [], unscheduled: [], tasks: a.tasks, learning: [], corrections: [], followUps: [], questions: [] }), text, date);
        for (const task of p.tasks) if (!reflectSuggestions.some((x) => x.task.title === task.title && x.date === date)) reflectSuggestions.push({ id: uid(), date, task });
      }
      persist();
    } catch (error) { aiErrorToast('No reply this time', error); }
    finally { reflectBusy = false; renderPage(); setTimeout(() => $('#wbThread')?.scrollTo?.(0, 1e6), 30); }
  }
  function acceptSuggestion(id) {
    const s = reflectSuggestions.find((x) => x.id === id); if (!s) return;
    reflectSuggestions = reflectSuggestions.filter((x) => x.id !== id);
    const p = { summary: '', activities: [], classes: [], corrections: [], tasks: [s.task], cancellations: [], holidays: [], scheduled: [], learning: [], followUps: [] };
    const { entry } = commitJournal(s.date, `(from a reflection) ${s.task.title}`, p, { ...defaultPicks(p), spaced: false });
    entry.summary = `${s.task.updateOf ? 'Updated' : 'Added'} from a reflection: ${s.task.title}`; entry.provider = 'reflection'; persist(); renderPage();
    toast(s.task.updateOf ? 'Task updated' : 'Added to your tasks', s.task.title, { action: { label: 'Undo', run: () => undoJournal(entry.id) } });
  }
  function deleteReflection(date) {
    confirmAction('Delete this conversation?', 'Everything written in Reflect for this day is removed. The check-in stays. You can undo right after.', 'Delete', () => {
      withUndo('Conversation deleted', fmtDate(`${date}T12:00:00`, { month: 'short', day: 'numeric' }), () => { state.reflections = (state.reflections || []).filter((r) => r.date !== date); });
    });
  }
  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-feel-now],[data-wb],[data-wb-tab],[data-wb-scale],[data-wb-emo],[data-wb-open-day],[data-wb-task-add],[data-wb-task-skip]');
    if (!el) return;
    if (el.dataset.feelNow != null) {
      const f = FEEL_NOW.find(([id]) => id === el.dataset.feelNow);
      state.feelingNow = f ? { id: f[0], label: f[1], at: new Date().toISOString() } : null;
      if (f) state.wellbeing = W.mergeCheckin(state.wellbeing, { mood: f[2], emotions: f[3] }, isoDay(), 'feel-now');
      persist(); renderPage(); if (f) toast(`Noted: ${f[1].toLowerCase()}`, 'The AI will take it into account for the next 12 hours.'); return;
    }
    if (el.dataset.wbTab) { state.reflectDraft = $('#reflectText')?.value ?? state.reflectDraft; if (['reflect', 'patterns', 'about'].includes(el.dataset.wbTab)) state.wbTab = el.dataset.wbTab; else state.journalTab = el.dataset.wbTab; persist(); renderPage(); return; }
    if (el.dataset.wbScale) { const on = el.getAttribute('aria-pressed') === 'true'; document.querySelectorAll(`[data-wb-scale="${el.dataset.wbScale}"]`).forEach((b) => b.setAttribute('aria-pressed', 'false')); el.setAttribute('aria-pressed', String(!on)); return; }
    if (el.dataset.wbEmo) { el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true')); return; }
    if (el.dataset.wbOpenDay) { rememberJournalDay(el.dataset.wbOpenDay); state.journalTab = 'reflect'; persist(); renderPage(); return; }
    if (el.dataset.wbTaskAdd) { acceptSuggestion(el.dataset.wbTaskAdd); return; }
    if (el.dataset.wbTaskSkip) { reflectSuggestions = reflectSuggestions.filter((x) => x.id !== el.dataset.wbTaskSkip); renderPage(); return; }
    const date = $('#journalDate')?.value || journalDay();
    const action = el.dataset.wb;
    if (action === 'save-checkin') saveCheckin(date);
    else if (action === 'reflect-send') reflectSend(true);
    else if (action === 'reflect-note') reflectSend(false);
    else if (action === 'reflect-delete') deleteReflection(date);
    else if (action === 'support-contact') { setPage('Settings'); setTimeout(() => { showInContent($('#supportContact')); $('#supportContact')?.focus({ preventScroll: true }); }, 60); }
  });
  document.addEventListener('input', (event) => {
    if (event.target.id === 'reflectText') { state.reflectDraft = event.target.value; }
    if (event.target.id === 'aboutText') { state.aboutDraft = event.target.value; }
    if (event.target.id === 'wbSearch') { wbQuery = event.target.value; const box = $('#wbDays'); if (box) { const pos = event.target.selectionStart; renderPage(); const s = $('#wbSearch'); if (s) { s.focus(); s.setSelectionRange(pos, pos); } } }
  });
  document.addEventListener('change', (event) => {
    if (event.target.id === 'wbRange') { state.wbRange = Number(event.target.value); persist(); renderPage(); }
    if (event.target.id === 'reflectText') persist();
  });

  (async()=>{
    await load();
    if(blocked){try{blocked.options=await window.studyflow?.recoveryOptions?.();}catch{}renderBlocked();return;}
    pageStack=[state.currentPage||'Home'];pageStackIndex=0;
    if(window.studyflow?.desktop){if(state.settings.startupAsked!==false)window.studyflow.setStartup(state.settings.startup);beginWatch();if(state.recoveryNotice)window.studyflow.notify('Timer recovered',state.recoveryNotice);}
    await Promise.race([checkEncryption(), new Promise(r=>setTimeout(r,2500))]).catch(()=>{});
    persist();renderPage();
    
    applyAppearance();
    // One dialog at a time, in this order: setup wizard, tour, stale-timer recovery, open-at-sign-in. They queue behind the wizard.
    startupQueue=[];
    if(needsOnboarding())startupQueue.push(openOnboarding);
    if(staleTimer&&activeSession())startupQueue.push(()=>recoveryModal(staleTimer.lastSeen?new Date(staleTimer.lastSeen).getTime():Date.now()));
    startupQueue.push(askStartupOnce);
    runStartupQueue();
    voiceRefresh().catch(()=>{});warmModel();
    if(window.studyflow?.desktop)scanFolder(false);
    sendDeadlineAlerts();
    if(await window.studyflow?.launchedToSpeak?.())speakNow();
    window.SFApp = Object.assign(window.SFApp || {}, { ready: true });
    setInterval(tick,1000);setInterval(()=>{if(state.aiQueue.some(q=>q.status.startsWith('Queued')))processAIQueue(true);sendDeadlineAlerts();},60000);
  })();
})();

// Modules: which parts of StudyFlow are switched on. A new profile starts with Academic, Tasks and calendar, and Well-being on
// (Fitness, Career, Technical learning and Personal objectives are offered but off); the person can change it in setup or Settings.
// A profile saved before modules existed keeps everything on; a profile that never chose gets the defaults.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SFModules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MODULES = [
    { key: 'academic', label: 'Academic', text: 'Subjects, semesters, classes, grades, planner and priorities.' },
    { key: 'fitness', label: 'Fitness', text: 'Training and health habits as scheduled objectives.' },
    { key: 'career', label: 'Career', text: 'Job search, projects and professional goals as objectives.' },
    { key: 'technical', label: 'Technical learning', text: 'Courses, practice and side projects as objectives.' },
    { key: 'personal', label: 'Well-being and personal growth', text: 'The Well-being page (check-in, Reflect, Patterns), plus habits and personal objectives.' },
    { key: 'tasks', label: 'Tasks and calendar', text: 'A task list, Your Week and the academic calendar.' }
  ];
  const KEYS = MODULES.map((m) => m.key);
  // Pages that belong to a module (any listed module turns the page on). Everything else is always available.
  const PAGE_MODULES = {
    'Your Subjects': ['academic'], Subject: ['academic'], Planner: ['academic'], Semester: ['academic'], Priorities: ['academic'],
    Vacation: ['academic', 'fitness'], Tasks: ['tasks'], 'Your Week': ['tasks'], Calendar: ['tasks', 'academic'],
    Objectives: ['fitness', 'career', 'technical', 'personal'], 'Well-being': ['personal']
  };
  const AREA_MODULE = { fitness: 'fitness', career: 'career', technical: 'technical', personal: 'personal', finance: 'personal' };
  const DEFAULTS = { academic: true, tasks: true, personal: true };
  const defaults = () => Object.fromEntries(KEYS.map((k) => [k, DEFAULTS[k] === true]));
  const all = (v) => Object.fromEntries(KEYS.map((k) => [k, v]));
  /** The module map of a settings object. Missing = nothing chosen yet = the defaults. */
  function current(settings) { const m = settings && settings.modules; if (!m) return defaults(); return Object.fromEntries(KEYS.map((k) => [k, m[k] === true])); }
  const isOn = (settings, key) => current(settings)[key];
  const anyOn = (settings) => KEYS.some((k) => isOn(settings, k));
  function pageVisible(settings, page) { const need = PAGE_MODULES[page]; return !need || need.some((k) => isOn(settings, k)); }
  const areaVisible = (settings, area) => isOn(settings, AREA_MODULE[area] || 'personal');
  /** Profiles saved before modules existed: keep everything as it was. */
  function upgradeLoaded(settings) {
    if (!settings) return false;
    if (settings.modules === undefined) { settings.modules = all(true); settings.modulesChosen = true; return true; }
    // A profile made while every module started off and that never chose anything: give it the defaults.
    if (settings.modulesChosen !== true && !KEYS.some((k) => settings.modules[k] === true)) { settings.modules = defaults(); return true; }
    return false;
  }
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /** Checkboxes for the setup wizard: the three defaults are ticked, the rest are offered. */
  function wizardHtml(chosen) {
    const m = chosen || defaults();
    return `<p class="wiz-lead">Choose what StudyFlow should help with. Academic, Tasks and calendar, and Well-being are ticked to start; untick what you will not use and tick Fitness, Career, Technical or personal objectives if you want them. You can change this any time in Settings.</p>${MODULES.map((x) => `<label class="check-field"><input type="checkbox" id="wizMod_${x.key}" ${m[x.key] ? 'checked' : ''}> <span><strong>${esc(x.label)}</strong><br><small>${esc(x.text)}</small></span></label>`).join('')}`;
  }
  const readWizard = (get) => Object.fromEntries(KEYS.map((k) => [k, !!get(`wizMod_${k}`)]));
  return { MODULES, KEYS, PAGE_MODULES, current, isOn, anyOn, pageVisible, areaVisible, upgradeLoaded, wizardHtml, readWizard, all, defaults };
});

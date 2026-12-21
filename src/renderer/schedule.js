// Class schedules (timetables): read subjects, instructors, rooms and weekly class times from CSV, .ics, Excel rows,
// web-page tables or PDF text, say how sure each field is, and (only when told to) register them as a PLANNED semester.
// Pure logic: no DOM, no network, no AI. In the page it is window.SFSchedule; in Node, require('./schedule.js').
//
// Rules kept here (and tested):
//  - parseSchedule() only reads. It returns a PREVIEW {subjects, classes, problems, conflicts, needsReview}; nothing is saved.
//  - Every extracted field is {value, confidence:'high'|'medium'|'low', source}. A row whose name, weekday or times
//    are low or missing is flagged and is NEVER registered unless the person accepted it (and it has all four).
//  - Times are wall-clock times in the system time zone (Intl, falling back to UTC). A date is never shifted:
//    the weekday comes from the date as written (UTC arithmetic, not the machine's zone).
//  - buildSemesterFromSchedule() works on a deep copy and hands it back only when core.validateState accepts it.
//    It never overwrites a semester or a subject; the semester stays planned (activation is a separate step).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'), require('./lifecycle.js'), require('./calendar.js'));
  else root.SFSchedule = factory(root.SFCore, root.SFLifecycle, root.SFCalendar);
})(typeof self !== 'undefined' ? self : this, function (C, L, K) {
  'use strict';

  const ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
  const RANK = { low: 0, medium: 1, high: 2 };
  const F = (value, confidence, source) => ({ value, confidence, source });
  const minConf = (...fs) => fs.filter(Boolean).reduce((m, f) => (RANK[f.confidence] < RANK[m] ? f.confidence : m), 'high');
  const plain = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  const pad2 = (n) => String(n).padStart(2, '0');
  const WD_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const fromMin = (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
  const CODE_RE = /\b[A-Z]{2,5}[- ]?\d{3,4}[A-Z]?\b/;
  /** Monday=0 weekday of a calendar date written YYYY-MM-DD, independent of the machine's zone. */
  const weekdayOf = (iso) => (new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))).getUTCDay() + 6) % 7;
  const isoDay = (d) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;

  // ---- weekdays ---------------------------------------------------------------------------------------------
  const DAY_WORDS = { lunes: 0, lun: 0, monday: 0, mon: 0, martes: 1, mar: 1, tuesday: 1, tue: 1, tues: 1, miercoles: 2, mie: 2, mier: 2, wednesday: 2, wed: 2, jueves: 3, jue: 3, thursday: 3, thu: 3, thur: 3, thurs: 3, viernes: 4, vie: 4, friday: 4, fri: 4, sabado: 5, sab: 5, saturday: 5, sat: 5, domingo: 6, dom: 6, sunday: 6, sun: 6 };
  const DAY_ALT = Object.keys(DAY_WORDS).sort((a, b) => b.length - a.length).join('|');
  const LETTERS = { l: 0, m: 1, x: 2, j: 3, v: 4, s: 5, d: 6 };
  /** "Lunes y Miércoles", "LU-MI", "L/X/V", "lunes a viernes" -> [{ weekday, confidence }]. Empty when there is no day. */
  function parseWeekdays(text, { letters = true } = {}) {
    const t = plain(text).replace(/\./g, ' ');
    if (!t) return [];
    const range = t.match(new RegExp(`\\b(${DAY_ALT})\\s+(?:a|al|hasta|to|through)\\s+(${DAY_ALT})\\b`));
    if (range) { const a = DAY_WORDS[range[1]], b = DAY_WORDS[range[2]], out = []; for (let d = a; ; d = (d + 1) % 7) { out.push({ weekday: d, confidence: 'medium' }); if (d === b || out.length > 7) break; } return out; }
    const found = [...t.matchAll(new RegExp(`\\b(${DAY_ALT})\\b`, 'g'))].map((m) => DAY_WORDS[m[1]]);
    if (found.length) return [...new Set(found)].map((weekday) => ({ weekday, confidence: 'high' }));
    // "lu", "ma", "mi" two-letter forms and single letters, only when the whole cell is nothing else.
    if (letters && /^[lmxjvsd]([\s,/\-&y]+[lmxjvsd])*$/.test(t)) return [...new Set(t.split(/[^a-z]+/).filter(Boolean).filter((x) => x !== 'y').map((x) => LETTERS[x]))].map((weekday) => ({ weekday, confidence: 'medium' }));
    return [];
  }

  // ---- times (24 h and am/pm) --------------------------------------------------------------------------------
  /** "08:00", "8h30", "10h", "9 am", "1:30 pm", "1430" -> { time:'HH:MM', confidence, meridiem } or null. */
  function parseTime(text) {
    const t = plain(text).replace(/\s+/g, ' ').replace(/\bhrs?\.?$/, '').trim();
    let m = t.match(/^(\d{1,2})\s*[:h.]\s*(\d{2})\s*(a\.?m\.?|p\.?m\.?)?$/) || t.match(/^(\d{1,2})\s*h?\s*()(a\.?m\.?|p\.?m\.?)$/);
    let conf = 'high';
    if (!m) { m = t.match(/^(\d{1,2})\s*h\s*()()$/); if (m) conf = 'medium'; }
    if (!m) { m = t.match(/^(\d{1,2})()()$/); if (m) conf = 'medium'; }
    if (!m) { const four = t.match(/^(\d{2})(\d{2})$/); if (four) { m = [t, four[1], four[2], '']; conf = 'medium'; } }
    if (!m) return null;
    let h = +m[1]; const mi = m[2] === '' || m[2] == null ? 0 : +m[2], mer = (m[3] || '').replace(/\./g, '');
    if (mi > 59 || h > 24 || (h === 24 && mi)) return null;
    if (mer) { if (h < 1 || h > 12) return null; h = (h % 12) + (mer === 'pm' ? 12 : 0); }
    else if (h === 24) h = 0;
    // A small hour with no am/pm ("3:00") could be an afternoon class written in 12 h.
    if (!mer && h >= 1 && h <= 6 && conf === 'high') conf = 'medium';
    return { time: `${pad2(h)}:${pad2(mi)}`, confidence: conf, meridiem: mer };
  }
  /** "08:00 - 10:00", "de 8h00 a 10h00", "9 - 11 am" -> { start, end, confidence } or null. */
  function parseRange(text) {
    const t = plain(text).replace(/^de\s+/, '').replace(/\s+/g, ' ');
    const parts = t.split(/\s*(?:-|–|—|\bhasta\b|\bal\b|\bto\b)\s*|\s+a\s+/).map((x) => x.trim()).filter(Boolean);
    if (parts.length !== 2) return null;
    let a = parseTime(parts[0]); const b = parseTime(parts[1]);
    if (!b) return null;
    if (!a) return null;
    if (!a.meridiem && b.meridiem) { // "9 - 11 am"
      const twin = parseTime(`${parts[0]} ${b.meridiem}`);
      if (twin && twin.time < b.time) a = { ...twin, confidence: a.confidence }; else { const other = parseTime(`${parts[0]} ${b.meridiem === 'am' ? 'pm' : 'am'}`); if (other && other.time < b.time) a = { ...other, confidence: 'medium' }; }
    }
    return { start: a.time, end: b.time, confidence: RANK[a.confidence] < RANK[b.confidence] ? a.confidence : b.confidence };
  }

  // ---- small field readers -------------------------------------------------------------------------------------
  function kindOf(text) {
    const t = plain(text);
    if (/\blab(oratorio|oratory)?\b/.test(t)) return 'Lab';
    if (/taller|workshop/.test(t)) return 'Workshop';
    if (/practic/.test(t)) return 'Practice';
    if (/tutor/.test(t)) return 'Tutoring';
    if (/teor|clase|magistral|catedra|lecture|class/.test(t)) return 'Class';
    return '';
  }
  const kindFromSection = (s) => (/^(LA|LB|LAB)/i.test(s || '') ? 'Lab' : /^(TE|T)\d/i.test(s || '') ? 'Class' : '');
  function readCredits(text, source) {
    const t = String(text == null ? '' : text).trim().replace(',', '.');
    if (!t) return null;
    const n = Number(t.replace(/\s*(creditos?|cr|credits?)\.?$/i, ''));
    if (!Number.isFinite(n)) return F(t, 'low', source);
    return F(n, n > 0 && n <= 20 ? 'high' : 'low', source);
  }
  function splitCode(name) {
    const m = String(name).match(CODE_RE);
    if (!m) return { name: String(name).trim(), code: '' };
    const rest = String(name).replace(m[0], '').replace(/^[\s\-–—:·|]+|[\s\-–—:·|]+$/g, '').replace(/\s{2,}/g, ' ');
    return { name: rest, code: m[0].replace(/[ ]/g, '') };
  }
  const normCode = (c) => String(c || '').toUpperCase().replace(/\s+/g, '');

  // ---- tables (CSV / Excel / HTML rows) --------------------------------------------------------------------------
  const HEADERS = [
    ['subject', /^(materia|asignatura|curso|subject|course|nombre( de)?( la)?( materia| asignatura| curso)?|nombre materia|nombre asignatura|descripcion)$/],
    ['code', /^(codigo|code|cod|clave|sigla|codigo( de)?( la)?( materia| asignatura| curso)?|course code)$/],
    ['credits', /^(creditos?|credits?|cred|uc)$/],
    ['instructor', /^(docente|docentes|profesor(a)?|profesores|instructor(es)?|teacher|catedratico|profesor\/a)$/],
    ['weekday', /^(dia|dias|weekday|day|dia de la semana)$/],
    ['start', /^(inicio|hora inicio|hora de inicio|start|desde|inicia|hora desde|from)$/],
    ['end', /^(fin|hora fin|hora de fin|end|hasta|termina|hora hasta|to)$/],
    ['time', /^(hora|horario|time|horas|franja|schedule)$/],
    ['hours', /^(duracion|duration|hours|horas|n? ?horas|numero de horas)$/],
    ['room', /^(aula|room|salon|lugar|location|sala|ubicacion|espacio)$/],
    ['kind', /^(tipo|kind|modalidad|actividad|type|componente|tipo de clase)$/],
    ['section', /^(seccion|paralelo|grupo|section|group|nrc|paralelo\/seccion)$/]
  ];
  const headerField = (cell) => { const t = plain(cell).replace(/[.:*]/g, '').replace(/\s+/g, ' '); const hit = HEADERS.find(([, re]) => re.test(t)); return hit ? hit[0] : null; };

  /** Splits text into rows of cells: the delimiter (tab, semicolon or comma) is the one that fits best; quotes honoured. */
  function csvRows(text) {
    const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const sample = src.split('\n').slice(0, 15).join('\n');
    const count = (ch) => (sample.match(new RegExp(ch === '\t' ? '\\t' : `\\${ch}`, 'g')) || []).length;
    const delim = [['\t', count('\t')], [';', count(';')], [',', count(',')]].sort((a, b) => b[1] - a[1])[0];
    const d = delim[1] ? delim[0] : ',';
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (q) { if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"' && !cell) q = true;
      else if (ch === d) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
    return rows.map((r) => r.map((c) => String(c).trim())).filter((r) => r.some(Boolean));
  }

  /** Splits "Sheet: x\n<csv>" blocks written by the file extractor; plain CSV is one block. */
  const sheetBlocks = (text) => { const parts = String(text).split(/^Sheet: .*\n/m).map((s) => s.trim()).filter(Boolean); return parts.length ? parts : [String(text)]; };

  function parseTable(rows, source) {
    const records = [], problems = [];
    // Grid timetables first: weekday names across the top.
    const gridAt = rows.findIndex((r) => r.filter((c) => { const d = parseWeekdays(c, { letters: false }); return d.length === 1 && plain(c).split(/\s+/).length <= 2; }).length >= 3);
    const hdrAt = rows.findIndex((r, i) => i < 25 && new Set(r.map(headerField).filter(Boolean)).size >= 3 && (r.map(headerField).includes('weekday') || r.map(headerField).some((f) => f === 'time' || f === 'start')));
    if (gridAt >= 0 && (hdrAt < 0 || gridAt < hdrAt)) return parseGrid(rows, gridAt, source);
    if (hdrAt < 0) return { records, problems: [{ severity: 'error', message: 'No timetable columns were found (expected columns such as subject, day, start, end).' }] };
    const cols = {}; rows[hdrAt].forEach((c, i) => { const f = headerField(c); if (f && cols[f] == null) cols[f] = i; });
    const carry = {};
    for (let r = hdrAt + 1; r < rows.length; r++) {
      const row = rows[r], at = (f) => (cols[f] == null ? '' : String(row[cols[f]] ?? '').trim());
      const src = `${source} row ${r + 1}`;
      if (row.filter((c) => String(c).trim()).length <= 1 && !at('weekday') && !at('time') && !at('start')) continue; // title / blank rows
      let nameCell = at('subject'), carried = false;
      for (const f of ['subject', 'code', 'credits', 'instructor']) { if (at(f)) carry[f] = at(f); }
      if (!nameCell && carry.subject && (at('weekday') || at('time') || at('start'))) { nameCell = carry.subject; carried = true; }
      const out = { source: src, row: r + 1 };
      let name = nameCell, code = at('code') || (carried ? carry.code || '' : '');
      if (name && !code) { const s = splitCode(name); if (s.code) { name = s.name; code = s.code; out.codeFromName = true; } }
      if (!name) { problems.push({ severity: 'warning', row: r + 1, message: `Row ${r + 1}: no subject name; skipped.` }); continue; }
      const nameConf = carried ? 'medium' : 'high';
      out.name = F(name, nameConf, `${src}, ${carried ? 'subject carried from the row above' : 'subject column'}`);
      if (code) out.code = F(normCode(code), CODE_RE.test(normCode(code)) || /^[A-Z0-9-]{3,12}$/i.test(code) ? (out.codeFromName ? 'medium' : 'high') : 'medium', `${src}, code ${out.codeFromName ? 'inside the subject name' : 'column'}`);
      const credits = readCredits(at('credits') || (carried ? carry.credits : ''), `${src}, credits column`); if (credits) out.credits = credits;
      const instr = at('instructor') || (carried ? carry.instructor || '' : ''); if (instr) out.instructor = F(instr, 'high', `${src}, instructor column`);
      const room = at('room'); if (room) out.room = F(room, 'high', `${src}, room column`);
      const sec = at('section'); if (sec) out.section = F(sec, 'high', `${src}, section column`);
      const k = at('kind'); if (k) out.kind = F(kindOf(k) || k, kindOf(k) ? 'high' : 'medium', `${src}, type column`);
      // times
      let time = null;
      if (at('start') && at('end')) {
        const a = parseTime(at('start')), b = parseTime(at('end'));
        if (a && b) time = { start: a.time, end: b.time, confidence: RANK[a.confidence] < RANK[b.confidence] ? a.confidence : b.confidence, how: 'start and end columns' };
      } else if (at('time') && parseRange(at('time'))) { const rg = parseRange(at('time')); time = { ...rg, how: 'time column' }; }
      else if (at('start') || at('time')) {
        const a = parseTime(at('start') || at('time')); const h = Number(String(at('hours')).replace(',', '.'));
        if (a && h > 0 && h <= 12) time = { start: a.time, end: fromMin(Math.min(1439, toMin(a.time) + Math.round(h * 60))), confidence: 'medium', how: 'start time plus hours' };
      }
      if (time) { out.start = F(time.start, time.confidence, `${src}, ${time.how}`); out.end = F(time.end, time.confidence, `${src}, ${time.how}`); }
      else out.timeText = at('start') || at('time') || '';
      if (!out.kind) { const guess = kindOf(name) || kindFromSection(sec); out.kind = F(guess || 'Class', guess ? 'medium' : 'medium', guess ? `${src}, guessed from the name or section` : 'assumed: no type given'); }
      const days = parseWeekdays(at('weekday'));
      if (!days.length) { records.push({ ...out, weekday: F(null, 'low', `${src}, day "${at('weekday')}" not understood`) }); continue; }
      for (const d of days) records.push({ ...out, weekday: F(d.weekday, d.confidence, `${src}, day column`) });
    }
    return { records, problems };
  }

  /** A grid: days across, time slots down. Cells hold free text, so everything read from a cell is at most medium. */
  function parseGrid(rows, headerAt, source) {
    const dayCols = {}; rows[headerAt].forEach((c, i) => { const d = parseWeekdays(c, { letters: false }); if (d.length === 1) dayCols[i] = d[0].weekday; });
    const slots = []; // per row: {start,end,cells}
    for (let r = headerAt + 1; r < rows.length; r++) {
      const row = rows[r]; let slot = null;
      for (const c of row.slice(0, Math.min(...Object.keys(dayCols).map(Number)) + 1)) { const rg = parseRange(c); if (rg) { slot = { start: rg.start, end: rg.end, explicitEnd: true }; break; } const t = parseTime(c); if (t && /^\d/.test(String(c).trim())) { slot = { start: t.time, end: null }; break; } }
      if (slot) slots.push({ ...slot, row: r + 1, cells: row });
    }
    slots.forEach((s, i) => { if (!s.end) { s.end = slots[i + 1] ? slots[i + 1].start : fromMin(Math.min(1439, toMin(s.start) + 60)); s.endGuess = true; } });
    const open = {}, records = [];
    const flush = (col) => { if (open[col]) { records.push(open[col]); delete open[col]; } };
    for (const s of slots) for (const colKey of Object.keys(dayCols)) {
      const col = +colKey, text = String(s.cells[col] || '').trim();
      if (!text) { flush(col); continue; }
      if (open[col] && open[col].cellText === text && open[col].end.value === s.start) { open[col].end = F(s.end, open[col].end.confidence, open[col].end.source); continue; }
      flush(col);
      const lines = text.split(/\n|\s{2,}|\s\/\s|\s\|\s/).map((x) => x.trim()).filter(Boolean);
      const src = `${source} row ${s.row}`;
      const sc = splitCode(lines[0]);
      const roomLine = lines.slice(1).find((l) => /\b(aula|sala|lab|laboratorio|edificio|salon)\b|^[A-Z]{1,2}-?\d{2,3}$/i.test(l));
      const instrLine = lines.slice(1).find((l) => /^(prof|dr|dra|ing|msc|phd|docente|lic)\b/i.test(l));
      const rec = { source: src, row: s.row, cellText: text, name: F(sc.name, 'medium', `${src}, grid cell`), weekday: F(dayCols[col], 'high', `${source}, column header`), start: F(s.start, s.explicitEnd ? 'high' : 'medium', `${src}, time column`), end: F(s.end, s.explicitEnd ? 'high' : 'low', `${src}, ${s.explicitEnd ? 'time column' : 'next slot start (guessed)'}`) };
      if (!s.explicitEnd && s.endGuess) rec.end = F(s.end, 'medium', `${src}, next slot start`);
      if (sc.code) rec.code = F(normCode(sc.code), 'medium', `${src}, grid cell`);
      if (roomLine) rec.room = F(roomLine, 'medium', `${src}, grid cell`);
      if (instrLine) rec.instructor = F(instrLine.replace(/^(docente|prof\.?|profesor(a)?)\s*[:.]?\s*/i, ''), 'medium', `${src}, grid cell`);
      const kg = kindOf(text) || ''; rec.kind = F(kg || 'Class', 'medium', kg ? `${src}, grid cell` : 'assumed: no type given');
      open[col] = rec;
    }
    Object.keys(open).forEach((c) => flush(+c));
    return { records, problems: [{ severity: 'info', message: 'This is a grid timetable (days across, hours down). Subject names and rooms come from free text in each cell, so please check them.' }] };
  }

  // ---- CSV ---------------------------------------------------------------------------------------------------------
  function parseCsvText(text, source) {
    const out = { records: [], problems: [] };
    for (const block of sheetBlocks(text)) { const r = parseTable(csvRows(block), source); out.records.push(...r.records); out.problems.push(...r.problems.filter((p) => !(p.severity === 'error' && out.records.length))); }
    if (out.records.length) out.problems = out.problems.filter((p) => p.severity !== 'error');
    return out;
  }

  // ---- .ics ----------------------------------------------------------------------------------------------------------
  const tzOffsetMs = (timeZone, instant) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(instant).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - instant.getTime();
  };
  /** A DTSTART/DTEND value as wall-clock time in the system zone: { date, time, allDay }. Never uses the machine's zone. */
  function icsWall(value, params = {}) {
    const m = String(value || '').trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
    if (!m) return null;
    if (m[4] == null) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: '', allDay: true };
    const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    let ms = utc, note = '';
    if (m[7]) ms = utc + tzOffsetMs(ZONE, new Date(utc));
    else if (params.TZID && params.TZID.replace(/^"|"$/g, '') !== ZONE) {
      try { const tz = params.TZID.replace(/^"|"$/g, ''); let instant = utc - tzOffsetMs(tz, new Date(utc)); instant = utc - tzOffsetMs(tz, new Date(instant)); ms = instant + tzOffsetMs(ZONE, new Date(instant)); }
      catch { note = `time zone "${params.TZID}" not recognised; read as local time`; }
    }
    const d = new Date(ms);
    return { date: isoDay(d), time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`, allDay: false, note };
  }
  const icsText = (v) => String(v || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();
  function parseIcsText(text, source) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
    const events = []; let cur = null, depth = 0;
    for (const line of lines) {
      if (/^BEGIN:VEVENT$/i.test(line)) { cur = {}; depth = 0; continue; }
      if (!cur) continue;
      if (/^BEGIN:/i.test(line)) { depth++; continue; }
      if (/^END:VEVENT$/i.test(line)) { events.push(cur); cur = null; continue; }
      if (/^END:/i.test(line)) { depth = Math.max(0, depth - 1); continue; }
      if (depth) continue;
      const colon = line.indexOf(':'); if (colon < 0) continue;
      const [name, ...pl] = line.slice(0, colon).split(';');
      const params = Object.fromEntries(pl.map((p) => { const i = p.indexOf('='); return [p.slice(0, i).toUpperCase(), p.slice(i + 1)]; }));
      cur[name.toUpperCase()] = { value: line.slice(colon + 1), params };
    }
    const records = [], problems = [], oneOff = new Map();
    const CODES = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 };
    events.forEach((ev, i) => {
      const src = `${source} event ${i + 1}`;
      const summary = icsText(ev.SUMMARY?.value);
      if (/^CANCELLED$/i.test(ev.STATUS?.value || '')) { problems.push({ severity: 'info', message: `${summary || src}: cancelled in the calendar; skipped.` }); return; }
      const a = icsWall(ev.DTSTART?.value, ev.DTSTART?.params);
      if (!a || a.allDay) { problems.push({ severity: 'warning', message: `${summary || src}: ${a ? 'an all-day event is not a class' : 'no readable start'}; skipped.` }); return; }
      let b = ev.DTEND ? icsWall(ev.DTEND.value, ev.DTEND.params) : null, end = '';
      if (b && !b.allDay && b.date === a.date) end = b.time;
      else if (ev.DURATION) { const du = String(ev.DURATION.value).match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/); const mins = du ? (+(du[2] || 0)) * 60 + (+(du[3] || 0)) : 0; if (mins) end = fromMin(Math.min(1439, toMin(a.time) + mins)); }
      if (!end) { problems.push({ severity: 'warning', message: `${summary || src}: no end time; the row needs correction.` }); }
      const desc = icsText(ev.DESCRIPTION?.value), loc = icsText(ev.LOCATION?.value);
      const labeled = (re) => { const m = desc.match(re); return m ? m[1].split('\n')[0].trim() : ''; };
      const instructor = labeled(/(?:docentes?|profesor(?:a)?|instructor(?:s)?|teacher)\s*:\s*([^\n]+)/i), credits = labeled(/(?:cr[eé]ditos?|credits?)\s*:\s*([^\n]+)/i);
      let title = summary.replace(/\[([^\]]+)\]/g, ' $1 ');
      const sec = (title.match(/\(([A-Z]{1,3}\d{1,3})\)/) || [])[1] || ''; title = title.replace(/\(([A-Z]{1,3}\d{1,3})\)/, '');
      const sc = splitCode(title);
      const base = { source: src, row: i + 1, name: F(sc.name || summary, sc.name ? 'high' : 'low', `${src}, SUMMARY`) };
      if (sc.code) base.code = F(normCode(sc.code), 'high', `${src}, SUMMARY`);
      if (sec) base.section = F(sec, 'high', `${src}, SUMMARY`);
      if (loc) base.room = F(loc, 'high', `${src}, LOCATION`);
      if (instructor) base.instructor = F(instructor, 'high', `${src}, DESCRIPTION`);
      const cr = credits && readCredits(credits, `${src}, DESCRIPTION`); if (cr) base.credits = cr;
      const kg = kindOf(summary) || kindOf(desc) || kindFromSection(sec); base.kind = F(kg || 'Class', kg ? 'high' : 'medium', kg ? `${src}, SUMMARY` : 'assumed: no type given');
      if (a.note) base.timeNote = a.note;
      const rule = ev.RRULE ? Object.fromEntries(ev.RRULE.value.split(';').map((p) => p.split('='))) : null;
      const times = end ? { start: F(a.time, 'high', `${src}, DTSTART`), end: F(end, 'high', `${src}, DTEND`) } : { start: F(a.time, 'high', `${src}, DTSTART`), end: F(null, 'low', `${src}, no end`) };
      if (rule) {
        if ((rule.FREQ || '').toUpperCase() !== 'WEEKLY') { problems.push({ severity: 'warning', message: `${summary}: repeats ${String(rule.FREQ || '?').toLowerCase()}, not weekly; skipped.` }); return; }
        if (rule.INTERVAL && +rule.INTERVAL > 1) problems.push({ severity: 'warning', message: `${summary}: repeats every ${rule.INTERVAL} weeks; the app only keeps weekly classes, so check it.` });
        const days = rule.BYDAY ? rule.BYDAY.split(',').map((d) => CODES[d.replace(/^[-+\d]+/, '')]).filter((d) => d != null) : [weekdayOf(a.date)];
        for (const d of days) records.push({ ...base, ...times, weekday: F(d, 'high', `${src}, RRULE BYDAY`) });
      } else {
        const key = `${plain(summary)}|${weekdayOf(a.date)}|${a.time}|${end}`;
        const g = oneOff.get(key) || oneOff.set(key, { base, times, wd: weekdayOf(a.date), dates: [], src }).get(key);
        g.dates.push(a.date);
      }
    });
    for (const g of oneOff.values()) {
      if (g.dates.length >= 3) records.push({ ...g.base, ...g.times, weekday: F(g.wd, 'medium', `${g.src}, same weekday and time on ${g.dates.length} dates (no repeat rule)`) });
      else problems.push({ severity: 'info', message: `${g.base.name.value}: a single event on ${g.dates.join(', ')} with no repeat rule is not a weekly class; skipped.` });
    }
    return { records, problems };
  }

  /** Events already read by core.parseIcs (local-time based): used only when the raw text is not available. */
  function fromCoreEvents(events, source) {
    const records = [], problems = [];
    (events || []).forEach((e, i) => {
      if (!e.recurrence || e.recurrence.freq !== 'weekly' || e.allDay) { problems.push({ severity: 'info', message: `${e.summary}: not a weekly timed event; skipped.` }); return; }
      const sc = splitCode(e.summary), src = `${source} event ${i + 1}`;
      const days = e.recurrence.byday && e.recurrence.byday.length ? e.recurrence.byday : [weekdayOf(e.date)];
      const end = fromMin(Math.min(1439, toMin(e.time) + Math.round(e.hours * 60)));
      for (const d of days) records.push({ source: src, row: i + 1, name: F(sc.name || e.summary, 'medium', `${src}, SUMMARY`), ...(sc.code ? { code: F(normCode(sc.code), 'medium', `${src}, SUMMARY`) } : {}), weekday: F(d, 'medium', `${src}, RRULE`), start: F(e.time, 'medium', `${src}, DTSTART (machine-local)`), end: F(end, 'medium', `${src}, DTEND`), ...(e.location ? { room: F(e.location, 'medium', `${src}, LOCATION`) } : {}), kind: F(kindOf(e.summary) || 'Class', 'medium', src) });
    });
    return { records, problems };
  }

  // ---- free text (PDF text, web page text) ---------------------------------------------------------------------
  const RANGE_RE = /(\d{1,2}\s*[:h.]\s*\d{2}\s*(?:[ap]\.?m\.?)?|\d{1,2}\s*h|\d{1,2}\s*[ap]\.?m\.?)\s*(?:-|–|—|a|al|hasta|to)\s*(\d{1,2}\s*[:h.]\s*\d{2}\s*(?:[ap]\.?m\.?)?|\d{1,2}\s*h|\d{1,2}\s*[ap]\.?m\.?)/gi;
  const ROOM_RE = /\b(?:aula|sala|salon|laboratorio|lab|edificio|room)\.?\s*[\w.-]+|\b[A-Z]{1,2}-\d{2,3}\b/i;
  const INSTR_RE = /(?:docente|profesor(?:a)?|prof\.|instructor|dr\.|dra\.|ing\.|msc\.|phd\.?|lic\.)[:\s]+([A-Za-zÀ-ÿ.' ]{4,60}?)(?=\s{2,}|\t|$|[,;|(]|\s(?:aula|sala|lab)\b)/i;
  /** Free text is read line by line. PDF text is never better than "medium", and a subject name found without a code or a clean cell is "low". */
  function parseFreeText(text, source) {
    const records = [], problems = [];
    let lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/^Page \d+:\s*/, '').trim()).filter(Boolean);
    // A whole page on one line (the plain PDF extractor joins everything): cut it before every code when several occur.
    lines = lines.flatMap((l) => { const ranges = l.match(RANGE_RE) || [], codes = [...l.matchAll(new RegExp(CODE_RE.source, 'g'))]; if (ranges.length > 1 && codes.length > 1) { const cuts = codes.map((m) => m.index); return cuts.map((c, i) => l.slice(c, cuts[i + 1])).concat(cuts[0] > 0 ? [l.slice(0, cuts[0])] : []); } return [l]; });
    let ctx = null;
    lines.forEach((line, i) => {
      const src = `${source} line ${i + 1}`;
      const range = [...line.matchAll(RANGE_RE)].map((m) => ({ m, r: parseRange(m[0]) })).filter((x) => x.r)[0];
      const days = parseWeekdays(line.replace(/[|]/g, ' '), { letters: false });
      const code = (line.match(CODE_RE) || [''])[0];
      const cells = line.split(/\t| {3,}|\s\|\s/).map((c) => c.trim()).filter(Boolean);
      const withoutPieces = (s) => s.replace(range ? range.m[0] : '', ' ').replace(code, ' ').replace(new RegExp(`\\b(${DAY_ALT})\\b`, 'gi'), ' ');
      const nameCell = cells.map((c) => withoutPieces(c).replace(ROOM_RE, ' ').replace(INSTR_RE, ' ').replace(/[\d.,]+\s*(creditos?|cr)\b.*/i, ' ').replace(/^[\s\-–—:·|]+|[\s\-–—:·|]+$/g, '').replace(/\s{2,}/g, ' ')).filter((c) => /[A-Za-zÀ-ÿ]{4,}/.test(c) && !/^(page|pagina|horario|schedule)\b/i.test(c)).sort((a, b) => b.length - a.length)[0] || '';
      const credit = (line.match(/(\d+(?:[.,]\d)?)\s*(?:creditos?|cr\b|cred\b)/i) || [])[1];
      if (!range || !days.length) {
        if ((code || nameCell) && !range) ctx = { code, name: nameCell, credits: credit, line: i + 1, src };
        return;
      }
      const room = (line.match(ROOM_RE) || [''])[0], instr = (line.match(INSTR_RE) || [])[1];
      const own = nameCell || '';
      const useCtx = !own && !code && ctx && i + 1 - ctx.line <= 6;
      const name = own || (useCtx ? ctx.name : ''), cd = code || (useCtx ? ctx.code : '');
      const nameConf = own ? (cells.length > 1 && cd ? 'medium' : 'low') : useCtx && name ? 'low' : 'low';
      const tconf = 'medium';
      for (const d of days) {
        const rec = { source: src, row: i + 1, name: F(name, name ? nameConf : 'low', `${src}, text`), weekday: F(d.weekday, d.confidence === 'high' ? 'medium' : 'low', `${src}, text`), start: F(range.r.start, tconf, `${src}, text`), end: F(range.r.end, tconf, `${src}, text`) };
        if (cd) rec.code = F(normCode(cd), useCtx ? 'low' : 'medium', `${src}, text${useCtx ? ` (from line ${ctx.line})` : ''}`);
        if (room) rec.room = F(room.replace(/\s+/g, ' ').trim(), 'low', `${src}, text`);
        if (instr) rec.instructor = F(instr.trim(), 'low', `${src}, text`);
        const cr = credit || (useCtx && ctx.credits); if (cr) rec.credits = readCredits(cr, `${src}, text`); if (rec.credits) rec.credits.confidence = RANK[rec.credits.confidence] > 0 ? 'low' : 'low';
        const kg = kindOf(line); rec.kind = F(kg || 'Class', 'medium', kg ? `${src}, text` : 'assumed: no type given');
        records.push(rec);
      }
    });
    if (records.length) problems.push({ severity: 'info', message: 'This was read from running text (PDF or web page). Layout is lost in text, so names, rooms and instructors are marked "low" and every row needs a check.' });
    return { records, problems };
  }

  // ---- assembling the preview --------------------------------------------------------------------------------------
  const REQUIRED = ['name', 'weekday', 'start', 'end'];
  const CHECKED = ['name', 'code', 'credits', 'instructor', 'weekday', 'start', 'end', 'room', 'kind'];
  const FIELD_LABEL = { name: 'subject name', code: 'code', credits: 'credits', instructor: 'instructor', weekday: 'day', start: 'start time', end: 'end time', room: 'room', kind: 'type' };

  /** Records -> preview: subjects grouped, exact duplicates dropped, overlaps found, every doubt listed. Changes nothing. */
  function finalize(records, { source = '', problems = [], format = '' } = {}) {
    const problemsOut = problems.slice(), classes = [], seen = new Map();
    // Subjects: by code when known, else by name; a name seen with a code elsewhere joins that code.
    const nameToCode = new Map();
    for (const r of records) if (r.code && r.code.value && r.name?.value) nameToCode.set(plain(r.name.value), r.code.value);
    let n = 0;
    for (const r of records) {
      const key = r.code?.value || nameToCode.get(plain(r.name?.value)) || plain(r.name?.value) || `row-${r.row}`;
      const c = { id: r.id || `c${++n}`, subjectKey: key, name: r.name || F('', 'low', r.source), code: r.code || null, credits: r.credits || null, instructor: r.instructor || null, weekday: r.weekday || F(null, 'low', r.source), start: r.start || F(null, 'low', `${r.source}, start time not found${r.timeText ? ` ("${r.timeText}")` : ''}`), end: r.end || F(null, 'low', `${r.source}, end time not found`), room: r.room || null, kind: r.kind || F('Class', 'medium', 'assumed'), section: r.section || null, source: r.source, row: r.row };
      const dupKey = [key, c.weekday.value, c.start.value, c.end.value, plain(c.room?.value), plain(c.kind.value)].join('|');
      if (c.weekday.value != null && c.start.value && seen.has(dupKey)) { problemsOut.push({ severity: 'info', type: 'duplicate', classId: seen.get(dupKey), message: `${c.name.value} on ${WD_NAMES[c.weekday.value]} ${c.start.value}-${c.end.value} appears more than once; kept once (${c.source}).` }); continue; }
      seen.set(dupKey, c.id);
      classes.push(c);
    }
    const needsReview = [];
    for (const c of classes) {
      c.flags = [];
      const miss = (f, why) => { const blocking = REQUIRED.includes(f); c.flags.push({ field: f, blocking, reason: why }); needsReview.push({ classId: c.id, subjectKey: c.subjectKey, field: f, blocking, reason: why, source: (c[f] || {}).source || c.source }); };
      for (const f of CHECKED) {
        const fv = c[f];
        if (REQUIRED.includes(f) && (!fv || fv.value == null || fv.value === '')) { miss(f, `The ${FIELD_LABEL[f]} could not be read.`); continue; }
        if (fv && fv.value != null && fv.value !== '' && fv.confidence === 'low') miss(f, `The ${FIELD_LABEL[f]} "${f === 'weekday' ? WD_NAMES[fv.value] : fv.value}" is a low-confidence reading.`);
      }
      if (c.start.value && c.end.value && toMin(c.end.value) <= toMin(c.start.value)) { c.flags.push({ field: 'end', blocking: true, reason: 'The class ends before or when it starts.' }); needsReview.push({ classId: c.id, subjectKey: c.subjectKey, field: 'end', blocking: true, reason: 'The class ends before or when it starts.', source: c.end.source }); }
      c.needsReview = c.flags.some((x) => x.blocking);
      c.confidence = minConf(c.name, c.weekday, c.start, c.end);
    }
    // Overlaps (the same weekday, time ranges that intersect).
    const conflicts = [], ok = classes.filter((c) => c.weekday.value != null && c.start.value && c.end.value && toMin(c.end.value) > toMin(c.start.value));
    for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) {
      const a = ok[i], b = ok[j];
      if (a.weekday.value !== b.weekday.value) continue;
      if (toMin(a.start.value) < toMin(b.end.value) && toMin(b.start.value) < toMin(a.end.value)) {
        const same = a.subjectKey === b.subjectKey;
        conflicts.push({ a: a.id, b: b.id, weekday: a.weekday.value, same, message: `${a.name.value} (${a.start.value}-${a.end.value}) and ${b.name.value} (${b.start.value}-${b.end.value}) overlap on ${WD_NAMES[a.weekday.value]}${same ? ' (the same subject: two different entries for one slot)' : ''}.` });
      }
    }
    // Subjects.
    const subjects = [], byKey = new Map();
    for (const c of classes) {
      let s = byKey.get(c.subjectKey);
      if (!s) { s = { key: c.subjectKey, name: c.name, code: c.code, credits: c.credits, instructors: [], aliases: [], classIds: [], names: new Map() }; byKey.set(c.subjectKey, s); subjects.push(s); }
      s.classIds.push(c.id);
      if (c.name.value) s.names.set(c.name.value, (s.names.get(c.name.value) || 0) + 1);
      if (c.code && (!s.code || RANK[c.code.confidence] > RANK[s.code.confidence])) s.code = c.code;
      if (c.credits) {
        if (!s.credits) s.credits = c.credits;
        else if (s.credits.value !== c.credits.value && c.credits.value !== '') problemsOut.push({ severity: 'warning', message: `${s.name.value}: credits are given as ${s.credits.value} and ${c.credits.value}; kept ${s.credits.value}.` });
      }
      if (c.instructor && c.instructor.value && !s.instructors.some((x) => plain(x.value) === plain(c.instructor.value))) s.instructors.push(c.instructor);
    }
    for (const s of subjects) {
      const best = [...s.names.entries()].sort((a, b) => b[1] - a[1])[0];
      if (best) { s.aliases = [...s.names.keys()].filter((x) => x !== best[0]); s.name = { ...s.name, value: best[0] }; }
      delete s.names;
    }
    const blocking = needsReview.filter((x) => x.blocking).length;
    if (!classes.length) problemsOut.push({ severity: 'error', message: 'No classes were found in this schedule.' });
    return { ok: classes.length > 0, format, source, subjects, classes, problems: problemsOut, conflicts, needsReview, summary: { subjects: subjects.length, classes: classes.length, needReview: new Set(needsReview.filter((x) => x.blocking).map((x) => x.classId)).size, blocking, conflicts: conflicts.length } };
  }

  /** A plain sentence when the document is empty or not text at all (random bytes named .pdf, a renamed picture); '' otherwise. */
  function junkReason(inp, kind) {
    if (typeof inp.text !== 'string') return '';
    const t = inp.text;
    if (!t.trim()) return 'That file is empty, so there is no timetable in it.';
    const sample = t.slice(0, 4000);
    let bad = 0;
    for (let i = 0; i < sample.length; i++) { const c = sample.charCodeAt(i); if (c === 0xFFFD || (c < 32 && c !== 9 && c !== 10 && c !== 13)) bad++; }
    if (bad / sample.length > 0.02) return 'That file is not a readable text or schedule file. Choose a CSV, Excel, .ics or text-based PDF timetable.';
    if (kind === 'ics' && !/BEGIN:VCALENDAR/i.test(t)) return 'That is not a calendar file (.ics). Download the calendar again, or choose a CSV or Excel timetable.';
    if (kind === 'ics' && !/BEGIN:VEVENT/i.test(t)) return 'The calendar file has no events in it, so there are no classes to read.';
    return '';
  }
  /** Problems are {severity, message} objects; anything shown to the person must be their message text. */
  function describeProblem(p) { return typeof p === 'string' ? p : p && typeof p.message === 'string' ? p.message : p && p.text ? String(p.text) : 'Something in the file could not be read.'; }
  /** "1 row", "2 rows"; for words ending in s/x/ch/sh pass the plural as the third argument if needed. */
  function plural(n, word, many) { return `${n} ${n === 1 ? word : many || (/(s|x|ch|sh)$/.test(word) ? word + 'es' : word + 's')}`; }

  /**
   * Reads a fetched or chosen document. Changes nothing.
   * @param {{ kind: string, text?: string, rows?: any[][], events?: any[], source?: string }} input what schedule-fetch returned
   */
  function parseSchedule(input, { source } = {}) {
    const inp = input || {}, src = source || inp.source || 'schedule';
    let kind = inp.kind || (inp.events ? 'ics' : inp.rows ? 'xlsx' : 'text'), res;
    const junk = junkReason(inp, kind);
    if (junk) return finalize([], { source: src, problems: [{ severity: 'error', message: junk }], format: kind });
    if (kind === 'ics') res = inp.text ? parseIcsText(inp.text, src) : fromCoreEvents(inp.events, src);
    else if (kind === 'csv') res = parseCsvText(inp.text, src);
    else if (kind === 'xlsx' && inp.sheets) { res = { records: [], problems: [] }; for (const s of inp.sheets) { const r = parseTable(s.rows.map((row) => row.map((c) => String(c ?? '').trim())).filter((row) => row.some(Boolean)), `${src} [${s.name}]`); res.records.push(...r.records); res.problems.push(...r.problems.filter((p) => p.severity !== 'error')); } }
    else if (kind === 'xlsx' && inp.rows) res = parseTable(inp.rows.map((row) => row.map((c) => String(c ?? '').trim())).filter((row) => row.some(Boolean)), src);
    else {
      // html with tables and text from a PDF: try a table first when there are enough columns, else free text.
      if (kind === 'html' && inp.rows && inp.rows.length) { const t = parseTable(inp.rows, src); if (t.records.length) res = t; }
      if (!res && inp.text && /\t/.test(inp.text) && kind !== 'text') { const t = parseTable(csvRows(inp.text), src); if (t.records.length >= 1 && t.records.every((r) => r.weekday?.value != null || r.start)) res = { records: t.records.map(capForText), problems: [...t.problems.filter((p) => p.severity !== 'error'), { severity: 'info', message: 'The table was recovered from PDF or page text; every value is marked at most "medium".' }] }; }
      if (!res) res = parseFreeText(inp.text || '', src);
    }
    if (kind === 'pdf' && res.records.length) res.records = res.records.map(capForText);
    const preview = finalize(res.records, { source: src, problems: res.problems, format: kind });
    return preview;
  }
  /** Text from PDFs is never "high": table cells there were guessed from positions. */
  function capForText(r) { const out = { ...r }; for (const f of ['name', 'code', 'credits', 'instructor', 'weekday', 'start', 'end', 'room', 'kind', 'section']) if (out[f] && out[f].confidence === 'high') out[f] = { ...out[f], confidence: 'medium' }; return out; }

  /** Fixes values the person typed in the preview: edits {classId: {name, code, credits, instructor, weekday, start, end, room, kind} | null (remove)}. */
  function correct(preview, edits = {}) {
    const records = [];
    for (const c of preview.classes) {
      const e = edits[c.id];
      if (e === null) continue;
      const r = { id: c.id, source: c.source, row: c.row, name: c.name, code: c.code, credits: c.credits, instructor: c.instructor, weekday: c.weekday, start: c.start, end: c.end, room: c.room, kind: c.kind, section: c.section };
      if (e) {
        const mine = (v) => F(v, 'high', 'corrected by you');
        if (e.name != null) r.name = mine(String(e.name).trim());
        if (e.code != null) r.code = String(e.code).trim() ? mine(normCode(e.code)) : null;
        if (e.credits != null) { const cr = readCredits(e.credits, 'corrected by you'); r.credits = cr ? { ...cr, confidence: cr.confidence } : null; }
        if (e.instructor != null) r.instructor = String(e.instructor).trim() ? mine(String(e.instructor).trim()) : null;
        if (e.room != null) r.room = String(e.room).trim() ? mine(String(e.room).trim()) : null;
        if (e.kind != null) r.kind = mine(kindOf(e.kind) || String(e.kind).trim() || 'Class');
        if (e.weekday != null) { const d = Number.isInteger(e.weekday) ? [{ weekday: e.weekday }] : parseWeekdays(e.weekday); if (d.length === 1 && d[0].weekday >= 0 && d[0].weekday <= 6) r.weekday = mine(d[0].weekday); }
        for (const f of ['start', 'end']) if (e[f] != null) { const t = parseTime(e[f]); if (t) r[f] = mine(t.time); }
      }
      records.push(r);
    }
    return finalize(records, { source: preview.source, format: preview.format, problems: preview.problems.filter((p) => p.type !== 'duplicate' && !/appears more than once|credits are given/.test(p.message)) });
  }

  // ---- from preview to setup / semester -------------------------------------------------------------------------------
  const slug = (t) => plain(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'subject';
  const hasAll = (c) => c.name.value && c.weekday.value != null && c.start.value && c.end.value && toMin(c.end.value) > toMin(c.start.value);
  /** A class may be registered when nothing blocking is flagged, or the person accepted it (and it is complete). */
  function eligibility(preview, accepted) {
    const ok = new Set(accepted === 'all' ? preview.classes.map((c) => c.id) : Array.isArray(accepted) ? accepted : []);
    return preview.classes.map((c) => {
      if (!hasAll(c)) return { c, ok: false, reason: 'incomplete: needs a subject name, a day and valid start and end times' };
      if (c.needsReview && !ok.has(c.id)) return { c, ok: false, reason: 'needs review: low-confidence reading that was not accepted' };
      return { c, ok: true, reason: '' };
    });
  }
  /** The preview as a setup file for core.setupRecords. Optional fields below "medium" are left out unless the class was accepted. */
  function toSetup(preview, { code = '', term = null, accepted = [] } = {}) {
    const el = eligibility(preview, accepted), used = el.filter((x) => x.ok).map((x) => x.c);
    const accSet = new Set(accepted === 'all' ? used.map((c) => c.id) : accepted || []);
    const ids = new Map(), taken = new Set(), subjects = [];
    for (const s of preview.subjects) {
      const cs = used.filter((c) => c.subjectKey === s.key); if (!cs.length) continue;
      const nm = s.name.value; let id = slug(nm); for (let n = 2; taken.has(id); n++) id = `${slug(nm)}-${n}`;
      taken.add(id); ids.set(s.key, id);
      const keep = (f) => f && f.value !== '' && f.value != null && (f.confidence !== 'low' || cs.some((c) => accSet.has(c.id))) ? f : null;
      const codeF = keep(s.code), creditsF = keep(s.credits), instr = s.instructors.map(keep).filter(Boolean).map((x) => x.value);
      const rec = { id, name: nm, short: nm, aliases: [...new Set([...(codeF ? [codeF.value] : []), ...s.aliases])], source: 'university-schedule', ...(code ? { semesterCode: code } : {}), ...(codeF ? { code: codeF.value } : {}), ...(typeof creditsF?.value === 'number' ? { credits: creditsF.value } : {}), ...(instr.length ? { instructors: instr, instructor: instr.join(', ') } : {}) };
      subjects.push(rec);
    }
    const classes = used.map((c) => {
      const keep = (f) => (f && f.value && (f.confidence !== 'low' || accSet.has(c.id)) ? f.value : '');
      const instr = keep(c.instructor), cd = keep(c.code);
      return { subject: ids.get(c.subjectKey), title: c.name.value, kind: c.kind.value || 'Class', weekday: c.weekday.value, time: c.start.value, hours: +(((toMin(c.end.value) - toMin(c.start.value)) / 60).toFixed(2)), location: keep(c.room), notes: `${[cd, c.section?.value].filter(Boolean).join(' · ')}${instr ? `${cd || c.section ? '. ' : ''}Instructors: ${instr}` : ''}`.slice(0, 500), classId: c.id };
    });
    const validTerm = term && /^\d{4}-\d{2}-\d{2}$/.test(term.start || '') && /^\d{4}-\d{2}-\d{2}$/.test(term.end || '') && term.start <= term.end ? { start: term.start, end: term.end } : null;
    return { studyflowSetup: 1, ...(validTerm ? { term: validTerm } : {}), source: preview.source, subjects, classes, skipped: el.filter((x) => !x.ok).map((x) => ({ classId: x.c.id, name: x.c.name.value, reason: x.reason })) };
  }

  const clone = (x) => JSON.parse(JSON.stringify(x));
  const normSem = (c) => L.normalizeCode(c);
  /**
   * Registers a previewed schedule as a PLANNED semester (never overwrites; never activates).
   * Works on a deep copy and returns it only when core.validateState accepts it; the input state is untouched.
   * @param {object} state the saved state
   * @param {{ code: string, calendarId?: string, preview: object, accepted?: string[]|'all', start?: string, end?: string, today?: string }} opts
   * @returns {{ ok: boolean, error?: string, state?: object, report: { subjectsAdded: number, classesAdded: number, holidaysAdded: number, skipped: {what:string, reason:string}[], warnings: string[], semesterId?: string, created?: boolean } }}
   */
  function buildSemesterFromSchedule(state, { code, calendarId, preview, accepted = [], start, end, today } = {}) {
    const report = { subjectsAdded: 0, classesAdded: 0, holidaysAdded: 0, skipped: [], warnings: [] };
    const bad = (error) => ({ ok: false, error, report });
    const semCode = normSem(code);
    if (!L.CODE_OK.test(semCode)) return bad('Use a short label of letters, numbers, spaces or dashes (up to 24 characters), such as "Fall 2027" or "2027-1".');
    if (!preview || !Array.isArray(preview.classes)) return bad('Read a schedule first (there is no preview).');
    const draft = clone(state || {});
    for (const k of ['subjects', 'plans', 'semesters', 'scheduleChanges', 'academicCalendars']) if (!Array.isArray(draft[k])) draft[k] = [];
    if (!Array.isArray(draft.carryOver)) draft.carryOver = [];
    if (!Array.isArray(draft.modeLog)) draft.modeLog = [];
    const dayToday = today || C.isoDay();
    const sem = draft.semesters.find((s) => s.id === semCode) || null;
    const calId = calendarId || sem?.calendarId || semCode;
    const cal = draft.academicCalendars.find((c) => c.id === calId) || null;
    const u = cal ? (cal.understood || K.understand(cal)) : null;
    if (!cal) report.warnings.push(`No saved calendar "${calId}": class dates come from the semester or the dates you gave, and no holidays were added.`);
    const classesStart = sem?.classesStart || start || u?.classesStart || null, classesEnd = sem?.classesEnd || end || u?.classesEnd || null;
    if (!classesStart || !classesEnd) report.warnings.push('The first and last day of classes are not known; the semester dates are used.');
    const semStart = sem?.start || start || u?.periodStart || classesStart, semEnd = sem?.end || end || u?.periodEnd || classesEnd;
    if (!sem && (!semStart || !semEnd)) return bad('The semester dates are unknown. Import the academic calendar first, or give a start and end date.');
    if (sem && !['planned', 'active'].includes(sem.status)) return bad(`${sem.name} is ${sem.status.replace('_', ' ')}; classes can only be added to a planned or active semester.`);
    const termStart = classesStart || semStart, termEnd = classesEnd || semEnd;

    const setup = toSetup(preview, { code: semCode, term: { start: termStart, end: termEnd }, accepted });
    for (const s of setup.skipped) report.skipped.push({ what: s.name || s.classId, reason: s.reason });
    if (!setup.classes.length) return bad('No class could be registered: every row needs review or is incomplete.');
    // Unique subject ids across the whole state (a retake of a failed subject gets its own record in the new semester).
    const used = new Set(draft.subjects.map((x) => x.id)), remap = new Map();
    for (const s of setup.subjects) { let id = s.id; for (let n = 2; used.has(id); n++) id = `${s.id}-${n}`; used.add(id); remap.set(s.id, id); s.id = id; }
    for (const c of setup.classes) c.subject = remap.get(c.subject);
    const view = { subjects: draft.subjects.filter((x) => x.semesterId === semCode), plans: draft.plans.filter((p) => p.semesterId === semCode), settings: draft.settings, goals: [] };
    const records = C.setupRecords(setup, view, { today: dayToday });
    for (const p of records.problems) report.warnings.push(p);
    for (const s of records.subjects) s.source = 'university-schedule';
    const fresh = new Set(records.subjects.map((x) => plain(x.name)));
    for (const s of setup.subjects) if (!fresh.has(plain(s.name))) report.skipped.push({ what: s.name, reason: 'already in this semester (never changed or duplicated)' });
    const fixed = (p) => ({ ...p, source: 'university-schedule', repeatUntil: termEnd });
    records.plans = records.plans.map(fixed);

    const before = draft.plans.length;
    let created = false;
    if (sem) {
      const r = L.addToPlanned(draft, semCode, { subjects: records.subjects, plans: records.plans });
      if (!r.ok) return bad(r.error);
      report.subjectsAdded = r.added;
      if (!sem.classesStart && classesStart) sem.classesStart = classesStart;
      if (!sem.classesEnd && classesEnd) sem.classesEnd = classesEnd;
      if (!sem.calendarId && cal) sem.calendarId = cal.id;
    } else {
      const r = L.registerSemester(draft, { code: semCode, start: semStart, end: semEnd }, records);
      if (!r.ok) return bad(r.error);
      created = true; report.subjectsAdded = records.subjects.length;
      Object.assign(r.semester, { ...(classesStart ? { classesStart } : {}), ...(classesEnd ? { classesEnd } : {}), ...(cal ? { calendarId: cal.id } : {}), source: 'university-schedule', scheduleSource: preview.source || '' });
    }
    const added = draft.plans.slice(before);
    for (const p of added) p.repeatUntil = termEnd;
    report.classesAdded = added.length;
    if (!added.length) report.warnings.push('Nothing new was added: these subjects and classes are already in the semester.');
    if (sem && !sem.scheduleSource && added.length) sem.scheduleSource = preview.source || '';

    // Holidays: only on weekdays that now have a class, only inside the class period, once per date.
    if (cal && added.length) {
      const weekdays = new Set(added.map((p) => Number(p.weekday)));
      const have = new Set(draft.scheduleChanges.filter((c) => c.kind === 'holiday').map((c) => c.date));
      for (const h of K.holidayDates({ events: cal.events })) {
        if (!weekdays.has(weekdayOf(h.date)) || have.has(h.date)) continue;
        if (termStart && h.date < termStart) continue;
        if (termEnd && h.date > termEnd) continue;
        draft.scheduleChanges.push({ id: `cal-${cal.id}-${h.date}`, kind: 'holiday', date: h.date, name: h.name, calendarId: cal.id });
        have.add(h.date); report.holidaysAdded++;
      }
    }
    const v = C.validateState(draft, { schema: draft.schema ?? 1 });
    if (!v.ok) return bad(`The result did not pass the data check, so nothing was changed (${v.problems.slice(0, 2).join(' ')}).`);
    report.semesterId = semCode; report.created = created;
    return { ok: true, state: draft, report };
  }

  return { parseSchedule, describeProblem, plural, correct, toSetup, buildSemesterFromSchedule, parseWeekdays, parseTime, parseRange, csvRows, ZONE };
});

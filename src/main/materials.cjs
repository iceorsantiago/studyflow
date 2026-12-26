// Course materials: catalogue a folder, extract text from documents, watch for changes.
const fs = require('node:fs');
const path = require('node:path');

const CATALOGUED = new Set(['.pdf', '.docx', '.pptx', '.xlsx', '.xls', '.csv', '.txt', '.md', '.png', '.jpg', '.jpeg', '.tif', '.tiff']);
const PLAIN_TEXT = new Set(['.txt', '.md', '.csv']);
const MAX_EXTRACT_BYTES = 100 * 1024 * 1024;
const MAX_FILES = 20000;
// pdf.js wants a base "URL" ending in '/' and, under Node, reads `${base}${name}` with fs. Forward slashes work for both on
// Windows too; a trailing backslash made pdf.js refuse every PDF there ("Invalid factory url").
const STANDARD_FONTS = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts').split(path.sep).join('/') + '/';

// pdf.js loads the native @napi-rs/canvas whenever it runs under Node. Inside Electron's main process that addon
// aborts the whole app (SIGTRAP; Electron's V8 sandbox does not allow its external buffers), so any PDF in the
// materials folder crashed the app. Text extraction never draws, so inside Electron the module is refused and
// pdf.js carries on without it (it only warns).
if (process.versions.electron) {
  const Module = require('node:module');
  if (!Module.__studyflowNoCanvas) {
    const resolve = Module._resolveFilename;
    Module._resolveFilename = function (request, ...rest) {
      if (request === '@napi-rs/canvas' || String(request).startsWith('@napi-rs/canvas-')) throw new Error('The native canvas is not used inside the app (text extraction only).');
      return resolve.call(this, request, ...rest);
    };
    Module.__studyflowNoCanvas = true;
  }
}

function scan(folder) {
  const files = [];
  const seen = new Set();
  const walk = (dir) => {
    let real;
    try { real = fs.realpathSync(dir); } catch { return; }
    if (seen.has(real)) return; // symlink loops
    seen.add(real);
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } // unreadable subfolder: skip, keep going
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      if (entry.name.startsWith('.')) continue; // hidden files and folders (.git, .Trash-1000, editor swap files)
      const full = path.join(dir, entry.name);
      let stat;
      try { stat = fs.statSync(full); } catch { continue; } // dangling symlink
      if (stat.isDirectory()) walk(full);
      else if (stat.isFile() && CATALOGUED.has(path.extname(entry.name).toLowerCase())) {
        files.push({ path: full, name: entry.name, extension: path.extname(entry.name).toLowerCase(), size: stat.size, modifiedAt: stat.mtime.toISOString() });
      }
    }
  };
  walk(folder);
  return files;
}

async function extractText(fullPath) {
  const ext = path.extname(fullPath).toLowerCase();
  try {
    if (fs.statSync(fullPath).size > MAX_EXTRACT_BYTES) return { supported: false, text: '', reason: 'File is larger than the 100 MB extraction limit.' };
    if (PLAIN_TEXT.has(ext)) return { supported: true, text: fs.readFileSync(fullPath, 'utf8') };
    if (ext === '.docx') {
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ path: fullPath });
      return { supported: true, text: result.value || '' };
    }
    if (ext === '.pdf') {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(fullPath)), isEvalSupported: false, standardFontDataUrl: STANDARD_FONTS, verbosity: 0 });
      const document = await task.promise;
      const pages = [];
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
        const page = await document.getPage(pageNumber);
        const content = await page.getTextContent();
        const line = content.items.map((item) => item.str || '').filter(Boolean).join(' ');
        if (line.trim()) pages.push(`Page ${pageNumber}: ${line}`);
      }
      try { await task.destroy(); } catch {}
      const text = pages.join('\n\n');
      return text.trim().length > 20 ? { supported: true, text } : { supported: false, text: '', reason: 'PDF has no selectable text; OCR is not configured.' };
    }
    if (ext === '.xlsx' || ext === '.xls') {
      // Only real workbooks (zip for .xlsx, OLE for .xls): the library would otherwise read any bytes as text.
      const head = Buffer.alloc(4); const fd = fs.openSync(fullPath, 'r'); try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
      if (!(head[0] === 0x50 && head[1] === 0x4b) && !(head[0] === 0xd0 && head[1] === 0xcf)) return { supported: false, text: '', reason: 'The file is damaged or is not a real spreadsheet.' };
      const XLSX = require('xlsx');
      const workbook = XLSX.readFile(fullPath, { cellDates: true });
      return { supported: true, text: workbook.SheetNames.map((name) => `Sheet: ${name}\n${XLSX.utils.sheet_to_csv(workbook.Sheets[name])}`).join('\n\n') };
    }
    if (ext === '.pptx') {
      const JSZip = require('jszip');
      const zip = await JSZip.loadAsync(fs.readFileSync(fullPath));
      const slideNo = (name) => Number(name.match(/slide(\d+)/)[1]);
      const slides = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => slideNo(a) - slideNo(b));
      const chunks = [];
      for (const name of slides) {
        const xml = await zip.files[name].async('string');
        const text = [...xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')).join(' ');
        chunks.push(`${slideNo(name)}: ${text}`);
      }
      return { supported: true, text: chunks.join('\n') };
    }
    return { supported: false, text: '', reason: ['.png', '.jpg', '.jpeg', '.tif', '.tiff'].includes(ext) ? 'Image OCR is not configured in this build.' : 'This file type is catalogued but not extracted.' };
  } catch (error) { return { supported: false, text: '', reason: plainReason(error, ext) }; }
}

// Extraction failures in words a person can act on.
function plainReason(error, ext) {
  const m = String(error?.message || error || '');
  if (/password/i.test(m) || error?.name === 'PasswordException') return 'This file is password-protected. Save an unprotected copy to index it.';
  if (/central directory|is this a zip|zip file|corrupted zip|end of data/i.test(m)) return `The file is damaged or is not a real ${ext} file.`;
  if (/Invalid PDF|PDF header|XRef|FormatError/i.test(m)) return 'The PDF is damaged and could not be read.';
  if (/EACCES|EPERM/.test(m)) return 'This file cannot be read (permission denied).';
  return `The text could not be extracted (${m.slice(0, 80)}).`;
}

function readText(fullPath) {
  if (!PLAIN_TEXT.has(path.extname(fullPath).toLowerCase())) return { text: '', supported: false };
  try { return { text: fs.readFileSync(fullPath, 'utf8'), supported: true }; }
  catch (error) { return { text: '', supported: false, error: error.message }; }
}

/** Recursive watch (inotify on Linux). Returns a closer, or null when the folder cannot be watched. */
const MAX_WATCHED_DIRS = 4000;
// Watches every readable folder under the materials folder (Node's recursive mode does the same on Linux, but one
// unreadable subfolder made it fail as a whole). Folders created later are added; symlink loops are skipped; at
// most MAX_WATCHED_DIRS folders (each costs one inotify watch).
function watch(folder, onChange, log) {
  if (!folder || !fs.existsSync(folder)) return null;
  const watchers = new Map(), seen = new Set();
  let skipped = 0;
  const add = (dir) => {
    if (watchers.size >= MAX_WATCHED_DIRS) return;
    let real; try { real = fs.realpathSync(dir); } catch { return; }
    if (seen.has(real)) return;
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { skipped++; return; }
    seen.add(real);
    try {
      const w = fs.watch(dir, (eventType, filename) => {
        if (!filename) return;
        const full = path.join(dir, filename.toString()), rel = path.relative(folder, full);
        if (rel.split(path.sep).some((p) => p.startsWith('.'))) return;
        if (eventType === 'rename') { try { if (fs.statSync(full).isDirectory()) add(full); } catch {} }
        onChange({ eventType, filename: rel });
      });
      w.on('error', () => { watchers.delete(dir); });
      watchers.set(dir, w);
    } catch (error) { log?.warn('folder watch failed', { dir, error: error.code || error.message }); return; }
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.')) add(path.join(dir, e.name));
  };
  add(folder);
  if (!watchers.size) return null;
  if (skipped || watchers.size >= MAX_WATCHED_DIRS) log?.warn('folder watch partial', { folders: watchers.size, unreadable: skipped, capped: watchers.size >= MAX_WATCHED_DIRS });
  return { close: () => { for (const w of watchers.values()) { try { w.close(); } catch {} } watchers.clear(); } };
}

module.exports = { scan, extractText, readText, watch, CATALOGUED };

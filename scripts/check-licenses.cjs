#!/usr/bin/env node
// Fails when a package that ships with the app (production dependency, at any depth) has a licence outside
// the allow-list below, or none. Run by CI and by hand: node scripts/check-licenses.cjs
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const ALLOWED = ['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BSD', '0BSD', 'Unlicense', 'BlueOak-1.0.0', 'CC0-1.0', 'Python-2.0', 'Zlib'];
const ok = (spdx) => String(spdx || '').replace(/[()]/g, '').split(/\s+OR\s+/i).some((part) => part.split(/\s+AND\s+/i).every((x) => ALLOWED.includes(x.trim())));
const dirs = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], { cwd: path.join(__dirname, '..'), encoding: 'utf8' }).trim().split('\n').slice(1);
const rows = dirs.map((dir) => { const p = require(path.join(dir, 'package.json')); const lic = typeof p.license === 'string' ? p.license : (p.license?.type || (Array.isArray(p.licenses) ? p.licenses.map((l) => l.type || l).join(' OR ') : '')); return { name: p.name, version: p.version, license: lic }; });
const bad = rows.filter((r) => !ok(r.license));
for (const r of rows) console.log(`${ok(r.license) ? 'ok ' : 'BAD'}  ${r.license || '(none)'}  ${r.name}@${r.version}`);
console.log(`\n${rows.length} packages, ${bad.length} not allowed`);
process.exit(bad.length ? 1 : 0);

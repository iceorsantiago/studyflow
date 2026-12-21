#!/usr/bin/env node
// Writes THIRD_PARTY_NOTICES.txt: every package that ships with the app (production dependencies at any depth)
// with its licence text, plus a pointer to Electron's and Chromium's own notices (LICENSE, LICENSES.chromium.html
// next to the binary). Run before packaging: node scripts/third-party-notices.cjs
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const dirs = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], { cwd: root, encoding: 'utf8' }).trim().split('\n').slice(1);
const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const seen = new Set(), parts = [];
for (const dir of dirs) {
  const p = require(path.join(dir, 'package.json')), key = `${p.name}@${p.version}`;
  if (seen.has(key)) continue; seen.add(key);
  const lic = (d) => { const f = fs.readdirSync(d).find((n) => /^(licen[cs]e|copying)(\.|$)/i.test(n)); return f ? fs.readFileSync(path.join(d, f), 'utf8').trim() : null; };
  let text = lic(dir), note = '';
  if (!text && p.name.startsWith('@napi-rs/canvas-')) { const base = path.join(dir, '..', 'canvas'); if (fs.existsSync(base)) { text = lic(base); note = 'Platform binary of @napi-rs/canvas; licence text taken from @napi-rs/canvas.\n\n'; } }
  if (!text && p.license === 'MIT') {
    const who = typeof p.author === 'string' ? p.author.replace(/\s*<[^>]*>|\s*\([^)]*\)/g, '') : (p.author && p.author.name) || '';
    note = `The package ships no licence file; its package.json declares MIT. Standard MIT text follows${who ? `, with the author named in package.json` : ' (no author named in package.json)'}.\n\n`;
    text = `MIT License\n\nCopyright (c) ${who || 'the authors of ' + p.name}\n\n${MIT_BODY}`;
  }
  if (!text) text = `(${p.license || 'no licence file'}; see the package's repository)`;
  if (/GPL/.test(String(p.license)) && /MIT/.test(String(p.license))) note += `Dual licensed (${p.license}); StudyFlow elects the MIT licence.\n\n`;
  text = note + text;
  parts.push(`${'='.repeat(78)}\n${key}  ·  ${typeof p.license === 'string' ? p.license : 'see below'}${p.repository ? `  ·  ${typeof p.repository === 'string' ? p.repository : p.repository.url}` : ''}\n${'-'.repeat(78)}\n${text}\n`);
}
const head = `StudyFlow includes the following third-party software.

ELECTRON AND CHROMIUM
The packaged app is built on Electron (MIT) and Chromium (BSD-3-Clause and many other licences). Their full notices are in the application folder next to the binary: LICENSE (Electron) and LICENSES.chromium.html (Chromium and everything it bundles, including FFmpeg, V8 and Skia). Those files are the authoritative notice for that part.

VENDORED FILES (vendor/)
vendor/xlsx-0.20.3.tgz: SheetJS Community Edition 0.20.3 (Apache-2.0), the spreadsheet reader, taken from the SheetJS CDN because npm no longer carries current releases. It is installed as the package "xlsx" and its licence text is listed below.

JSZIP
jszip is offered under "MIT OR GPL-3.0-or-later". StudyFlow elects the MIT licence.

OPTIONAL DOWNLOADS (not part of this package)
These are fetched only when you ask for voice input, from a pinned address and verified by checksum (src/main/voice.cjs). Two speech models are offered, and only one is needed:
- whisper.cpp v1.9.5, the speech engine (MIT, Copyright (c) The ggml authors). It is compiled on your computer from the source archive.
- "Standard" model: OpenAI Whisper small in ggml format (ggml-small.bin). Whisper weights are released by OpenAI under the MIT licence (Copyright (c) 2022 OpenAI).
- "Accurate" model: OpenAI Whisper large-v3-turbo, 5-bit quantised (ggml-large-v3-turbo-q5_0.bin). Same MIT licence for the weights, converted by the whisper.cpp project.
The models are distributed as converted files; the licence note comes from the upstream releases and was not re-verified against the files.

NODE PACKAGES SHIPPED WITH THE APP
`;
fs.writeFileSync(path.join(root, 'THIRD_PARTY_NOTICES.txt'), head + parts.sort().join('\n'));
console.log(`THIRD_PARTY_NOTICES.txt: ${parts.length} packages`);

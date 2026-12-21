// Renders the brand PNGs from the three SVG logos with Electron (no extra dependencies):
//   assets/icon.png (512, rounded dark squircle with soft glow, logo L2), assets/icon.ico (multi-size),
//   assets/tray-16.png, tray-22.png, tray-32.png (logo L1, heavier stroke so it stays legible).
// Usage: npx electron assets/make-brand.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {}); // stay alive between renders
const body = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/^[\s\S]*?>/, '').replace(/<\/svg>\s*$/, '');

async function render(html, w, h) {
  const win = new BrowserWindow({ show: false, width: w, height: h, useContentSize: true, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
  await new Promise((r) => setTimeout(r, 400));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
  win.destroy();
  await new Promise((r) => setTimeout(r, 300));
  return img;
}
const squircle = (n) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${n}" height="${n}"><defs>
<radialGradient id="g" cx=".5" cy=".45" r=".65"><stop offset="0" stop-color="#7C3AED" stop-opacity=".45"/><stop offset="1" stop-color="#7C3AED" stop-opacity="0"/></radialGradient>
<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1B1030"/><stop offset="1" stop-color="#0B0614"/></linearGradient></defs>
<rect x="16" y="16" width="480" height="480" rx="112" fill="url(#b)" stroke="#2E1B52" stroke-width="6"/>
<rect x="16" y="16" width="480" height="480" rx="112" fill="url(#g)"/>
<g transform="translate(96 78) scale(5)" fill="none" stroke="#C4B5FD" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${body('logo-sleeping.svg')}</g>
<path d="M150 452 Q184 428 218 452 T286 452 T354 452" fill="none" stroke="#67E8F9" stroke-width="10" stroke-linecap="round" opacity=".9" transform="translate(-30 -26)"/></svg>`;
const tray = (n, sw) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${n}" height="${n}" fill="none" stroke="#F8F6FF" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body('logo-laptop.svg')}</svg>`;

app.whenReady().then(async () => {
  const big = await render(`<body style="margin:0;background:transparent">${squircle(512)}</body>`, 512, 512);
  fs.writeFileSync(path.join(__dirname, 'icon.png'), big.toPNG());
  for (const [n, sw] of [[16, 5], [22, 4.6], [32, 4]]) {
    // drawn at 256 px (a tiny window cannot load) and scaled down
    const img = await render(`<body style="margin:0;background:transparent">${tray(256, sw)}</body>`, 256, 256);
    fs.writeFileSync(path.join(__dirname, `tray-${n}.png`), img.resize({ width: n, height: n, quality: 'best' }).toPNG());
  }
  const sizes = [256, 128, 64, 48, 32, 16];
  const pngs = sizes.map((s) => ({ s, buf: big.resize({ width: s, height: s, quality: 'best' }).toPNG() }));
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const dir = pngs.map(({ s, buf }) => {
    const e = Buffer.alloc(16); e[0] = s === 256 ? 0 : s; e[1] = s === 256 ? 0 : s;
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(buf.length, 8); e.writeUInt32LE(offset, 12); offset += buf.length; return e;
  });
  fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([head, ...dir, ...pngs.map((p) => p.buf)]));
  app.quit();
});

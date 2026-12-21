// Renders an SVG logo to PNGs with Electron and packs them into icon.ico.
// Usage: npx electron assets/make-icons.cjs [svg-path]   (default: assets/logo.svg)
// Preview all options as one image: npx electron assets/make-icons.cjs --sheet
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const sizes = [256, 128, 64, 48, 32, 16];
app.disableHardwareAcceleration();

async function render(html, w, h) {
  const win = new BrowserWindow({ show: false, width: w, height: h, useContentSize: true, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
  await new Promise(r => setTimeout(r, 500));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
  win.destroy();
  return img;
}
const dataUri = (svg) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');

app.whenReady().then(async () => {
  const arg = process.argv.slice(2).find(a => !a.startsWith('--'));
  if (process.argv.includes('--sheet')) {
    const dir = path.join(__dirname, 'options');
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.svg')).sort();
    const cells = files.map(f => `<div style="text-align:center;font:600 14px Segoe UI;color:#ddd"><img src="${dataUri(fs.readFileSync(path.join(dir, f), 'utf8'))}" width="240" height="240" style="display:block"><div style="margin-top:6px">${f.replace('.svg', '')}</div></div>`).join('');
    const w = 3 * 260 + 20, h = Math.ceil(files.length / 3) * 290 + 20;
    const img = await render(`<html><body style="margin:0;background:#1b1b1d;padding:10px;display:grid;grid-template-columns:repeat(3,250px);gap:20px 10px">${cells}</body></html>`, w, h);
    fs.writeFileSync(path.join(__dirname, 'options-sheet.png'), img.toPNG());
    return app.quit();
  }
  const svgPath = arg ? path.resolve(arg) : path.join(__dirname, 'logo.svg');
  const svg = fs.readFileSync(svgPath, 'utf8');
  const big = await render(`<html><body style="margin:0;background:transparent"><img src="${dataUri(svg)}" width="256" height="256" style="display:block"></body></html>`, 256, 256);
  fs.writeFileSync(path.join(__dirname, 'icon.png'), big.toPNG());
  const pngs = sizes.map(s => ({ s, buf: s === 256 ? big.toPNG() : big.resize({ width: s, height: s, quality: 'best' }).toPNG() }));
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const dir = pngs.map(({ s, buf }) => {
    const e = Buffer.alloc(16); e[0] = s === 256 ? 0 : s; e[1] = s === 256 ? 0 : s;
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(buf.length, 8); e.writeUInt32LE(offset, 12); offset += buf.length; return e;
  });
  fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([head, ...dir, ...pngs.map(p => p.buf)]));
  app.quit();
});

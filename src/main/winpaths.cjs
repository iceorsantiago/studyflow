// Checks for paths that come from the page, written for Windows rules but runnable (and tested) on any host:
// they work on the string with path.win32. On other platforms the check is a no-op. Plain Node.
//   - device namespaces (\\.\ and \\?\) and the NT object paths behind them
//   - drive-relative (C:foo) and drive-less rooted (\foo) paths, whose meaning depends on the process
//   - reserved device names (CON, PRN, AUX, NUL, COM1-9, LPT1-9), with or without an extension
//   - alternate data streams (file.txt:stream) and characters Windows refuses
//   - names with a trailing dot or space, which Windows silently strips, so two names can mean one file
const path = require('node:path');

const RESERVED = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\..*)?$/i;

/** Returns a reason string when the Windows path must be refused, otherwise ''. */
function windowsPathProblem(value, platform = process.platform) {
  if (platform !== 'win32') return '';
  const text = String(value);
  if (text.includes('\0')) return 'The path contains a NUL character.';
  if (/^[\\/]{2}[.?][\\/]/.test(text)) return 'Device paths (\\\\.\\ or \\\\?\\) are not accepted.';
  const parsed = path.win32.parse(text);
  const root = parsed.root; // 'C:\', '\\server\share\', '\', 'C:' or ''
  if (!root) return 'Expected an absolute path.';
  if (/^[A-Za-z]:$/.test(root)) return 'A path relative to a drive (C:folder) is not accepted.';
  if (/^[\\/]$/.test(root)) return 'A path without a drive letter is not accepted.';
  const rest = text.slice(root.length);
  if (/[<>"|?*:]/.test(rest)) return 'The path contains a character Windows does not allow (or an alternate data stream).';
  for (const part of rest.split(/[\\/]+/)) {
    if (!part || part === '.' || part === '..') continue;
    if (RESERVED.test(part)) return `"${part}" is a reserved Windows device name.`;
    if (/[. ]$/.test(part)) return `"${part}" ends with a dot or a space, which Windows removes.`;
  }
  return '';
}

module.exports = { windowsPathProblem };

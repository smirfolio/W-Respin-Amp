'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SHORTCUT_FILENAME = 'W-Respin-Amp.desktop';
const APP_ID = 'w-respin-amp';
const APP_NAME = 'W-Respin-Amp';
const COMMENT = 'A multiplatform Winamp Classic MP3 player like built with Electron and Web Audio';

const EXEC_RESERVED = /[\s"'\\><~|&;$*?#()`]/;

function escapeExecArgument(value) {
  const text = String(value);
  const percentEscaped = text.replace(/%/g, '%%');
  if (text === '' || !EXEC_RESERVED.test(text)) return percentEscaped;
  let escaped = '';
  for (const character of percentEscaped) {
    if ('"`$\\'.includes(character)) escaped += `\\${character}`;
    else escaped += character;
  }
  return `"${escaped}"`;
}

function escapeDesktopValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}

function buildDesktopEntry({ executable, iconPath, arguments: args = [] }) {
  const command = [escapeExecArgument(executable), ...args.map(escapeExecArgument), '%U'].join(' ');
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    `Name=${APP_NAME}`,
    `Comment=${COMMENT}`,
    `Exec=${command}`,
  ];
  if (iconPath) lines.push(`Icon=${escapeDesktopValue(iconPath)}`);
  lines.push('Terminal=false', 'Categories=AudioVideo;', `StartupWMClass=${APP_ID}`);
  return lines.join('\n') + '\n';
}

// Reads the first argument of the first Exec= line, undoing the quoting that
// buildDesktopEntry() applies. Returns null when the file has no usable Exec.
function readExecutable(contents) {
  const line = String(contents).split(/\r?\n/).find((candidate) => candidate.startsWith('Exec='));
  if (!line) return null;
  const value = line.slice('Exec='.length).trimStart();
  if (!value) return null;
  let index = 0;
  let result = '';
  const quoted = value[0] === '"';
  if (quoted) index = 1;
  while (index < value.length) {
    const character = value[index];
    if (quoted && character === '"') return result;
    if (!quoted && /\s/.test(character)) return result;
    if (character === '\\' && index + 1 < value.length) {
      const next = value[index + 1];
      if (next === '"' || next === '`' || next === '$' || next === '\\') {
        result += next;
        index += 2;
        continue;
      }
      if (!quoted) {
        result += next;
        index += 2;
        continue;
      }
    }
    if (character === '%' && value[index + 1] === '%') {
      result += '%';
      index += 2;
      continue;
    }
    result += character;
    index += 1;
  }
  return quoted ? null : result;
}

function sameExecutable(first, second) {
  if (!first || !second) return false;
  return path.resolve(first) === path.resolve(second);
}

// Keeps the desktop launcher in sync with the current executable. The shortcut
// is created when absent and rewritten when its Exec target is missing or
// points at a different path (for example after the user moved the AppImage).
function syncLinuxShortcut({ desktopDir, executable, iconPath, iconPng, arguments: args = [] }) {
  if (!desktopDir) throw new Error('desktopDir is required');
  if (!executable) throw new Error('executable is required');

  fs.mkdirSync(desktopDir, { recursive: true });
  const shortcutPath = path.join(desktopDir, SHORTCUT_FILENAME);
  const desired = buildDesktopEntry({ executable, iconPath, arguments: args });

  let contents = null;
  try {
    contents = fs.readFileSync(shortcutPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const currentExecutable = contents === null ? null : readExecutable(contents);
  const unchanged = contents !== null && sameExecutable(currentExecutable, executable);
  if (!unchanged) fs.writeFileSync(shortcutPath, desired, { mode: 0o755 });
  fs.chmodSync(shortcutPath, 0o755);

  // A launcher is only useful if its icon also exists. Png is a lazy factory so
  // the icon is rasterized only when the file is missing.
  if (iconPath && iconPng && !fs.existsSync(iconPath)) {
    fs.mkdirSync(path.dirname(iconPath), { recursive: true });
    fs.writeFileSync(iconPath, typeof iconPng === 'function' ? iconPng() : iconPng, { mode: 0o644 });
  }

  return {
    status: contents === null ? 'created' : unchanged ? 'unchanged' : 'updated',
    shortcutPath,
    executable,
  };
}

module.exports = {
  SHORTCUT_FILENAME,
  buildDesktopEntry,
  escapeExecArgument,
  readExecutable,
  syncLinuxShortcut,
};

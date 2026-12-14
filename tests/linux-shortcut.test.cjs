'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  SHORTCUT_FILENAME,
  buildDesktopEntry,
  readExecutable,
  syncLinuxShortcut,
} = require('../src/linux-shortcut.cjs');

function makeDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'winamp-shortcut-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function readShortcut(directory) {
  return fs.readFileSync(path.join(directory, SHORTCUT_FILENAME), 'utf8');
}

test('creates an executable desktop shortcut and icon when missing', (t) => {
  const directory = makeDirectory(t);
  const iconDirectory = path.join(directory, 'icons');
  const iconPath = path.join(iconDirectory, 'w-respin-amp.png');
  const result = syncLinuxShortcut({
    desktopDir: directory,
    executable: '/opt/W-Respin-Amp/W-Respin-Amp-1.0.0.AppImage',
    iconPath,
    iconPng: Buffer.from('png'),
    arguments: ['--no-sandbox'],
  });

  assert.equal(result.status, 'created');
  const contents = readShortcut(directory);
  assert.match(contents, /^\[Desktop Entry\]$/m);
  assert.match(contents, /^Name=W-Respin-Amp$/m);
  assert.ok(contents.includes(`Icon=${iconPath}`));
  assert.match(contents, /^Exec=\/opt\/W-Respin-Amp\/W-Respin-Amp-1\.0\.0\.AppImage --no-sandbox %U$/m);
  assert.equal(fs.statSync(path.join(directory, SHORTCUT_FILENAME)).mode & 0o111, 0o111);
  assert.equal(fs.readFileSync(iconPath, 'utf8'), 'png');
});

test('leaves a correct shortcut untouched and does not rewrite the icon', (t) => {
  const directory = makeDirectory(t);
  const iconPath = path.join(directory, 'icons', 'w-respin-amp.png');
  const options = {
    desktopDir: directory,
    executable: '/usr/local/bin/w-respin-amp',
    iconPath,
    iconPng: Buffer.from('png'),
  };
  assert.equal(syncLinuxShortcut(options).status, 'created');
  fs.appendFileSync(path.join(directory, SHORTCUT_FILENAME), '# user customization\n');
  let rasterized = 0;
  const result = syncLinuxShortcut({ ...options, iconPng: () => { rasterized += 1; return Buffer.from('new'); } });

  assert.equal(result.status, 'unchanged');
  assert.match(readShortcut(directory), /# user customization/);
  assert.equal(rasterized, 0);
  assert.equal(fs.readFileSync(iconPath, 'utf8'), 'png');
});

test('rewrites the shortcut when the executable moved', (t) => {
  const directory = makeDirectory(t);
  const iconPath = path.join(directory, 'icons', 'w-respin-amp.png');
  const first = syncLinuxShortcut({
    desktopDir: directory,
    executable: '/home/user/Downloads/W-Respin-Amp-1.0.0.AppImage',
    iconPath,
    iconPng: Buffer.from('png'),
  });
  assert.equal(first.status, 'created');

  const moved = '/home/user/Applications/W-Respin-Amp-1.0.0.AppImage';
  const second = syncLinuxShortcut({
    desktopDir: directory,
    executable: moved,
    iconPath,
    iconPng: Buffer.from('png'),
  });

  assert.equal(second.status, 'updated');
  assert.equal(second.executable, moved);
  assert.ok(readShortcut(directory).includes(`Exec=${moved} %U`));
});

test('rewrites a shortcut whose Exec line is missing or unusable', (t) => {
  const directory = makeDirectory(t);
  fs.writeFileSync(path.join(directory, SHORTCUT_FILENAME), '[Desktop Entry]\nName=Broken\n');
  const result = syncLinuxShortcut({
    desktopDir: directory,
    executable: '/opt/w-respin-amp',
    iconPath: null,
  });
  assert.equal(result.status, 'updated');
  assert.equal(readExecutable(readShortcut(directory)), '/opt/w-respin-amp');
});

test('quotes paths with spaces, percent signs, and shell metacharacters', (t) => {
  const directory = makeDirectory(t);
  const executable = '/home/user/My Apps/100% W-Respin-Amp "$x".AppImage';
  syncLinuxShortcut({
    desktopDir: directory,
    executable,
    iconPath: null,
  });
  const contents = readShortcut(directory);
  assert.ok(contents.includes('Exec="/home/user/My Apps/100%% W-Respin-Amp \\"\\$x\\".AppImage" %U'));
  assert.equal(readExecutable(contents), executable);
  assert.equal(readExecutable(buildDesktopEntry({ executable, iconPath: '/tmp/icon.png' })), executable);
});

test('reads quoted and unquoted Exec fields', () => {
  assert.equal(readExecutable('[Desktop Entry]\nExec="/a b/app" --no-sandbox %U\n'), '/a b/app');
  assert.equal(readExecutable('[Desktop Entry]\nExec=/a/app --flag\n'), '/a/app');
  assert.equal(readExecutable('[Desktop Entry]\nExec=relative/path\n'), 'relative/path');
  assert.equal(readExecutable('[Desktop Entry]\nName=No exec\n'), null);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadMilkdropScripts, moduleDirectories } = require('../src/milkdrop-scripts.cjs');

const appPath = '/app';
const resourcesPath = '/app/resources';

test('development resolves Milkdrop modules from the project node_modules', () => {
  assert.deepEqual(moduleDirectories({ packaged: false, appPath, resourcesPath }), [
    path.join(appPath, 'node_modules'),
  ]);
});

test('packaged builds prefer the unpacked app.asar node_modules', () => {
  assert.deepEqual(moduleDirectories({ packaged: true, appPath, resourcesPath }), [
    path.join(resourcesPath, 'app.asar.unpacked', 'node_modules'),
    path.join(resourcesPath, 'app', 'node_modules'),
    path.join(appPath, 'node_modules'),
  ]);
});

test('missing modules fall back to the next candidate and report optional scripts as null', async () => {
  const requested = [];
  const scripts = await loadMilkdropScripts(
    { packaged: true, appPath, resourcesPath },
    async (directories, segments) => {
      for (const directory of directories) {
        requested.push(path.join(directory, ...segments));
        if (directory.includes('app.asar.unpacked') && segments[0] === 'butterchurn') return 'butterchurn-source';
      }
      return null;
    },
  );
  assert.equal(scripts.butterchurn, 'butterchurn-source');
  assert.equal(scripts.presets, null);
  assert.equal(scripts.converter, null);
  assert.equal(requested.length, 1 + 3 + 3);
});

test('unexpected read errors are surfaced', async () => {
  await assert.rejects(
    loadMilkdropScripts(
      { packaged: false, appPath, resourcesPath },
      async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
    ),
    /denied/,
  );
});

test('the installed Milkdrop dependencies can be read', async () => {
  const scripts = await loadMilkdropScripts({
    packaged: false,
    appPath: path.resolve(__dirname, '..'),
    resourcesPath: '',
  });
  assert.match(scripts.butterchurn, /createVisualizer/);
  assert.match(scripts.presets, /export default|default:|__esModule/);
  assert.match(scripts.converter, /convertPreset/);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { LibraryStore, collectMp3Files, sanitizeState } = require('../src/library-store.cjs');

async function temporaryDirectory(t) {
  const directory = await fs.mkdtemp(path.join(process.env.TMPDIR || '.', 'winamp-store-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('playlist create, rename, switch, settings, and delete persist across reload', async (t) => {
  const directory = await temporaryDirectory(t);
  const file = path.join(directory, 'playlists.json');
  const store = new LibraryStore(file);
  const initial = await store.load();
  const { result: created } = await store.createPlaylist('Road Trip');
  await store.renamePlaylist(created.id, 'Night Drive');
  await store.updateSettings({ volume: 37, bands: [90, 80, 70, 60, 50, 40, 30, 20, 10, 0] });
  await store.switchPlaylist(initial.playlists[0].id);
  await store.switchPlaylist(created.id);

  const reloaded = new LibraryStore(file);
  const state = await reloaded.load();
  assert.equal(state.playlists.length, 2);
  assert.equal(state.activePlaylistId, created.id);
  assert.equal(reloaded.activePlaylist().name, 'Night Drive');
  assert.equal(state.settings.volume, 37);
  assert.deepEqual(state.settings.bands, [90, 80, 70, 60, 50, 40, 30, 20, 10, 0]);
  await reloaded.deletePlaylist(created.id);
  assert.equal(reloaded.state.playlists.length, 1);
  assert.equal(reloaded.state.activePlaylistId, initial.playlists[0].id);
});

test('deleting the final playlist leaves one usable empty playlist', async (t) => {
  const directory = await temporaryDirectory(t);
  const store = new LibraryStore(path.join(directory, 'playlists.json'));
  const state = await store.load();
  await store.deletePlaylist(state.activePlaylistId);
  assert.equal(store.state.playlists.length, 1);
  assert.equal(store.activePlaylist().tracks.length, 0);
  assert.ok(store.state.activePlaylistId);
});

test('recursive collection includes only MP3 files and ignores symlink cycles', async (t) => {
  const directory = await temporaryDirectory(t);
  await fs.mkdir(path.join(directory, 'album'));
  await fs.writeFile(path.join(directory, 'z.MP3'), 'fixture');
  await fs.writeFile(path.join(directory, 'skip.wav'), 'fixture');
  await fs.writeFile(path.join(directory, 'album', 'a.mp3'), 'fixture');
  await fs.symlink(directory, path.join(directory, 'album', 'cycle'));
  const files = await collectMp3Files(directory);
  assert.deepEqual(files.map((file) => path.basename(file)), ['a.mp3', 'z.MP3']);
});

test('sanitizeState repairs invalid active ids and clamps playback settings', () => {
  const state = sanitizeState({
    activePlaylistId: 'missing',
    playlists: [{ id: 'valid', name: 'Valid', tracks: [] }],
    settings: { volume: 900, balance: -500, preamp: -5, scale: 9, bands: [200] },
  });
  assert.equal(state.activePlaylistId, 'valid');
  assert.equal(state.settings.volume, 100);
  assert.equal(state.settings.balance, -100);
  assert.equal(state.settings.preamp, 0);
  assert.equal(state.settings.scale, 2);
  assert.equal(state.settings.bands.length, 10);
  assert.equal(state.settings.bands[0], 100);
  assert.equal(state.settings.bands[1], 50);
});

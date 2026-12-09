'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { normalizeTrack, parseM3u, serializeM3u } = require('./library-utils.cjs');

const DEFAULT_SETTINGS = Object.freeze({
  volume: 80,
  balance: 0,
  shuffle: false,
  repeat: false,
  eqOn: true,
  eqAuto: false,
  preamp: 50,
  bands: [50, 50, 50, 50, 50, 50, 50, 50, 50, 50],
  scale: 2,
  skin: 'base',
  lastTrackId: null,
});

function newPlaylist(name = 'Default playlist') {
  return { id: randomUUID(), name, tracks: [] };
}

function initialState() {
  const playlist = newPlaylist();
  return {
    version: 1,
    activePlaylistId: playlist.id,
    playlists: [playlist],
    settings: { ...DEFAULT_SETTINGS, bands: [...DEFAULT_SETTINGS.bands] },
  };
}

function sanitizeState(value) {
  const fallback = initialState();
  if (!value || !Array.isArray(value.playlists)) return fallback;
  const seen = new Set();
  const playlists = value.playlists
    .filter((playlist) => playlist && typeof playlist.id === 'string' && Array.isArray(playlist.tracks))
    .map((playlist) => ({
      id: playlist.id,
      name: String(playlist.name || 'Untitled playlist').slice(0, 120),
      tracks: playlist.tracks.filter((track) => track && track.id && track.path).map(normalizeTrack),
    }))
    .filter((playlist) => {
      if (seen.has(playlist.id)) return false;
      seen.add(playlist.id);
      return true;
    });
  if (!playlists.length) playlists.push(newPlaylist());
  const settings = { ...DEFAULT_SETTINGS, ...(value.settings || {}) };
  settings.bands = DEFAULT_SETTINGS.bands.map((defaultValue, index) => {
    const candidate = Number(settings.bands?.[index]);
    return Number.isFinite(candidate) ? Math.max(0, Math.min(100, candidate)) : defaultValue;
  });
  settings.volume = Math.max(0, Math.min(100, Number(settings.volume) || 0));
  settings.balance = Math.max(-100, Math.min(100, Number(settings.balance) || 0));
  settings.scale = settings.scale === 1 ? 1 : 2;
  settings.skin = typeof settings.skin === 'string' && settings.skin.trim() ? settings.skin.trim().slice(0, 60) : 'base';
  for (const key of ['shuffle', 'repeat', 'eqOn', 'eqAuto']) settings[key] = Boolean(settings[key]);
  settings.preamp = Math.max(0, Math.min(100, Number(settings.preamp) || 0));
  return {
    version: 1,
    activePlaylistId: playlists.some((item) => item.id === value.activePlaylistId)
      ? value.activePlaylistId
      : playlists[0].id,
    playlists,
    settings,
  };
}

async function collectMp3Files(inputPath) {
  const stat = await fs.stat(inputPath);
  if (stat.isFile()) return path.extname(inputPath).toLowerCase() === '.mp3' ? [path.resolve(inputPath)] : [];
  if (!stat.isDirectory()) return [];
  const output = [];
  const entries = await fs.readdir(inputPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const entryPath = path.join(inputPath, entry.name);
    if (entry.isDirectory()) output.push(...await collectMp3Files(entryPath));
    else if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.mp3') output.push(path.resolve(entryPath));
  }
  return output;
}

class LibraryStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = initialState();
  }

  async load() {
    try {
      this.state = sanitizeState(JSON.parse(await fs.readFile(this.filePath, 'utf8')));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        const backup = `${this.filePath}.corrupt-${Date.now()}`;
        try { await fs.rename(this.filePath, backup); } catch { /* Preserve the in-memory fallback. */ }
      }
      this.state = initialState();
      await this.save();
    }
    return this.snapshot();
  }

  snapshot() {
    return structuredClone(this.state);
  }

  activePlaylist() {
    return this.state.playlists.find((playlist) => playlist.id === this.state.activePlaylistId);
  }

  async save() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8');
    await fs.rename(temporary, this.filePath);
  }

  async commit(mutator) {
    const result = await mutator(this.state);
    this.state = sanitizeState(this.state);
    await this.save();
    return { result, state: this.snapshot() };
  }

  async createPlaylist(name) {
    return this.commit((state) => {
      const playlist = newPlaylist(String(name || 'Untitled playlist').trim().slice(0, 120) || 'Untitled playlist');
      state.playlists.push(playlist);
      state.activePlaylistId = playlist.id;
      return playlist;
    });
  }

  async renamePlaylist(id, name) {
    return this.commit((state) => {
      const playlist = state.playlists.find((item) => item.id === id);
      if (!playlist) throw new Error('Playlist not found');
      const clean = String(name || '').trim().slice(0, 120);
      if (!clean) throw new Error('A playlist name is required');
      playlist.name = clean;
    });
  }

  async deletePlaylist(id) {
    return this.commit((state) => {
      const index = state.playlists.findIndex((item) => item.id === id);
      if (index < 0) throw new Error('Playlist not found');
      state.playlists.splice(index, 1);
      if (!state.playlists.length) state.playlists.push(newPlaylist());
      if (state.activePlaylistId === id) state.activePlaylistId = state.playlists[Math.max(0, index - 1)].id;
    });
  }

  async switchPlaylist(id) {
    return this.commit((state) => {
      if (!state.playlists.some((item) => item.id === id)) throw new Error('Playlist not found');
      state.activePlaylistId = id;
    });
  }

  async addPaths(paths, { playlistId } = {}) {
    const files = [];
    for (const input of paths) files.push(...await collectMp3Files(path.resolve(input)));
    const uniqueFiles = [...new Set(files)];
    const { parseFile } = await import('music-metadata');
    const skipped = [];
    const added = [];
    const outcome = await this.commit(async (state) => {
      const playlist = state.playlists.find((item) => item.id === (playlistId || state.activePlaylistId));
      if (!playlist) throw new Error('Playlist not found');
      const existing = new Set(playlist.tracks.map((track) => path.resolve(track.path)));
      for (const filePath of uniqueFiles) {
        if (existing.has(filePath)) {
          skipped.push({ path: filePath, reason: 'duplicate' });
          continue;
        }
        try {
          const [metadata, stat] = await Promise.all([
            parseFile(filePath, { duration: true, skipCovers: true }),
            fs.stat(filePath),
          ]);
          const track = normalizeTrack({
            id: randomUUID(),
            path: filePath,
            title: metadata.common.title || '',
            artist: metadata.common.artist || metadata.common.albumartist || '',
            album: metadata.common.album || '',
            genre: metadata.common.genre || [],
            duration: metadata.format.duration || 0,
            bitrate: metadata.format.bitrate ? metadata.format.bitrate / 1000 : 0,
            sampleRate: metadata.format.sampleRate || 0,
            channels: metadata.format.numberOfChannels || 0,
            size: stat.size,
            mtime: stat.mtimeMs,
          });
          playlist.tracks.push(track);
          existing.add(filePath);
          added.push(track);
        } catch (error) {
          skipped.push({ path: filePath, reason: error.message });
        }
      }
    });
    return { ...outcome, result: { added, skipped } };
  }

  async removeTracks(ids) {
    const selected = new Set(ids);
    return this.commit((state) => {
      const playlist = state.playlists.find((item) => item.id === state.activePlaylistId);
      playlist.tracks = playlist.tracks.filter((track) => !selected.has(track.id));
      if (selected.has(state.settings.lastTrackId)) state.settings.lastTrackId = null;
    });
  }

  async clearTracks({ crop = false, ids = [] } = {}) {
    return this.commit((state) => {
      const playlist = state.playlists.find((item) => item.id === state.activePlaylistId);
      const selected = new Set(ids);
      playlist.tracks = crop ? playlist.tracks.filter((track) => selected.has(track.id)) : [];
      if (!playlist.tracks.some((track) => track.id === state.settings.lastTrackId)) state.settings.lastTrackId = null;
    });
  }

  async reorderTrack(id, targetIndex) {
    return this.commit((state) => {
      const tracks = state.playlists.find((item) => item.id === state.activePlaylistId).tracks;
      const sourceIndex = tracks.findIndex((track) => track.id === id);
      if (sourceIndex < 0) throw new Error('Track not found');
      const [track] = tracks.splice(sourceIndex, 1);
      const index = Math.max(0, Math.min(tracks.length, Number(targetIndex)));
      tracks.splice(index, 0, track);
    });
  }

  async sortTracks(mode = 'title') {
    const { displayTitle } = require('./library-utils.cjs');
    return this.commit((state) => {
      const tracks = state.playlists.find((item) => item.id === state.activePlaylistId).tracks;
      const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      const getters = {
        title: (track) => displayTitle(track),
        artist: (track) => `${track.artist}\0${track.album}\0${track.title}`,
        path: (track) => track.path,
      };
      if (mode === 'duration') tracks.sort((a, b) => a.duration - b.duration || collator.compare(a.path, b.path));
      else if (mode === 'reverse') tracks.reverse();
      else tracks.sort((a, b) => collator.compare((getters[mode] || getters.title)(a), (getters[mode] || getters.title)(b)));
    });
  }

  async updateSettings(patch) {
    return this.commit((state) => {
      state.settings = { ...state.settings, ...patch };
    });
  }

  async importM3u(filePath) {
    const entries = parseM3u(await fs.readFile(filePath, 'utf8'), path.dirname(filePath));
    const existing = [];
    for (const entry of entries) {
      try {
        const stat = await fs.stat(entry.path);
        if (stat.isFile() && path.extname(entry.path).toLowerCase() === '.mp3') existing.push(entry.path);
      } catch { /* Missing playlist entries are ignored, like classic Winamp. */ }
    }
    return this.addPaths(existing);
  }

  serializeActivePlaylist() {
    return serializeM3u(this.activePlaylist());
  }
}

module.exports = {
  DEFAULT_SETTINGS,
  LibraryStore,
  collectMp3Files,
  initialState,
  sanitizeState,
};

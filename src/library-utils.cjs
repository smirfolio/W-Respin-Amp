'use strict';

const path = require('node:path');

function formatTime(seconds, { hours = false, unknown = '0:00' } = {}) {
  if (!Number.isFinite(seconds) || seconds < 0) return unknown;
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (hours || h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function cleanName(filePath) {
  return path.basename(filePath, path.extname(filePath)).replace(/_/g, ' ').trim();
}

function displayTitle(track) {
  const artist = typeof track.artist === 'string' ? track.artist.trim() : '';
  const title = typeof track.title === 'string' ? track.title.trim() : '';
  if (artist && title) return `${artist} - ${title}`;
  return title || artist || cleanName(track.path || 'Unknown');
}

function normalizeTrack(track) {
  return {
    id: String(track.id),
    path: path.resolve(String(track.path)),
    title: typeof track.title === 'string' ? track.title : '',
    artist: typeof track.artist === 'string' ? track.artist : '',
    album: typeof track.album === 'string' ? track.album : '',
    genre: Array.isArray(track.genre) ? track.genre.filter(Boolean).map(String) : [],
    duration: Number.isFinite(track.duration) && track.duration >= 0 ? track.duration : 0,
    bitrate: Number.isFinite(track.bitrate) ? Math.round(track.bitrate) : 0,
    sampleRate: Number.isFinite(track.sampleRate) ? Math.round(track.sampleRate) : 0,
    channels: Number.isFinite(track.channels) ? Math.round(track.channels) : 0,
    size: Number.isFinite(track.size) ? track.size : 0,
    mtime: Number.isFinite(track.mtime) ? track.mtime : 0,
  };
}

function parseM3u(contents, baseDirectory = '.') {
  const tracks = [];
  let extended = null;
  for (const rawLine of String(contents).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const match = line.match(/^#EXTINF:\s*(-?\d+(?:\.\d+)?)?\s*,(.*)$/);
      extended = match ? { duration: Number(match[1]), title: match[2].trim() } : null;
      continue;
    }
    if (line.startsWith('#')) continue;
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(line)) {
      extended = null;
      continue;
    }
    const filePath = path.isAbsolute(line) ? path.normalize(line) : path.resolve(baseDirectory, line);
    const track = { path: filePath };
    if (extended) {
      if (Number.isFinite(extended.duration) && extended.duration >= 0) track.duration = extended.duration;
      const separator = extended.title.indexOf(' - ');
      if (separator > 0) {
        track.artist = extended.title.slice(0, separator).trim();
        track.title = extended.title.slice(separator + 3).trim();
      } else {
        track.title = extended.title;
      }
    }
    tracks.push(track);
    extended = null;
  }
  return tracks;
}

function serializeM3u(playlist) {
  const lines = ['#EXTM3U', `#PLAYLIST:${playlist.name}`];
  for (const track of playlist.tracks) {
    lines.push(`#EXTINF:${Math.round(track.duration || 0)},${displayTitle(track)}`);
    lines.push(track.path);
  }
  return `${lines.join('\n')}\n`;
}

function totalDuration(tracks) {
  return tracks.reduce((total, track) => total + (Number(track.duration) || 0), 0);
}

module.exports = {
  cleanName,
  displayTitle,
  formatTime,
  normalizeTrack,
  parseM3u,
  serializeM3u,
  totalDuration,
};

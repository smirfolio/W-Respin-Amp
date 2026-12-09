'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  cleanName,
  displayTitle,
  formatTime,
  normalizeTrack,
  parseM3u,
  serializeM3u,
  totalDuration,
} = require('../src/library-utils.cjs');

test('formatTime handles unknown, long, and fractional durations', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(65.99), '1:05');
  assert.equal(formatTime(3671), '1:01:11');
  assert.equal(formatTime(3671, { hours: true }), '1:01:11');
  assert.equal(formatTime(Number.NaN), '0:00');
  assert.equal(formatTime(-5), '0:00');
});

test('track titles prefer ID3 artist and title with filename fallback', () => {
  assert.equal(displayTitle({ artist: 'Mori Calliope', title: 'Go-Getters' }), 'Mori Calliope - Go-Getters');
  assert.equal(displayTitle({ title: 'Siren' }), 'Siren');
  assert.equal(displayTitle({ path: '/music/Midnight_City.mp3' }), 'Midnight City');
  assert.equal(cleanName('/music/01_Test_Tone.mp3'), '01 Test Tone');
});

test('M3U parser resolves local entries, reads EXTINF, and skips remote URLs', () => {
  const source = [
    '#EXTM3U',
    '#EXTINF:195,Mori Calliope - Go-Getters',
    'songs/go-getters.mp3',
    '#EXTINF:204,CircusP - Goodbye',
    '/music/goodbye.mp3',
    '#EXTINF:10,Remote',
    'https://example.invalid/remote.mp3',
    '# Comment',
    '',
  ].join('\n');
  const entries = parseM3u(source, '/playlists');
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], {
    path: path.resolve('/playlists/songs/go-getters.mp3'),
    duration: 195,
    artist: 'Mori Calliope',
    title: 'Go-Getters',
  });
  assert.equal(entries[1].path, path.resolve('/music/goodbye.mp3'));
  assert.equal(entries[1].duration, 204);
});

test('M3U serializer emits deterministic extended playlists', () => {
  const playlist = {
    name: 'Road & Trip',
    tracks: [{ id: '1', path: '/music/test.mp3', artist: 'Artist', title: 'Title', duration: 65.6 }],
  };
  assert.equal(serializeM3u(playlist), '#EXTM3U\n#PLAYLIST:Road & Trip\n#EXTINF:66,Artist - Title\n/music/test.mp3\n');
  assert.equal(totalDuration([{ duration: 2.5 }, { duration: 4 }, {}]), 6.5);
});

test('normalizeTrack constrains metadata to the persisted schema', () => {
  const track = normalizeTrack({ id: 42, path: 'song.mp3', bitrate: 128499.7, channels: 2, unexpected: 'discarded' });
  assert.equal(track.id, '42');
  assert.equal(track.path, path.resolve('song.mp3'));
  assert.equal(track.bitrate, 128500);
  assert.equal('unexpected' in track, false);
});

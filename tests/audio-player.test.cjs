'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

class FakeParam {
  constructor() { this.value = 0; }
  setTargetAtTime(value) { this.value = value; }
}

class FakeNode {
  constructor() {
    this.gain = new FakeParam();
    this.frequency = new FakeParam();
    this.pan = new FakeParam();
    this.Q = new FakeParam();
  }
  connect() { return this; }
  disconnect() {}
}

class FakeSource extends FakeNode {
  constructor(context) {
    super();
    this.context = context;
    this.onended = null;
    this.started = false;
    this.stopped = false;
  }
  start(_when, offset) {
    this.started = true;
    this.startOffset = offset;
    this.context.activeSources.add(this);
  }
  stop() {
    if (this.stopped) throw new Error('Already stopped');
    this.stopped = true;
    this.context.activeSources.delete(this);
    this.onended?.();
  }
}

class FakeAudioContext {
  constructor() {
    this.state = 'suspended';
    this.currentTime = 0;
    this.destination = new FakeNode();
    this.activeSources = new Set();
    this.sources = [];
    this.resumePromise = null;
  }
  createGain() { return new FakeNode(); }
  createBiquadFilter() { return new FakeNode(); }
  createStereoPanner() { return new FakeNode(); }
  createAnalyser() {
    const node = new FakeNode();
    node.frequencyBinCount = 128;
    node.getByteFrequencyData = () => {};
    return node;
  }
  createBufferSource() {
    const source = new FakeSource(this);
    this.sources.push(source);
    return source;
  }
  resume() {
    if (!this.resumePromise) {
      this.resumePromise = new Promise((resolve) => {
        this.finishResume = () => { this.state = 'running'; resolve(); };
      });
    }
    return this.resumePromise;
  }
  async decodeAudioData() {
    return { duration: 30, sampleRate: 48000, numberOfChannels: 2 };
  }
  async suspend() { this.state = 'suspended'; }
  async close() { this.state = 'closed'; }
}

async function createPlayer(t) {
  const previousWindow = globalThis.window;
  const context = new FakeAudioContext();
  globalThis.window = { AudioContext: function () { return context; } };
  const { AudioPlayer } = await import('../src/renderer/audio-player.js');
  const player = new AudioPlayer({}, {});
  player.track = { id: 'one', path: '/one.mp3', duration: 30 };
  player.buffer = { duration: 30, sampleRate: 48000, numberOfChannels: 2 };
  t.after(() => { globalThis.window = previousWindow; });
  return { player, context };
}

test('simultaneous Play commands share one pending start and one source', async (t) => {
  const { player, context } = await createPlayer(t);
  const starts = [player.play(), player.play(), player.play()];
  await Promise.resolve();
  context.finishResume();
  await Promise.all(starts);
  assert.equal(player.status, 'play');
  assert.equal(context.sources.length, 1, 'Only one BufferSource may be created');
  assert.equal(context.activeSources.size, 1, 'Only one source may be audible');
  player.stop();
  assert.equal(context.activeSources.size, 0);
});

test('elapsed time advances, pause freezes, resume retains offset, and seek restarts cleanly', async (t) => {
  const { player, context } = await createPlayer(t);
  const starting = player.play();
  await Promise.resolve();
  context.finishResume();
  await starting;
  context.currentTime = 12.5;
  assert.equal(player.snapshot().currentTime, 12.5);
  player.pause();
  assert.equal(player.status, 'pause');
  context.currentTime = 20;
  assert.equal(player.snapshot().currentTime, 12.5);
  assert.equal(context.activeSources.size, 0);

  context.resumePromise = Promise.resolve();
  context.state = 'running';
  const resumed = player.play();
  await resumed;
  context.currentTime = 21.25;
  assert.equal(player.snapshot().currentTime, 13.75);
  await player.seek(15);
  assert.equal(player.status, 'play');
  assert.equal(player.snapshot().currentTime, 15);
  assert.equal(context.activeSources.size, 1);
  assert.equal(context.sources.at(-1).startOffset, 15);
  player.stop();
  assert.equal(player.snapshot().currentTime, 0);
  assert.equal(context.activeSources.size, 0);
});

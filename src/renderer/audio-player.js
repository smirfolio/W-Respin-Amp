export const FREQUENCIES = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];

export const PRESETS = Object.freeze({
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  Rock: [4.8, 2.4, -3.2, -4.8, -1.6, 2.4, 5.6, 7.2, 7.2, 7.2],
  Pop: [-0.8, 2.4, 4.8, 4.8, 2.4, -0.8, -1.6, -1.6, -0.8, -0.8],
  Jazz: [3.2, 1.6, 0, 1.6, 3.2, 3.2, 0, 1.6, 3.2, 4.8],
  Classical: [0, 0, 0, 0, 0, 0, -7.2, -7.2, -7.2, -9.6],
  Dance: [5.6, 4.8, 1.6, 0, 0, -3.2, -4.8, -4.8, 0, 0],
  Bass: [9.6, 8, 6.4, 4, 1.6, 0, 0, 0, 0, 0],
  Treble: [0, 0, 0, 0, 0, 1.6, 4, 6.4, 8, 9.6],
  'Bass & treble': [7.2, 5.6, 0, -4.8, -3.2, 0, 2.4, 5.6, 7.2, 7.2],
});

export function dbToSlider(db) {
  return Math.round((Math.max(-12, Math.min(12, db)) + 12) / 24 * 100);
}

export function sliderToDb(value) {
  return Number(value) / 100 * 24 - 12;
}

export function presetSettings(name) {
  const values = PRESETS[name] || PRESETS.Flat;
  return { preamp: 50, bands: values.map(dbToSlider), eqAuto: false, eqOn: true };
}

export function automaticPreset(track) {
  const genre = (track?.genre || []).join(' ').toLowerCase();
  if (/rock|metal|punk/.test(genre)) return 'Rock';
  if (/pop|electro|house|techno|dance/.test(genre)) return genre.includes('pop') ? 'Pop' : 'Dance';
  if (/jazz|blues/.test(genre)) return 'Jazz';
  if (/classical|orchestra/.test(genre)) return 'Classical';
  return 'Flat';
}

export class AudioPlayer {
  constructor(api, { onChange = () => {}, onEnded = () => {}, onError = () => {} } = {}) {
    this.api = api;
    this.onChange = onChange;
    this.onEnded = onEnded;
    this.onError = onError;
    this.context = null;
    this.source = null;
    this.buffer = null;
    this.track = null;
    this.status = 'stop';
    this.offset = 0;
    this.startedAt = 0;
    this.generation = 0;
    this.startPromise = null;
    this.startGeneration = -1;
    this.timeBuffers = null;
    this.settings = null;
  }

  async ensureContext(resume = true) {
    if (!this.context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('Web Audio is unavailable');
      this.context = new AudioContextClass({ latencyHint: 'interactive' });
      this.preamp = this.context.createGain();
      this.filters = FREQUENCIES.map((frequency, index) => {
        const filter = this.context.createBiquadFilter();
        filter.type = index === 0 ? 'lowshelf' : index === FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
        filter.frequency.value = frequency;
        filter.Q.value = 1.1;
        return filter;
      });
      this.panner = this.context.createStereoPanner();
      this.master = this.context.createGain();
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.72;
      this.frequencyData = new Uint8Array(this.analyser.frequencyBinCount);
      let previous = this.preamp;
      for (const filter of this.filters) {
        previous.connect(filter);
        previous = filter;
      }
      previous.connect(this.panner);
      this.panner.connect(this.master);
      this.master.connect(this.analyser);
      this.analyser.connect(this.context.destination);
      if (this.settings) this.applySettings(this.settings);
    }
    if (resume) {
      // A pause can still be in flight; wait for it so a quick pause/play pair
      // does not leave the graph suspended.
      if (this.contextSuspending) await this.contextSuspending;
      if (this.context.state === 'suspended') await this.context.resume();
    }
    return this.context;
  }

  // Suspend the AudioContext when nothing is playing. A running context keeps
  // the system audio service awake feeding silence, which costs CPU even when
  // the player is idle.
  suspend() {
    if (!this.context || this.context.state !== 'running' || this.status === 'play') return;
    this.contextSuspending = this.context.suspend().catch(() => {});
  }

  applySettings(settings, track = this.track) {
    this.settings = { ...settings, bands: [...(settings.bands || [])] };
    if (!this.context) return;
    const now = this.context.currentTime;
    const enabled = settings.eqOn;
    const automatic = settings.eqAuto ? presetSettings(automaticPreset(track)) : settings;
    const preampDb = enabled ? sliderToDb(automatic.preamp ?? 50) : 0;
    this.preamp.gain.setTargetAtTime(10 ** (preampDb / 20), now, 0.015);
    this.filters.forEach((filter, index) => {
      filter.gain.setTargetAtTime(enabled ? sliderToDb(automatic.bands?.[index] ?? 50) : 0, now, 0.015);
    });
    this.master.gain.setTargetAtTime((settings.volume ?? 80) / 100, now, 0.01);
    this.panner.pan.setTargetAtTime((settings.balance ?? 0) / 100, now, 0.01);
  }

  snapshot() {
    const duration = this.buffer?.duration || this.track?.duration || 0;
    let currentTime = this.offset;
    if (this.status === 'play' && this.context) {
      currentTime = Math.min(duration, this.offset + this.context.currentTime - this.startedAt);
    }
    return {
      status: this.status,
      trackId: this.track?.id || null,
      currentTime: Number.isFinite(currentTime) ? currentTime : 0,
      duration,
      bitrate: this.track?.bitrate || 0,
      sampleRate: this.buffer?.sampleRate || this.track?.sampleRate || 0,
      channels: this.buffer?.numberOfChannels || this.track?.channels || 0,
    };
  }

  emit() {
    this.onChange(this.snapshot());
  }

  async load(track, autoplay = false) {
    const generation = ++this.generation;
    this.stopSource();
    this.track = track || null;
    this.buffer = null;
    this.offset = 0;
    this.status = track ? 'loading' : 'stop';
    this.emit();
    if (!track) {
      this.suspend();
      return;
    }
    try {
      const context = await this.ensureContext(false);
      const bytes = await this.api.readTrack(track.path);
      const buffer = await context.decodeAudioData(bytes);
      if (generation !== this.generation) return;
      this.buffer = buffer;
      this.track = {
        ...track,
        duration: buffer.duration,
        sampleRate: buffer.sampleRate,
        channels: buffer.numberOfChannels,
      };
      this.status = 'stop';
      this.offset = 0;
      this.applySettings(this.settings || {}, this.track);
      this.emit();
      if (autoplay) await this.play();
      else this.suspend();
    } catch (error) {
      if (generation !== this.generation) return;
      this.status = 'stop';
      this.emit();
      this.suspend();
      this.onError(new Error(`Could not decode ${track.path.split(/[\\/]/).pop()}: ${error.message}`));
    }
  }

  stopSource() {
    if (!this.source) return;
    const source = this.source;
    this.source = null;
    source.onended = null;
    try { source.stop(); } catch { /* A source can only be stopped once. */ }
    source.disconnect();
  }

  async play() {
    if (!this.track) return false;
    if (this.status === 'play') return true;
    if (!this.buffer) {
      const track = this.track;
      await this.load(track, true);
      return this.track === track && this.status === 'play';
    }
    if (this.startPromise && this.startGeneration === this.generation) return this.startPromise;

    const generation = this.generation;
    const buffer = this.buffer;
    const start = (async () => {
      try {
        await this.ensureContext();
        if (generation !== this.generation || buffer !== this.buffer || !this.track) return false;
        this.stopSource();
        if (this.offset >= buffer.duration) this.offset = 0;
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        source.connect(this.preamp);
        source.onended = () => {
          if (this.source !== source || this.status !== 'play') return;
          this.source = null;
          this.offset = buffer.duration;
          this.status = 'stop';
          source.disconnect();
          this.emit();
          this.suspend();
          this.onEnded();
        };
        this.source = source;
        this.startedAt = this.context.currentTime;
        source.start(0, this.offset);
        this.status = 'play';
        this.emit();
        return true;
      } catch (error) {
        if (generation !== this.generation || buffer !== this.buffer) return false;
        this.stopSource();
        this.status = 'stop';
        this.emit();
        this.onError(error);
        return false;
      }
    })();
    this.startPromise = start;
    this.startGeneration = generation;
    try {
      return await start;
    } finally {
      if (this.startPromise === start) {
        this.startPromise = null;
        this.startGeneration = -1;
      }
    }
  }

  pause() {
    if (this.startPromise || this.status === 'loading') {
      this.generation += 1;
      this.stopSource();
      this.status = 'pause';
      this.emit();
      this.suspend();
      return;
    }
    if (this.status !== 'play') return;
    this.offset = this.snapshot().currentTime;
    this.stopSource();
    this.status = 'pause';
    this.emit();
    this.suspend();
  }

  stop() {
    this.generation += 1;
    this.stopSource();
    this.offset = 0;
    this.status = 'stop';
    this.emit();
    this.suspend();
  }

  async seek(seconds) {
    if (!this.buffer) return;
    const destination = Math.max(0, Math.min(this.buffer.duration, Number(seconds) || 0));
    const resume = this.status === 'play';
    this.stopSource();
    this.offset = destination;
    this.status = resume ? 'pause' : this.status;
    this.emit();
    if (resume) await this.play();
  }

  getFrequencyData() {
    if (!this.analyser || this.status !== 'play') return null;
    this.analyser.getByteFrequencyData(this.frequencyData);
    return this.frequencyData;
  }

  getTimeData() {
    if (!this.analyser || this.status !== 'play') return null;
    // Butterchurn consumes 1024 time-domain samples per channel. Reuse the
    // scratch buffers instead of allocating 3 KB every 100 ms.
    const size = this.analyser.fftSize;
    if (!this.timeBuffers || this.timeBuffers.size !== size) {
      this.timeBuffers = {
        size,
        timeByteArray: new Uint8Array(size),
        timeByteArrayL: new Uint8Array(size),
        timeByteArrayR: new Uint8Array(size),
      };
    }
    const { timeByteArray, timeByteArrayL, timeByteArrayR } = this.timeBuffers;
    this.analyser.getByteTimeDomainData(timeByteArray);
    // For stereo, we'd need separate channel data; for now duplicate
    timeByteArrayL.set(timeByteArray);
    timeByteArrayR.set(timeByteArray);
    return { timeByteArray, timeByteArrayL, timeByteArrayR };
  }

  getLevels(count = 19) {
    const data = this.getFrequencyData();
    if (!data) return new Array(count).fill(0);
    return Array.from({ length: count }, (_, index) => {
      const dataIndex = Math.min(data.length - 1, Math.floor((index / count) ** 1.7 * data.length * 0.72));
      return data[dataIndex] / 255;
    });
  }

  async destroy() {
    this.generation += 1;
    this.stopSource();
    if (this.context) await this.context.close();
  }
}

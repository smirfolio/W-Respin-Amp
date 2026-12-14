import { centeredPresetRange, MILKDROP_CYCLE_MS, MILKDROP_TRANSITION_SECONDS } from './milkdrop-utils.js';
import { displayTitle } from './bitmap.js';

const TIME_DOMAIN_SAMPLES = 1024;
// Milkdrop is traditionally a ~30 fps visualizer; rendering it at the display
// refresh rate only doubles the GPU work for no visible benefit.
const FRAME_INTERVAL_MS = 1000 / 30;

// IPC can deliver typed arrays as ArrayBuffer views, plain arrays, or
// serialized objects depending on the Electron version. Normalize them before
// handing the data to Butterchurn.
function bytes(value) {
  if (value == null) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value);
  if (typeof value === 'object') return Uint8Array.from(Object.values(value));
  return null;
}

function createScriptBlobUrl(scriptContent) {
  const blob = new Blob([scriptContent], { type: 'application/javascript' });
  return URL.createObjectURL(blob);
}

export class MilkdropController {
  constructor(root, api, state) {
    this.root = root;
    this.window = document.getElementById('milkdrop-window');
    this.api = api;
    this.state = state;
    this.canvas = document.getElementById('milkdrop-canvas');
    this.overlay = document.getElementById('milkdrop-preset-overlay');
    this.contextMenu = document.getElementById('milkdrop-context-menu');
    this.status = document.getElementById('milkdrop-status');
    this.presets = [];
    this.presetHistory = [];
    this.currentPresetIndex = null;
    this.selectedListIndex = 0;
    this.randomize = true;
    this.cycling = true;
    this.overlayOpen = false;
    this.playing = false;
    this.windowVisible = true;
    this.windowMinimized = false;
    this.trackId = null;
    this.fullscreen = false;
    this.desktop = false;
    this.visualizer = null;
    this.frameRequest = null;
    this.cycleTimer = null;
    this.presetRequest = 0;
    this.audioFrames = 0;
    this.renderFrames = 0;
    this.audioLevels = {
      timeByteArray: new Uint8Array(1024).fill(128),
      timeByteArrayL: new Uint8Array(1024).fill(128),
      timeByteArrayR: new Uint8Array(1024).fill(128),
    };
    this.butterchurnUrl = null;
    this.presetsUrl = null;
    this.converterUrl = null;
  }

  async init() {
    this.bindWindow();
    this.bindKeyboard();
    this.bindDrop();
    this.bindContextMenu();
    this.bindResize();
    this.api.onPlayback((playback) => this.playbackChanged(playback));
    this.api.onState((state) => {
      this.state = state;
      this.syncTrack();
    });
    this.api.onWindows((windows) => this.windowsChanged(windows));
    this.api.onMilkdropAudio((frame) => this.receiveAudio(frame));
    document.addEventListener('visibilitychange', () => this.syncRendering());
    await this.initializeVisualizer();
  }

  async initializeVisualizer() {
    try {
      const scripts = await this.api.getMilkdropScripts();
      if (!scripts.butterchurn || !scripts.presets) {
        throw new Error('Failed to load Milkdrop dependencies from main process');
      }
      this.butterchurnUrl = createScriptBlobUrl(scripts.butterchurn);
      this.presetsUrl = createScriptBlobUrl(scripts.presets);
      this.converterUrl = scripts.converter ? createScriptBlobUrl(scripts.converter) : null;

      const butterchurnModule = await import(this.butterchurnUrl);
      const script = document.createElement('script');
      script.src = this.presetsUrl;
      await new Promise((resolve, reject) => {
        script.onload = resolve;
        script.onerror = () => reject(new Error('Could not load presets script'));
        document.head.appendChild(script);
      });
      const presetModule = window.base?.default || window.base;
      // butterchurn-presets 3.x exports the preset map directly, while 2.x
      // exposed a getPresets() helper. Support both shapes.
      const presetMap = typeof presetModule?.getPresets === 'function'
        ? presetModule.getPresets()
        : presetModule;
      if (!presetMap || typeof presetMap !== 'object' || !Object.keys(presetMap).length) {
        throw new Error('The bundled Milkdrop presets could not be loaded');
      }
      this.presets = Object.entries(presetMap).map(([name, preset]) => ({ name, preset }));
      this.root.dataset.presetCount = String(this.presets.length);
      this.visualizer = butterchurnModule.default.createVisualizer(null, this.canvas, {
        width: 256,
        height: 82,
        meshWidth: 32,
        meshHeight: 24,
        pixelRatio: window.devicePixelRatio || 1,
        onlyUseWASM: true,
      });
      this.root.dataset.visualizer = 'ready';
      this.resizeVisualizer();
      this.syncTrack(true);
      if (this.randomize) await this.selectRandomPreset('immediate');
      else await this.selectPreset(0, 'immediate');
      this.syncRendering();
    } catch (error) {
      this.showError(error);
    }
  }

  resizeVisualizer() {
    if (!this.visualizer) return;
    const parent = this.canvas.parentElement;
    const width = Math.max(1, parent.clientWidth);
    const height = Math.max(1, parent.clientHeight);
    if (width === this.renderWidth && height === this.renderHeight) return;
    this.renderWidth = width;
    this.renderHeight = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.visualizer.setRendererSize(width, height);
    if (this.overlayOpen) this.renderOverlay();
  }

  receiveAudio(frame) {
    const mix = bytes(frame?.timeByteArray);
    const left = bytes(frame?.timeByteArrayL);
    const right = bytes(frame?.timeByteArrayR);
    if (!mix || !left || !right || mix.length < TIME_DOMAIN_SAMPLES || left.length < TIME_DOMAIN_SAMPLES || right.length < TIME_DOMAIN_SAMPLES) return;
    this.audioLevels = {
      timeByteArray: mix.subarray(0, TIME_DOMAIN_SAMPLES),
      timeByteArrayL: left.subarray(0, TIME_DOMAIN_SAMPLES),
      timeByteArrayR: right.subarray(0, TIME_DOMAIN_SAMPLES),
    };
    this.audioFrames += 1;
    this.root.dataset.audioFrames = String(this.audioFrames);
  }

  playbackChanged(playback) {
    this.playing = playback?.status === 'play';
    const nextTrack = playback?.trackId || null;
    if (nextTrack !== this.trackId) {
      this.trackId = nextTrack;
      this.syncTrack(true);
    }
    this.syncRendering();
    this.syncCycle();
  }

  shouldRender() {
    return this.playing && this.windowVisible && !this.windowMinimized && !document.hidden;
  }

  syncRendering() {
    if (this.shouldRender()) this.startRendering();
    else this.stopRendering();
  }

  startRendering() {
    if (!this.visualizer || this.frameRequest !== null) return;
    let lastFrame = 0;
    const loop = (now) => {
      this.frameRequest = null;
      if (!this.shouldRender() || !this.visualizer) return;
      if (now - lastFrame >= FRAME_INTERVAL_MS - 1) {
        lastFrame = now;
        this.visualizer.render({ audioLevels: this.audioLevels });
        this.renderFrames += 1;
        this.root.dataset.renderFrames = String(this.renderFrames);
      }
      this.frameRequest = requestAnimationFrame(loop);
    };
    this.frameRequest = requestAnimationFrame(loop);
  }

  stopRendering() {
    if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
    this.frameRequest = null;
  }

  syncCycle() {
    clearInterval(this.cycleTimer);
    this.cycleTimer = null;
    this.root.dataset.cycling = String(this.cycling);
    if (this.cycling && this.playing) {
      this.cycleTimer = setInterval(() => this.selectNextPreset(), MILKDROP_CYCLE_MS);
    }
  }

  currentTrack() {
    const playlist = this.state.playlists?.find((item) => item.id === this.state.activePlaylistId) || this.state.playlists?.[0];
    return playlist?.tracks?.find((track) => track.id === this.trackId) || null;
  }

  syncTrack(force = false) {
    const track = this.currentTrack();
    if (!track || (!force && track.id === this.animatedTrackId)) return;
    this.animatedTrackId = track.id;
    this.trackTitle = displayTitle(track);
    this.visualizer?.launchSongTitleAnim(this.trackTitle);
  }

  async selectPreset(index, transition = 'default', addToHistory = true) {
    if (!this.visualizer || !Number.isInteger(index) || index < 0 || index >= this.presets.length) return;
    const entry = this.presets[index];
    const request = ++this.presetRequest;
    try {
      if (!entry.preset) entry.preset = await entry.getPreset();
      if (request !== this.presetRequest) return;
      this.currentPresetIndex = index;
      if (addToHistory) this.presetHistory.push(index);
      else this.presetHistory = this.presetHistory.slice(0, -1);
      this.visualizer.loadPreset(entry.preset, MILKDROP_TRANSITION_SECONDS[transition] ?? 2.7);
      this.selectedListIndex = index + 1;
      this.root.dataset.presetIndex = String(index);
      this.root.dataset.preset = entry.name;
      this.root.dataset.randomize = String(this.randomize);
      this.renderOverlay();
      this.syncCycle();
    } catch (error) {
      this.showError(error);
    }
  }

  selectNextPreset(transition = 'default') {
    if (this.randomize) return this.selectRandomPreset(transition);
    if (this.currentPresetIndex === null) return Promise.resolve();
    return this.selectPreset(this.currentPresetIndex + 1, transition, true);
  }

  selectRandomPreset(transition = 'default') {
    if (!this.presets.length) return Promise.resolve();
    return this.selectPreset(Math.floor(Math.random() * this.presets.length), transition, true);
  }

  selectPreviousPreset(transition = 'immediate') {
    if (this.presetHistory.length < 1) return Promise.resolve();
    return this.selectPreset(this.presetHistory[this.presetHistory.length - 2], transition, false);
  }

  toggleOverlay() {
    this.overlayOpen = !this.overlayOpen;
    this.selectedListIndex = this.currentPresetIndex === null ? 0 : this.currentPresetIndex + 1;
    this.renderOverlay();
    if (this.overlayOpen) this.overlay.focus();
  }

  renderOverlay() {
    this.overlay.hidden = !this.overlayOpen;
    this.overlay.replaceChildren();
    if (!this.overlayOpen) return;
    const height = this.canvas.parentElement.clientHeight || 82;
    const maxRows = Math.max(1, Math.floor(Math.floor((height - 15) / 14) * 0.75));
    const [start, end] = centeredPresetRange(this.presets.length + 1, maxRows, this.selectedListIndex);
    for (let listIndex = start; listIndex <= end; listIndex += 1) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'milkdrop-preset-row';
      row.dataset.listIndex = String(listIndex);
      const presetIndex = listIndex - 1;
      const selected = listIndex === this.selectedListIndex;
      const current = presetIndex === this.currentPresetIndex;
      row.style.color = selected ? (current ? '#FFCC22' : '#FF5050') : (current ? '#CCFF03' : '#CCCCCC');
      row.textContent = listIndex === 0 ? 'Load Local Directory' : this.presets[presetIndex].name;
      row.addEventListener('mouseenter', () => {
        this.selectedListIndex = listIndex;
        this.paintOverlayRows();
      });
      row.addEventListener('click', () => {
        if (listIndex === 0) this.promptLocalDirectory();
        else this.selectPreset(presetIndex, 'default', true);
      });
      this.overlay.appendChild(row);
    }
  }

  paintOverlayRows() {
    for (const row of this.overlay.querySelectorAll('.milkdrop-preset-row')) {
      const listIndex = Number(row.dataset.listIndex);
      const presetIndex = listIndex - 1;
      const selected = listIndex === this.selectedListIndex;
      const current = presetIndex === this.currentPresetIndex;
      row.style.color = selected ? (current ? '#FFCC22' : '#FF5050') : (current ? '#CCFF03' : '#CCCCCC');
    }
  }

  promptLocalDirectory() {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.webkitdirectory = true;
    input.accept = '.milk,.json';
    input.addEventListener('change', () => this.appendPresetFiles(input.files));
    input.click();
  }

  async appendPresetFiles(fileList) {
    const files = Array.from(fileList || []);
    const additions = [];
    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.milk') && !lower.endsWith('.json')) continue;
      const name = file.name.replace(/\.(milk|json)$/i, '');
      additions.push({
        name,
        preset: null,
        getPreset: async () => {
          const text = await file.text();
          if (lower.endsWith('.json')) return JSON.parse(text);
          if (!window.milkdropPresetConverter) {
            if (!this.converterUrl) throw new Error('Milkdrop converter not available');
            const script = document.createElement('script');
            script.src = this.converterUrl;
            await new Promise((resolve, reject) => {
              script.onload = resolve;
              script.onerror = () => reject(new Error('Could not load converter script'));
              document.head.appendChild(script);
            });
          }
          return window.milkdropPresetConverter.convertPreset(text);
        },
      });
    }
    if (!additions.length) return;
    const firstNewIndex = this.presets.length;
    this.presets.push(...additions);
    this.root.dataset.presetCount = String(this.presets.length);
    await this.selectPreset(firstNewIndex, 'immediate', true);
  }

  bindWindow() {
    const close = document.getElementById('milkdrop-close');
    close.addEventListener('pointerdown', () => close.classList.add('winamp-active'));
    for (const event of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) {
      close.addEventListener(event, () => close.classList.remove('winamp-active'));
    }
    close.addEventListener('click', () => this.api.windowAction('close', 'milkdrop'));
    // Double-clicking the visualization toggles fullscreen on the display the
    // window currently occupies.
    document.getElementById('milkdrop-canvas-container').addEventListener('dblclick', (event) => {
      if (event.target.closest('button, input')) return;
      this.api.windowAction('fullscreen', 'milkdrop');
    });
    this.resizeObserver = new ResizeObserver(() => this.resizeVisualizer());
    this.resizeObserver.observe(this.canvas.parentElement);
    window.addEventListener('beforeunload', () => {
      this.stopRendering();
      clearInterval(this.cycleTimer);
      this.resizeObserver.disconnect();
    });
  }

  bindKeyboard() {
    document.addEventListener('keydown', (event) => {
      if (this.overlayOpen) {
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          this.selectedListIndex = Math.max(0, this.selectedListIndex - 1);
          this.renderOverlay();
          return;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          this.selectedListIndex = Math.min(this.presets.length, this.selectedListIndex + 1);
          this.renderOverlay();
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          if (this.selectedListIndex === 0) this.promptLocalDirectory();
          else this.selectPreset(this.selectedListIndex - 1, 'default', true);
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          this.toggleOverlay();
          return;
        }
      }
      if (event.target.matches('input, textarea') || event.target.isContentEditable) return;
      if (event.altKey && event.key === 'Enter') {
        event.preventDefault();
        this.api.windowAction('fullscreen', 'milkdrop');
        return;
      }
      if (event.altKey && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        this.api.windowAction('desktop', 'milkdrop');
        return;
      }
      if (event.code === 'Space' && !event.target.closest('button')) {
        event.preventDefault();
        this.selectNextPreset();
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        this.selectPreviousPreset('immediate');
      } else if (event.key.toLowerCase() === 'h') {
        event.preventDefault();
        this.selectNextPreset('immediate');
      } else if (event.key.toLowerCase() === 'r') {
        event.preventDefault();
        this.randomize = !this.randomize;
        this.root.dataset.randomize = String(this.randomize);
      } else if (event.key.toLowerCase() === 'l') {
        event.preventDefault();
        event.stopPropagation();
        this.toggleOverlay();
      } else if (event.key.toLowerCase() === 't') {
        event.preventDefault();
        if (this.trackTitle) this.visualizer?.launchSongTitleAnim(this.trackTitle);
      } else if (event.code === 'ScrollLock' || event.keyCode === 145 || event.keyCode === 125) {
        event.preventDefault();
        this.cycling = !this.cycling;
        this.syncCycle();
      }
    });
  }

  bindDrop() {
    this.root.addEventListener('dragover', (event) => event.preventDefault());
    this.root.addEventListener('drop', (event) => {
      event.preventDefault();
      this.appendPresetFiles(event.dataTransfer.files);
    });
  }

  bindContextMenu() {
    this.root.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const rect = this.root.getBoundingClientRect();
      const scale = this.state.settings.scale === 1 ? 1 : 2;
      this.contextMenu.hidden = false;
      this.contextMenu.style.left = `${(event.clientX - rect.left) / scale}px`;
      this.contextMenu.style.top = `${(event.clientY - rect.top) / scale}px`;
    });
    document.addEventListener('pointerdown', (event) => {
      if (!event.target.closest('#milkdrop-context-menu')) this.contextMenu.hidden = true;
    });
    document.getElementById('milkdrop-fullscreen').addEventListener('click', () => {
      this.contextMenu.hidden = true;
      this.api.windowAction('fullscreen', 'milkdrop');
    });
    document.getElementById('milkdrop-desktop').addEventListener('click', () => {
      this.contextMenu.hidden = true;
      this.api.windowAction('desktop', 'milkdrop');
    });
    document.getElementById('milkdrop-quit').addEventListener('click', () => this.api.windowAction('close', 'milkdrop'));
  }

  bindResize() {
    const target = document.getElementById('gen-resize-target');
    target.addEventListener('pointerdown', (event) => {
      if (this.fullscreen || this.desktop) return;
      event.preventDefault();
      target.setPointerCapture(event.pointerId);
      const scale = this.state.settings.scale === 1 ? 1 : 2;
      this.resizing = {
        x: event.screenX,
        y: event.screenY,
        width: this.root.offsetWidth * scale,
        height: this.root.offsetHeight * scale,
      };
    });
    target.addEventListener('pointermove', (event) => {
      if (!this.resizing || !target.hasPointerCapture(event.pointerId)) return;
      this.api.resizeMilkdrop(
        this.resizing.width + event.screenX - this.resizing.x,
        this.resizing.height + event.screenY - this.resizing.y,
      );
    });
    const stop = (event) => {
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
      this.resizing = null;
    };
    target.addEventListener('pointerup', stop);
    target.addEventListener('pointercancel', stop);
  }

  windowsChanged(windows) {
    const state = windows.milkdrop;
    this.windowVisible = state?.visible !== false;
    this.windowMinimized = Boolean(state?.minimized);
    this.fullscreen = Boolean(state?.fullscreen);
    this.desktop = Boolean(state?.desktop);
    this.window.classList.toggle('selected', Boolean(state?.focused ?? true));
    this.window.classList.toggle('fullscreen', this.fullscreen);
    this.window.classList.toggle('desktop', this.desktop);
    const fullscreenButton = document.getElementById('milkdrop-fullscreen');
    fullscreenButton.setAttribute('aria-pressed', String(this.fullscreen));
    const desktopButton = document.getElementById('milkdrop-desktop');
    desktopButton.setAttribute('aria-checked', String(this.desktop));
    desktopButton.classList.toggle('checked', this.desktop);
    this.syncRendering();
  }

  showError(error) {
    console.error(error);
    this.status.hidden = false;
    this.status.textContent = error?.message || String(error);
    this.root.dataset.error = this.status.textContent;
  }
}

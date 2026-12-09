import { FREQUENCIES, PRESETS, presetSettings, sliderToDb } from './audio-player.js';

export class EqualizerController {
  constructor(root, api, state) {
    this.root = root;
    this.api = api;
    this.state = state;
    this.pending = {};
    this.window = document.getElementById('equalizer-window');
    this.graph = document.getElementById('eqGraph');
    this.presetMenu = document.getElementById('preset-menu');
    this.bands = [...document.querySelectorAll('.band')];
  }

  init() {
    this.bindActiveStates();
    document.getElementById('on').addEventListener('click', () => this.update({ eqOn: !this.state.settings.eqOn }));
    document.getElementById('auto').addEventListener('click', () => this.update({ eqAuto: !this.state.settings.eqAuto }));
    document.getElementById('presets').addEventListener('click', (event) => {
      event.stopPropagation();
      this.togglePresets();
    });
    document.getElementById('equalizer-close').addEventListener('click', () => this.api.windowAction('close', 'equalizer'));
    document.getElementById('equalizer-shade').addEventListener('click', () => this.api.windowAction('shade', 'equalizer'));
    document.querySelector('.equalizer-top').addEventListener('dblclick', (event) => {
      if (event.target.classList.contains('equalizer-top')) this.api.windowAction('shade', 'equalizer');
    });
    document.getElementById('plus12db').addEventListener('click', () => this.setAll(100));
    document.getElementById('zerodb').addEventListener('click', () => this.setAll(50));
    document.getElementById('minus12db').addEventListener('click', () => this.setAll(0));
    this.bands.forEach((band) => this.bindBand(band));
    document.addEventListener('click', (event) => {
      if (!event.target.closest('#preset-menu, #presets-context')) this.presetMenu.hidden = true;
    });
    document.addEventListener('keydown', (event) => this.onKey(event));
    this.api.onState((state) => {
      this.state = state;
      this.render();
    });
    this.api.onWindows((windows) => {
      this.window.classList.toggle('selected', Boolean(windows.equalizer?.focused ?? true));
      this.window.classList.toggle('shade', Boolean(windows.equalizer?.shade));
    });
    this.render();
  }

  bindActiveStates() {
    document.querySelectorAll('button').forEach((button) => {
      button.addEventListener('pointerdown', () => button.classList.add('winamp-active'));
      for (const name of ['pointerup', 'pointerleave', 'pointercancel']) {
        button.addEventListener(name, () => button.classList.remove('winamp-active'));
      }
    });
  }

  bindBand(band) {
    const changeFromPointer = (event) => {
      const rect = band.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      this.setBand(band.dataset.band, Math.round((1 - ratio) * 100));
    };
    band.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      band.setPointerCapture(event.pointerId);
      band.classList.add('winamp-active');
      changeFromPointer(event);
    });
    band.addEventListener('pointermove', (event) => {
      if (band.hasPointerCapture(event.pointerId)) changeFromPointer(event);
    });
    const release = (event) => {
      if (band.hasPointerCapture(event.pointerId)) band.releasePointerCapture(event.pointerId);
      band.classList.remove('winamp-active');
    };
    band.addEventListener('pointerup', release);
    band.addEventListener('pointercancel', release);
    band.addEventListener('keydown', (event) => {
      const key = band.dataset.band;
      const current = this.valueFor(key);
      let next = current;
      if (event.key === 'ArrowUp' || event.key === 'ArrowRight') next = current + 2;
      else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') next = current - 2;
      else if (event.key === 'Home') next = 100;
      else if (event.key === 'End') next = 0;
      else return;
      event.preventDefault();
      this.setBand(key, Math.max(0, Math.min(100, next)));
    });
  }

  valueFor(key) {
    return key === 'preamp' ? this.state.settings.preamp : this.state.settings.bands[Number(key)];
  }

  setBand(key, value) {
    if (key === 'preamp') this.update({ preamp: value, eqAuto: false });
    else {
      const bands = [...this.state.settings.bands];
      bands[Number(key)] = value;
      this.update({ bands, eqAuto: false });
    }
  }

  setAll(value) {
    this.update({ preamp: value, bands: new Array(10).fill(value), eqAuto: false, eqOn: true });
  }

  update(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    this.pending = { ...this.pending, ...patch };
    this.render();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const pending = this.pending;
      this.pending = {};
      this.api.updateSettings(pending).catch(console.error);
    }, 50);
  }

  render() {
    const settings = this.state.settings;
    document.getElementById('on').classList.toggle('selected', settings.eqOn);
    document.getElementById('on').setAttribute('aria-pressed', String(settings.eqOn));
    document.getElementById('auto').classList.toggle('selected', settings.eqAuto);
    document.getElementById('auto').setAttribute('aria-pressed', String(settings.eqAuto));
    this.bands.forEach((band) => {
      const value = this.valueFor(band.dataset.band);
      const frame = Math.round(value / 100 * 27);
      band.style.backgroundPosition = `-${frame % 14 * 15}px -${Math.floor(frame / 14) * 65}px`;
      band.querySelector('.slider-handle').style.transform = `translateY(${Math.round((100 - value) / 100 * 51)}px)`;
      band.setAttribute('aria-valuenow', sliderToDb(value).toFixed(1));
      band.setAttribute('aria-valuetext', `${sliderToDb(value).toFixed(1)} decibels`);
    });
    this.drawGraph();
  }

  drawGraph() {
    const context = this.graph.getContext('2d');
    context.clearRect(0, 0, 113, 19);
    if (!this.state.settings.eqOn) return;
    const settings = this.state.settings;
    const values = [sliderToDb(settings.preamp), ...settings.bands.map(sliderToDb)];
    context.strokeStyle = '#e8e786';
    context.lineWidth = 1;
    context.beginPath();
    for (let x = 0; x < 113; x += 1) {
      const frequency = 40 * (16000 / 40) ** (x / 112);
      const logFrequency = Math.log2(frequency);
      let db = values[0] * 0.35;
      FREQUENCIES.forEach((bandFrequency, index) => {
        const distance = (logFrequency - Math.log2(bandFrequency)) / 0.6;
        db += values[index + 1] * Math.exp(-0.5 * distance * distance);
      });
      const y = Math.max(0, Math.min(18, 9.5 - db / 12 * 9));
      if (x === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
  }

  togglePresets() {
    if (!this.presetMenu.hidden) {
      this.presetMenu.hidden = true;
      return;
    }
    this.presetMenu.replaceChildren();
    for (const name of Object.keys(PRESETS)) {
      const button = document.createElement('button');
      button.textContent = name.toUpperCase();
      button.addEventListener('click', () => {
        this.update(presetSettings(name));
        this.presetMenu.hidden = true;
      });
      this.presetMenu.appendChild(button);
    }
    this.presetMenu.hidden = false;
  }

  onKey(event) {
    if (event.target.matches('input, textarea') || event.target.isContentEditable) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      this.update({ scale: this.state.settings.scale === 2 ? 1 : 2 });
    } else if (event.code === 'Space') {
      event.preventDefault();
      this.api.control({ type: 'toggle' });
    }
  }
}

import { AudioPlayer } from './audio-player.js';
import { bitmapText, displayTitle, formatTime, setDigits } from './bitmap.js';
import { SKINS } from './skins.js';

const ACTIVE_CLASS = 'winamp-active';
const TICK_INTERVAL_MS = 100;
// The spectrum analyser and marquee do not need a 60 Hz refresh; halving the
// frame rate halves the raster and compositing work while a track plays.
const FRAME_INTERVAL_MS = 1000 / 30;

function activeButton(button) {
  button.addEventListener('pointerdown', () => button.classList.add(ACTIVE_CLASS));
  for (const event of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) {
    button.addEventListener(event, () => button.classList.remove(ACTIVE_CLASS));
  }
}

export class MainController {
  constructor(root, api, state) {
    this.root = root;
    this.api = api;
    this.state = state;
    this.countdown = false;
    this.seeking = false;
    this.pendingSettings = {};
    this.marqueeOffset = 0;
    this.marqueeRenderedOffset = null;
    this.titleWidth = 0;
    this.titleOverflow = false;
    this.lastFrame = performance.now();
    this.peaks = new Array(19).fill(0);
    this.zeroLevels = new Array(19).fill(0);
    this.lastSignature = '';
    this.animation = null;
    this.analyserCleared = true;
    this.minimized = false;
    this.renderedStatus = null;
    this.renderedTrackId = null;
    this.positionLabel = null;
    this.playback = { status: 'stop', currentTime: 0, duration: 0, trackId: null };
    this.audio = new AudioPlayer(api, {
      onChange: (playback) => this.playbackChanged(playback),
      onEnded: () => this.next(true),
      onError: (error) => this.showError(error),
    });
    this.elements = Object.fromEntries([
      'main-window', 'time', 'minus-sign', 'marquee', 'track-title', 'kbps', 'khz', 'mono', 'stereo',
      'volume', 'volume-slider', 'balance', 'position', 'shuffle', 'repeat', 'equalizer-button', 'playlist-button',
      'visualizer',
    ].map((id) => [id, document.getElementById(id)]));
    this.digits = ['minute-first-digit', 'minute-second-digit', 'second-first-digit', 'second-second-digit']
      .map((id) => document.getElementById(id));
  }

  async init() {
    document.querySelectorAll('button').forEach(activeButton);
    this.bind('play', () => this.audio.play());
    this.bind('pause', () => this.audio.pause());
    this.bind('stop', () => this.audio.stop());
    this.bind('next', () => this.next(false));
    this.bind('previous', () => this.previous());
    this.bind('eject', () => this.addFiles());
    this.bind('about', () => this.api.about());
    this.bind('option', () => this.toggleWinampMenu());
    this.bind('menu-about', () => {
      this.closeWinampMenu();
      return this.api.about();
    });
    this.bind('menu-milkdrop', () => {
      this.closeWinampMenu();
      return this.api.windowAction('toggle', 'milkdrop');
    });
    this.bind('menu-skins', () => this.toggleSkinMenu());
    this.bind('minimize', () => this.api.windowAction('minimize', 'main'));
    this.bind('close', () => this.api.windowAction('close', 'main'));
    this.bind('shade', () => this.api.windowAction('shade', 'main'));
    this.bind('equalizer-button', () => this.api.windowAction('toggle', 'equalizer'));
    this.bind('playlist-button', () => this.api.windowAction('toggle', 'playlist'));
    this.bind('button-v', () => this.api.windowAction('toggle', 'milkdrop'));
    this.bind('shuffle', () => this.updateSettings({ shuffle: !this.state.settings.shuffle }));
    this.bind('repeat', () => this.updateSettings({ repeat: !this.state.settings.repeat }));
    this.elements['volume-slider'].addEventListener('input', (event) => this.updateSettings({ volume: Number(event.target.value) }));
    this.elements.balance.addEventListener('input', (event) => this.updateSettings({ balance: Number(event.target.value) }));
    this.elements.position.addEventListener('pointerdown', () => { this.seeking = true; });
    window.addEventListener('pointerup', () => { this.seeking = false; });
    this.elements.position.addEventListener('change', (event) => {
      const duration = this.audio.snapshot().duration;
      this.audio.seek(Number(event.target.value) / 1000 * duration);
      this.seeking = false;
    });
    this.elements.time.addEventListener('click', () => this.toggleCountdown());
    this.elements.time.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.toggleCountdown(); }
    });
    document.getElementById('title-bar').addEventListener('dblclick', (event) => {
      if (event.target.id === 'title-bar') this.api.windowAction('shade', 'main');
    });
    this.buildSkinMenu();
    document.addEventListener('click', (event) => {
      if (!event.target.closest('#option-context, #winamp-menu, #skin-submenu')) this.closeWinampMenu();
    });
    document.addEventListener('keydown', (event) => this.onKey(event));
    this.api.onControl((command) => this.control(command));
    this.api.onState((state) => this.stateChanged(state));
    this.api.onWindows((windows) => this.windowsChanged(windows));
    this.audio.applySettings(this.state.settings);
    this.renderSettings();
    const track = this.initialTrack();
    if (track) await this.audio.load(track, false);
    else this.render();
    this.timer = window.setInterval(() => this.tick(), TICK_INTERVAL_MS);
    // The animation frame loop only runs while a track is playing. When the
    // player is stopped or paused the marquee is advanced by the 10 Hz timer,
    // so an idle player never forces Chromium to composite at 60 Hz.
    this.syncAnimation();
    document.addEventListener('visibilitychange', () => this.syncAnimation());
    window.addEventListener('beforeunload', () => {
      clearInterval(this.timer);
      this.stopAnimation();
      this.audio.destroy();
    });
  }

  buildSkinMenu() {
    const menu = document.getElementById('skin-submenu');
    const skins = SKINS;
    menu.replaceChildren();
    for (const skin of skins) {
      const button = document.createElement('button');
      button.dataset.skinId = skin.id;
      button.title = `${skin.name} · bundled locally`;
      button.setAttribute('role', 'menuitemradio');
      button.addEventListener('click', () => {
        this.updateSettings({ skin: skin.id });
        this.closeWinampMenu();
      });
      menu.appendChild(button);
    }
    this.renderSkinSelection();
  }

  renderSkinSelection() {
    document.querySelectorAll('#skin-submenu [data-skin-id]').forEach((button) => {
      const selected = button.dataset.skinId === this.state.settings.skin;
      button.textContent = `${selected ? '✓' : ' '} ${SKINS.find((skin) => skin.id === button.dataset.skinId)?.name || button.dataset.skinId}`;
      button.setAttribute('aria-checked', String(selected));
    });
  }

  toggleWinampMenu() {
    const menu = document.getElementById('winamp-menu');
    const open = menu.hidden;
    menu.hidden = !open;
    document.getElementById('skin-submenu').hidden = true;
    document.getElementById('option').classList.toggle('clicked', open);
    document.getElementById('option').setAttribute('aria-expanded', String(open));
    document.getElementById('menu-skins').setAttribute('aria-expanded', 'false');
    if (open) document.getElementById('menu-skins').focus();
  }

  toggleSkinMenu() {
    const submenu = document.getElementById('skin-submenu');
    submenu.hidden = !submenu.hidden;
    document.getElementById('menu-skins').setAttribute('aria-expanded', String(!submenu.hidden));
    if (!submenu.hidden) submenu.querySelector('[aria-checked="true"]')?.focus();
  }

  closeWinampMenu() {
    const menu = document.getElementById('winamp-menu');
    if (!menu) return;
    menu.hidden = true;
    document.getElementById('skin-submenu').hidden = true;
    document.getElementById('option').classList.remove('clicked');
    document.getElementById('option').setAttribute('aria-expanded', 'false');
    document.getElementById('menu-skins').setAttribute('aria-expanded', 'false');
  }

  bind(id, callback) {
    document.getElementById(id)?.addEventListener('click', (event) => {
      event.preventDefault();
      Promise.resolve(callback()).catch((error) => this.showError(error));
    });
  }

  playlist() {
    return this.state.playlists.find((playlist) => playlist.id === this.state.activePlaylistId) || this.state.playlists[0];
  }

  initialTrack() {
    const tracks = this.playlist()?.tracks || [];
    return tracks.find((track) => track.id === this.state.settings.lastTrackId) || tracks[0] || null;
  }

  async addFiles() {
    const outcome = await this.api.addFiles();
    if (!this.audio.track && outcome.state) this.stateChanged(outcome.state);
  }

  playbackChanged(playback) {
    this.playback = playback;
    this.render();
  }

  tick() {
    const playback = this.audio.snapshot();
    const playing = playback.status === 'play';
    this.playback = playback;
    this.renderTime();
    if (!this.seeking) this.renderPosition();
    if (!playing && !document.hidden && !this.minimized) this.advanceMarquee(TICK_INTERVAL_MS);
    // While playing the analyser and the other windows need a steady 10 Hz
    // feed. Otherwise only notify them when something they display changed,
    // which keeps a stopped player silent on the IPC bus.
    const signature = `${playback.status}|${playback.trackId}|${Math.floor(playback.currentTime)}|${Math.round(playback.duration)}`;
    if (!playing && signature === this.lastSignature) return;
    this.lastSignature = signature;
    this.api.sendPlayback({ ...playback, levels: playing ? this.audio.getLevels(19) : this.zeroLevels });
    if (playing) {
      const milkdropAudio = this.audio.getTimeData();
      if (milkdropAudio) this.api.sendMilkdropAudio(milkdropAudio);
    }
  }

  render() {
    this.renderTime();
    this.renderPosition();
    this.renderTrack();
    this.renderSettings();
    this.syncAnimation();
  }

  renderTime() {
    const status = this.playback.status;
    const trackId = this.playback.trackId || '';
    if (this.renderedStatus !== status || this.renderedTrackId !== trackId) {
      this.renderedStatus = status;
      this.renderedTrackId = trackId;
      this.root.dataset.status = status;
      this.root.dataset.trackId = trackId;
      for (const name of ['play', 'pause', 'stop', 'loading']) this.root.classList.remove(name);
      this.root.classList.add(status === 'loading' ? 'stop' : status);
    }
    this.elements.time.classList.toggle('countdown', this.countdown);
    setDigits(this.digits, this.playback.currentTime, this.countdown, this.playback.duration);
  }

  renderPosition() {
    const ratio = this.playback.duration > 0 ? this.playback.currentTime / this.playback.duration : 0;
    const value = String(Math.round(ratio * 1000));
    if (this.elements.position.value !== value) this.elements.position.value = value;
    const label = `${formatTime(this.playback.currentTime)} of ${formatTime(this.playback.duration)}`;
    if (this.positionLabel !== label) {
      this.positionLabel = label;
      this.elements.position.setAttribute('aria-valuetext', label);
    }
  }

  renderTrack() {
    const track = this.audio.track;
    const tracks = this.playlist()?.tracks || [];
    const index = tracks.findIndex((item) => item.id === track?.id);
    const title = track
      ? `${index + 1}. ${displayTitle(track)} (${formatTime(this.playback.duration || track.duration)}) *** `
      : 'W-Respin-Amp';
    bitmapText(this.elements['track-title'], title);
    this.titleWidth = this.elements['track-title'].scrollWidth;
    this.titleOverflow = this.titleWidth > 154;
    this.marqueeRenderedOffset = null;
    if (!this.titleOverflow) this.advanceMarquee(0);
    this.elements.marquee.title = track ? `${displayTitle(track)}\n${track.path}` : 'W-Respin-Amp';
    bitmapText(this.elements.kbps, track ? String(Math.round(this.playback.bitrate || track.bitrate || 0)).padStart(3, ' ') : '');
    bitmapText(this.elements.khz, track ? String(Math.round((this.playback.sampleRate || track.sampleRate || 0) / 1000)).padStart(2, ' ') : '');
    const stereo = (this.playback.channels || track?.channels || 0) > 1;
    this.elements.stereo.classList.toggle('selected', Boolean(track && stereo));
    this.elements.mono.classList.toggle('selected', Boolean(track && !stereo));
  }

  renderSettings() {
    const settings = this.state.settings;
    this.elements['volume-slider'].value = String(settings.volume);
    this.elements.balance.value = String(settings.balance);
    const volumeFrame = Math.round((100 - settings.volume) / 100 * 27);
    const balanceFrame = Math.round((settings.balance + 100) / 200 * 27);
    this.elements.volume.style.backgroundPosition = `0 -${volumeFrame * 15}px`;
    this.elements.balance.style.backgroundPosition = `0 -${balanceFrame * 15}px`;
    this.elements.shuffle.classList.toggle('selected', settings.shuffle);
    this.elements.shuffle.setAttribute('aria-pressed', String(settings.shuffle));
    this.elements.repeat.classList.toggle('selected', settings.repeat);
    this.elements.repeat.setAttribute('aria-pressed', String(settings.repeat));
    this.renderSkinSelection();
  }

  updateSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    this.pendingSettings = { ...this.pendingSettings, ...patch };
    this.audio.applySettings(this.state.settings, this.audio.track);
    this.renderSettings();
    clearTimeout(this.settingsTimer);
    this.settingsTimer = setTimeout(() => {
      const pending = this.pendingSettings;
      this.pendingSettings = {};
      this.api.updateSettings(pending).catch((error) => this.showError(error));
    }, 60);
  }

  async stateChanged(state) {
    const previousTrack = this.audio.track;
    this.state = state;
    this.audio.applySettings(state.settings, previousTrack);
    this.renderSettings();
    const tracks = this.playlist()?.tracks || [];
    if (previousTrack && !tracks.some((track) => track.id === previousTrack.id)) {
      await this.audio.load(tracks[0] || null, false);
    } else if (!previousTrack && tracks.length) {
      await this.audio.load(this.initialTrack(), false);
    } else if (previousTrack) {
      const updated = tracks.find((track) => track.id === previousTrack.id);
      if (updated) this.audio.track = { ...this.audio.track, ...updated, duration: this.audio.track.duration };
    }
    this.render();
  }

  windowsChanged(windows) {
    const state = windows.main;
    this.minimized = Boolean(state?.minimized);
    document.getElementById('main-window').classList.toggle('selected', Boolean(state?.focused ?? true));
    document.getElementById('main-window').classList.toggle('shade', Boolean(state?.shade));
    this.root.classList.toggle('shade', Boolean(state?.shade));
    if (state?.shade) this.closeWinampMenu();
    this.elements['equalizer-button'].classList.toggle('selected', Boolean(windows.equalizer?.visible));
    this.elements['playlist-button'].classList.toggle('selected', Boolean(windows.playlist?.visible));
    this.syncAnimation();
  }

  async control(command) {
    if (!command || typeof command.type !== 'string') return;
    switch (command.type) {
      case 'play': await this.audio.play(); break;
      case 'pause': this.audio.pause(); break;
      case 'toggle': this.audio.status === 'play' ? this.audio.pause() : await this.audio.play(); break;
      case 'stop': this.audio.stop(); break;
      case 'next': await this.next(false); break;
      case 'previous': await this.previous(); break;
      case 'play-track': {
        const track = this.playlist()?.tracks.find((item) => item.id === command.trackId);
        if (track) {
          await this.api.updateSettings({ lastTrackId: track.id });
          await this.audio.load(track, true);
        }
        break;
      }
      case 'seek': await this.audio.seek(this.audio.snapshot().currentTime + Number(command.delta || 0)); break;
      case 'volume': this.updateSettings({ volume: Math.max(0, Math.min(100, this.state.settings.volume + Number(command.delta || 0))) }); break;
      default: break;
    }
  }

  async next(automatic) {
    const tracks = this.playlist()?.tracks || [];
    if (!tracks.length) return this.audio.stop();
    const current = tracks.findIndex((track) => track.id === this.audio.track?.id);
    let index;
    if (this.state.settings.shuffle && tracks.length > 1) {
      do { index = Math.floor(Math.random() * tracks.length); } while (index === current);
    } else {
      index = current + 1;
      if (index >= tracks.length) {
        if (!this.state.settings.repeat) {
          this.audio.stop();
          return;
        }
        index = 0;
      }
    }
    if (current < 0) index = 0;
    await this.api.updateSettings({ lastTrackId: tracks[index].id });
    await this.audio.load(tracks[index], true);
  }

  async previous() {
    if (this.audio.snapshot().currentTime > 3) return this.audio.seek(0);
    const tracks = this.playlist()?.tracks || [];
    if (!tracks.length) return;
    const current = tracks.findIndex((track) => track.id === this.audio.track?.id);
    const index = current <= 0 ? (this.state.settings.repeat ? tracks.length - 1 : 0) : current - 1;
    await this.api.updateSettings({ lastTrackId: tracks[index].id });
    await this.audio.load(tracks[index], this.audio.status === 'play');
  }

  toggleCountdown() {
    this.countdown = !this.countdown;
    this.renderTime();
  }

  onKey(event) {
    if (event.key === 'Escape') {
      this.closeWinampMenu();
      return;
    }
    if (event.target.matches('input, textarea') || event.target.isContentEditable) return;
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      if (key === 'o') { event.preventDefault(); this.addFiles(); }
      if (key === 'e') { event.preventDefault(); this.api.windowAction('toggle', 'equalizer'); }
      if (key === 'p') { event.preventDefault(); this.api.windowAction('toggle', 'playlist'); }
      if (key === 'd') { event.preventDefault(); this.updateSettings({ scale: this.state.settings.scale === 2 ? 1 : 2 }); }
      return;
    }
    if (event.code === 'Space') { event.preventDefault(); this.control({ type: 'toggle' }); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); this.control({ type: 'seek', delta: 5 }); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); this.control({ type: 'seek', delta: -5 }); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); this.control({ type: 'volume', delta: 5 }); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); this.control({ type: 'volume', delta: -5 }); }
  }

  syncAnimation() {
    const playing = this.playback.status === 'play';
    if (playing && !document.hidden && !this.minimized) {
      this.startAnimation();
    } else {
      this.stopAnimation();
      if (!playing) this.clearAnalyser();
    }
  }

  startAnimation() {
    if (this.animation !== null) return;
    this.lastFrame = performance.now();
    this.animation = requestAnimationFrame((time) => this.animate(time));
  }

  stopAnimation() {
    if (this.animation === null) return;
    cancelAnimationFrame(this.animation);
    this.animation = null;
  }

  advanceMarquee(delta) {
    const title = this.elements['track-title'];
    if (!title) return;
    if (!this.titleOverflow) {
      if (this.marqueeOffset !== 0) {
        this.marqueeOffset = 0;
        title.style.transform = 'translateX(0)';
        this.marqueeRenderedOffset = 0;
      }
      return;
    }
    this.marqueeOffset += delta * 0.025;
    if (this.marqueeOffset > this.titleWidth + 25) this.marqueeOffset = -154;
    const offset = -Math.floor(this.marqueeOffset);
    if (offset !== this.marqueeRenderedOffset) {
      this.marqueeRenderedOffset = offset;
      title.style.transform = `translateX(${offset}px)`;
    }
  }

  animate(now) {
    if (now - this.lastFrame >= FRAME_INTERVAL_MS - 1) {
      const delta = Math.min(100, now - this.lastFrame);
      this.lastFrame = now;
      this.advanceMarquee(delta);
      this.drawAnalyser();
    }
    if (this.playback.status === 'play' && !document.hidden && !this.minimized) {
      this.animation = requestAnimationFrame((time) => this.animate(time));
    } else {
      this.animation = null;
    }
  }

  clearAnalyser() {
    if (this.analyserCleared) return;
    const canvas = this.elements.visualizer;
    if (!canvas) return;
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    this.peaks.fill(0);
    this.analyserCleared = true;
  }

  drawAnalyser() {
    const canvas = this.elements.visualizer;
    if (!canvas) return;
    const data = this.audio.getFrequencyData();
    if (!data) return;
    if (this.paletteSkin !== this.root.dataset.skin) {
      const styles = getComputedStyle(this.root);
      this.paletteSkin = this.root.dataset.skin;
      this.palette = {
        top: styles.getPropertyValue('--vis-2').trim() || '#ef3110',
        upper: styles.getPropertyValue('--vis-9').trim() || '#d6b521',
        middle: styles.getPropertyValue('--vis-12').trim() || '#29ce10',
        bottom: styles.getPropertyValue('--vis-17').trim() || '#188408',
        peak: styles.getPropertyValue('--vis-23').trim() || '#969696',
      };
    }
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, 76, 16);
    this.analyserCleared = false;
    for (let band = 0; band < 19; band += 1) {
      const dataIndex = Math.min((data?.length || 1) - 1, Math.floor((band / 19) ** 1.7 * (data?.length || 1) * 0.72));
      const value = data ? data[dataIndex] / 255 : 0;
      const height = Math.max(0, Math.round(value * 15));
      for (let y = 0; y < height; y += 1) {
        const ratio = y / 15;
        context.fillStyle = ratio > 0.78 ? this.palette.top : ratio > 0.55 ? this.palette.upper : ratio > 0.3 ? this.palette.middle : this.palette.bottom;
        context.fillRect(band * 4, 15 - y, 3, 1);
      }
      if (height >= this.peaks[band]) this.peaks[band] = height;
      else if (Math.floor(nowSeconds() * 20) % 2 === 0) this.peaks[band] = Math.max(0, this.peaks[band] - 1);
      if (this.peaks[band] > 0) {
        context.fillStyle = this.palette.peak;
        context.fillRect(band * 4, 15 - this.peaks[band], 3, 1);
      }
    }
  }

  showError(error) {
    console.error(error);
    const message = error?.message || String(error);
    this.elements.marquee.title = message;
    this.root.dataset.error = message;
    bitmapText(this.elements['track-title'], `Error: ${message}`);
    clearTimeout(this.errorTimer);
    this.errorTimer = setTimeout(() => {
      delete this.root.dataset.error;
      this.renderTrack();
    }, 5000);
  }
}

function nowSeconds() {
  return performance.now() / 1000;
}

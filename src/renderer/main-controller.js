import { AudioPlayer } from './audio-player.js';
import { bitmapText, displayTitle, formatTime, setDigits } from './bitmap.js';
import { SKINS } from './skins.js';

const ACTIVE_CLASS = 'winamp-active';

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
    this.lastFrame = performance.now();
    this.peaks = new Array(19).fill(0);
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
    this.timer = window.setInterval(() => this.tick(), 100);
    this.animation = requestAnimationFrame((time) => this.animate(time));
    window.addEventListener('beforeunload', () => {
      clearInterval(this.timer);
      cancelAnimationFrame(this.animation);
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
    this.playback = this.audio.snapshot();
    this.renderTime();
    if (!this.seeking) this.renderPosition();
    this.api.sendPlayback({ ...this.playback, levels: this.audio.getLevels(19) });
    const milkdropAudio = this.audio.getTimeData();
    if (milkdropAudio) {
      this.api.sendMilkdropAudio(milkdropAudio);
    }
  }

  render() {
    this.renderTime();
    this.renderPosition();
    this.renderTrack();
    this.renderSettings();
  }

  renderTime() {
    this.root.dataset.status = this.playback.status;
    this.root.dataset.trackId = this.playback.trackId || '';
    for (const status of ['play', 'pause', 'stop', 'loading']) this.root.classList.remove(status);
    this.root.classList.add(this.playback.status === 'loading' ? 'stop' : this.playback.status);
    this.elements.time.classList.toggle('countdown', this.countdown);
    setDigits(this.digits, this.playback.currentTime, this.countdown, this.playback.duration);
  }

  renderPosition() {
    const ratio = this.playback.duration > 0 ? this.playback.currentTime / this.playback.duration : 0;
    this.elements.position.value = String(Math.round(ratio * 1000));
    this.elements.position.setAttribute('aria-valuetext', `${formatTime(this.playback.currentTime)} of ${formatTime(this.playback.duration)}`);
  }

  renderTrack() {
    const track = this.audio.track;
    const tracks = this.playlist()?.tracks || [];
    const index = tracks.findIndex((item) => item.id === track?.id);
    const title = track
      ? `${index + 1}. ${displayTitle(track)} (${formatTime(this.playback.duration || track.duration)}) *** `
      : 'WINAMP CLASSIC 1.0';
    bitmapText(this.elements['track-title'], title);
    this.elements.marquee.title = track ? `${displayTitle(track)}\n${track.path}` : 'Winamp Classic';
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
    document.getElementById('main-window').classList.toggle('selected', Boolean(state?.focused ?? true));
    document.getElementById('main-window').classList.toggle('shade', Boolean(state?.shade));
    this.root.classList.toggle('shade', Boolean(state?.shade));
    if (state?.shade) this.closeWinampMenu();
    this.elements['equalizer-button'].classList.toggle('selected', Boolean(windows.equalizer?.visible));
    this.elements['playlist-button'].classList.toggle('selected', Boolean(windows.playlist?.visible));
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

  animate(now) {
    const delta = Math.min(100, now - this.lastFrame);
    this.lastFrame = now;
    const title = this.elements['track-title'];
    const width = title.scrollWidth;
    if (width > 154) {
      this.marqueeOffset += delta * 0.025;
      if (this.marqueeOffset > width + 25) this.marqueeOffset = -154;
      title.style.transform = `translateX(${-Math.floor(this.marqueeOffset)}px)`;
    } else {
      this.marqueeOffset = 0;
      title.style.transform = 'translateX(0)';
    }
    this.drawAnalyser();
    this.animation = requestAnimationFrame((time) => this.animate(time));
  }

  drawAnalyser() {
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
    const canvas = this.elements.visualizer;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, 76, 16);
    const data = this.audio.getFrequencyData();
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

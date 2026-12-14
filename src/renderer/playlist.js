import { displayTitle, formatTime } from './bitmap.js';

export class PlaylistController {
  constructor(root, api, state) {
    this.root = root;
    this.api = api;
    this.state = state;
    this.selection = new Set();
    this.anchor = null;
    this.playback = { status: 'stop', currentTime: 0, duration: 0, trackId: null };
    this.window = document.getElementById('playlist-window');
    this.viewport = document.getElementById('playlist-viewport');
    this.scrollbar = document.getElementById('playlist-scrollbar');
    this.handle = document.getElementById('playlist-scrollbar-handle');
    this.manager = document.getElementById('playlist-manager');
    this.sortMenu = document.getElementById('sort-menu');
    this.lastPlaybackTrackId = undefined;
    this.lastRunningTime = '';
    this.lastAnalyserKey = null;
  }

  init() {
    this.bindWindowButtons();
    this.bindMenus();
    this.bindKeyboard();
    this.bindDrop();
    this.bindScrollbar();
    this.bindDialog();
    this.bindResize();
    this.api.onState((state) => {
      this.state = state;
      this.render();
    });
    this.api.onPlayback((playback) => {
      this.playback = playback;
      this.renderPlayback();
    });
    this.api.onWindows((windows) => {
      this.window.classList.toggle('selected', Boolean(windows.playlist?.focused ?? true));
      this.window.classList.toggle('shade', Boolean(windows.playlist?.shade));
    });
    this.render();
  }

  playlist() {
    return this.state.playlists.find((playlist) => playlist.id === this.state.activePlaylistId) || this.state.playlists[0];
  }

  tracks() {
    return this.playlist()?.tracks || [];
  }

  bindWindowButtons() {
    document.getElementById('playlist-close-button').addEventListener('click', () => this.api.windowAction('close', 'playlist'));
    document.getElementById('playlist-shade-button').addEventListener('click', () => this.api.windowAction('shade', 'playlist'));
    document.querySelector('.playlist-top').addEventListener('dblclick', (event) => {
      if (event.target.closest('button')) return;
      this.api.windowAction('shade', 'playlist');
    });
  }

  bindMenus() {
    const menus = [...document.querySelectorAll('.playlist-menu')];
    menus.forEach((menu) => {
      menu.addEventListener('click', (event) => {
        if (event.target.closest('[data-action]')) return;
        event.stopPropagation();
        const opening = !menu.classList.contains('selected');
        this.closeMenus();
        menu.classList.toggle('selected', opening);
        menu.querySelector('ul')?.classList.toggle('hover', opening);
      });
      menu.addEventListener('pointerleave', () => menu.querySelector('ul')?.classList.remove('hover'));
    });
    document.querySelectorAll('[data-action]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        const action = button.dataset.action;
        this.closeMenus();
        this.perform(action).catch(this.reportError);
      });
    });
    document.querySelectorAll('[data-sort]').forEach((button) => {
      button.addEventListener('click', () => {
        this.sortMenu.hidden = true;
        this.api.sortTracks(button.dataset.sort).catch(this.reportError);
      });
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.playlist-menu')) this.closeMenus();
      if (!event.target.closest('#sort-menu')) this.sortMenu.hidden = true;
      if (!event.target.closest('#playlist-manager')) this.manager.hidden = true;
      if (!event.target.closest('#track-context-menu')) document.getElementById('track-context-menu')?.remove();
    });
  }

  closeMenus() {
    document.querySelectorAll('.playlist-menu.selected').forEach((menu) => menu.classList.remove('selected'));
  }

  async perform(action) {
    switch (action) {
      case 'add-files': await this.api.addFiles(); break;
      case 'add-folder': await this.api.addFolder(); break;
      case 'remove-selected': await this.api.removeTracks([...this.selection]); this.selection.clear(); break;
      case 'remove-all': await this.api.clearTracks(); this.selection.clear(); break;
      case 'crop': await this.api.clearTracks({ crop: true, ids: [...this.selection] }); break;
      case 'select-all': this.selection = new Set(this.tracks().map((track) => track.id)); this.renderSelection(); break;
      case 'select-none': this.selection.clear(); this.renderSelection(); break;
      case 'invert-selection': {
        this.selection = new Set(this.tracks().filter((track) => !this.selection.has(track.id)).map((track) => track.id));
        this.renderSelection();
        break;
      }
      case 'file-info': {
        const id = this.selection.values().next().value || this.playback.trackId;
        if (id) await this.api.showTrackInfo(id);
        break;
      }
      case 'sort-title': await this.api.sortTracks('title'); break;
      case 'sort-menu': this.sortMenu.hidden = !this.sortMenu.hidden; break;
      case 'new-list': this.openDialog('NEW PLAYLIST', this.uniqueName('New playlist'), async (name) => this.api.createPlaylist(name)); break;
      case 'load-list': await this.api.importPlaylist(); break;
      case 'save-list': await this.api.exportPlaylist(); break;
      case 'manage-lists': this.showManager(); break;
      default: break;
    }
  }

  uniqueName(base) {
    const names = new Set(this.state.playlists.map((playlist) => playlist.name));
    if (!names.has(base)) return base;
    let index = 2;
    while (names.has(`${base} ${index}`)) index += 1;
    return `${base} ${index}`;
  }

  showManager() {
    this.manager.replaceChildren();
    const heading = document.createElement('div');
    heading.className = 'menu-heading';
    heading.textContent = 'PLAYLISTS';
    this.manager.appendChild(heading);
    for (const playlist of this.state.playlists) {
      const button = document.createElement('button');
      button.textContent = `${playlist.name} (${playlist.tracks.length})`;
      button.title = `Switch to ${playlist.name}`;
      button.classList.toggle('active-playlist', playlist.id === this.state.activePlaylistId);
      button.addEventListener('click', async () => {
        this.manager.hidden = true;
        this.selection.clear();
        await this.api.switchPlaylist(playlist.id).catch(this.reportError);
      });
      this.manager.appendChild(button);
    }
    this.manager.appendChild(Object.assign(document.createElement('div'), { className: 'menu-separator' }));
    const rename = document.createElement('button');
    rename.textContent = 'RENAME CURRENT';
    rename.addEventListener('click', () => {
      this.manager.hidden = true;
      this.openDialog('RENAME PLAYLIST', this.playlist().name, async (name) => this.api.renamePlaylist(this.playlist().id, name));
    });
    const remove = document.createElement('button');
    remove.textContent = 'DELETE CURRENT';
    remove.addEventListener('click', async () => {
      this.manager.hidden = true;
      this.selection.clear();
      await this.api.deletePlaylist(this.playlist().id).catch(this.reportError);
    });
    this.manager.append(rename, remove);
    this.manager.hidden = false;
  }

  openDialog(title, initialValue, action) {
    this.dialogAction = action;
    const dialog = document.getElementById('classic-dialog');
    document.getElementById('dialog-title').textContent = title;
    const input = document.getElementById('dialog-input');
    input.value = initialValue;
    dialog.hidden = false;
    input.focus();
    input.select();
  }

  closeDialog() {
    document.getElementById('classic-dialog').hidden = true;
    this.dialogAction = null;
    this.viewport.focus();
  }

  bindDialog() {
    document.getElementById('dialog-ok').addEventListener('click', async () => {
      const action = this.dialogAction;
      const value = document.getElementById('dialog-input').value.trim();
      if (!action || !value) return;
      this.closeDialog();
      await action(value).catch(this.reportError);
    });
    document.getElementById('dialog-cancel').addEventListener('click', () => this.closeDialog());
    document.getElementById('dialog-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); document.getElementById('dialog-ok').click(); }
      if (event.key === 'Escape') { event.preventDefault(); this.closeDialog(); }
    });
  }

  render() {
    const tracks = this.tracks();
    const validIds = new Set(tracks.map((track) => track.id));
    this.selection = new Set([...this.selection].filter((id) => validIds.has(id)));
    const fragment = document.createDocumentFragment();
    tracks.forEach((track, index) => {
      const row = document.createElement('div');
      row.className = 'track-row';
      row.dataset.trackId = track.id;
      row.dataset.index = String(index);
      row.draggable = true;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-label', `${index + 1}. ${displayTitle(track)}, ${formatTime(track.duration)}`);
      row.title = `${track.path}\n${track.bitrate || '?'} kbps · ${track.sampleRate ? track.sampleRate / 1000 : '?'} kHz`;
      const title = document.createElement('div');
      title.className = 'track-title';
      title.textContent = `${index + 1}. ${displayTitle(track)}`;
      const duration = document.createElement('div');
      duration.className = 'track-duration';
      duration.textContent = formatTime(track.duration);
      row.append(title, duration);
      row.addEventListener('click', (event) => this.selectTrack(track.id, event));
      row.addEventListener('dblclick', () => this.api.control({ type: 'play-track', trackId: track.id }));
      row.addEventListener('contextmenu', (event) => this.showTrackMenu(event, track));
      row.addEventListener('dragstart', (event) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-winamp-track', track.id);
        event.dataTransfer.setData('text/plain', track.id);
      });
      row.addEventListener('dragover', (event) => {
        if (event.dataTransfer.types.includes('application/x-winamp-track')) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          row.classList.add('drag-over');
        }
      });
      row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
      row.addEventListener('drop', (event) => {
        const id = event.dataTransfer.getData('application/x-winamp-track');
        if (!id) return;
        event.preventDefault();
        row.classList.remove('drag-over');
        this.api.reorderTrack(id, index).catch(this.reportError);
      });
      fragment.appendChild(row);
    });
    this.viewport.replaceChildren(fragment);
    this.viewport.setAttribute('aria-rowcount', String(tracks.length));
    // Rows are brand new, so the cached playback state must be re-applied.
    this.lastPlaybackTrackId = undefined;
    this.renderSelection();
    this.renderPlayback();
    requestAnimationFrame(() => this.updateScrollbar());
  }

  selectTrack(id, event = {}) {
    const tracks = this.tracks();
    const index = tracks.findIndex((track) => track.id === id);
    if (event.shiftKey && this.anchor !== null) {
      const start = Math.min(this.anchor, index);
      const end = Math.max(this.anchor, index);
      this.selection = new Set(tracks.slice(start, end + 1).map((track) => track.id));
    } else if (event.ctrlKey || event.metaKey) {
      if (this.selection.has(id)) this.selection.delete(id);
      else this.selection.add(id);
      this.anchor = index;
    } else {
      this.selection = new Set([id]);
      this.anchor = index;
    }
    this.renderSelection();
  }

  renderSelection() {
    this.viewport.querySelectorAll('.track-row').forEach((row) => {
      const selected = this.selection.has(row.dataset.trackId);
      row.classList.toggle('selected', selected);
      row.setAttribute('aria-selected', String(selected));
    });
  }

  renderPlayback() {
    if (this.playback.trackId !== this.lastPlaybackTrackId) {
      this.lastPlaybackTrackId = this.playback.trackId;
      this.viewport.querySelectorAll('.track-row').forEach((row) => {
        row.classList.toggle('current', row.dataset.trackId === this.playback.trackId);
      });
    }
    const total = this.tracks().reduce((sum, track) => sum + (track.duration || 0), 0);
    const running = `${formatTime(this.playback.currentTime)}/${formatTime(total)}`;
    if (running !== this.lastRunningTime) {
      this.lastRunningTime = running;
      document.getElementById('playlist-running-time').textContent = running;
      document.getElementById('playlist-mini-time').textContent = formatTime(this.playback.currentTime);
    }
    this.drawAnalyser(this.playback.levels);
  }

  showTrackMenu(event, track) {
    event.preventDefault();
    if (!this.selection.has(track.id)) this.selectTrack(track.id);
    document.getElementById('track-context-menu')?.remove();
    const menu = document.createElement('div');
    menu.id = 'track-context-menu';
    menu.className = 'pixel-menu';
    const actions = [
      ['PLAY', () => this.api.control({ type: 'play-track', trackId: track.id })],
      ['FILE INFO', () => this.api.showTrackInfo(track.id)],
      ['REMOVE FROM PLAYLIST', () => this.api.removeTracks([...this.selection])],
    ];
    for (const [label, action] of actions) {
      const button = document.createElement('button');
      button.textContent = label;
      button.addEventListener('click', () => { menu.remove(); Promise.resolve(action()).catch(this.reportError); });
      menu.appendChild(button);
    }
    const scale = this.state.settings.scale;
    const bounds = this.window.getBoundingClientRect();
    menu.style.left = `${(event.clientX - bounds.left) / scale}px`;
    menu.style.top = `${(event.clientY - bounds.top) / scale}px`;
    this.window.appendChild(menu);
  }

  bindKeyboard() {
    document.addEventListener('keydown', (event) => {
      if (!document.getElementById('classic-dialog').hidden) return;
      if (event.target.matches('input, textarea') || event.target.isContentEditable) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        this.selection = new Set(this.tracks().map((track) => track.id));
        this.renderSelection();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        this.api.updateSettings({ scale: this.state.settings.scale === 2 ? 1 : 2 }).catch(this.reportError);
      } else if (event.key === 'Delete' && this.selection.size) {
        event.preventDefault();
        this.api.removeTracks([...this.selection]).then(() => this.selection.clear()).catch(this.reportError);
      } else if (event.key === 'Enter' && this.selection.size) {
        event.preventDefault();
        this.api.control({ type: 'play-track', trackId: this.selection.values().next().value });
      } else if (event.code === 'Space') {
        event.preventDefault();
        this.api.control({ type: 'toggle' });
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const tracks = this.tracks();
        if (!tracks.length) return;
        const current = tracks.findIndex((track) => this.selection.has(track.id));
        const next = Math.max(0, Math.min(tracks.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)));
        this.selectTrack(tracks[next].id);
        this.viewport.querySelector(`[data-track-id="${CSS.escape(tracks[next].id)}"]`)?.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  bindDrop() {
    document.addEventListener('dragover', (event) => {
      if (event.dataTransfer.types.includes('Files')) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        document.getElementById('playlist-drop-message').hidden = false;
      }
    });
    document.addEventListener('dragleave', (event) => {
      if (!event.relatedTarget) document.getElementById('playlist-drop-message').hidden = true;
    });
    document.addEventListener('drop', (event) => {
      document.getElementById('playlist-drop-message').hidden = true;
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      const paths = [...event.dataTransfer.files].map((file) => this.api.pathForFile(file)).filter(Boolean);
      if (paths.length) this.api.addPaths(paths).catch(this.reportError);
    });
  }

  bindScrollbar() {
    this.viewport.addEventListener('scroll', () => requestAnimationFrame(() => this.updateScrollbar()), { passive: true });
    document.getElementById('playlist-scroll-up-button').addEventListener('click', () => this.viewport.scrollBy({ top: -26 }));
    document.getElementById('playlist-scroll-down-button').addEventListener('click', () => this.viewport.scrollBy({ top: 26 }));
    this.handle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      this.handle.setPointerCapture(event.pointerId);
      this.scrollbar.classList.add('winamp-active');
    });
    this.handle.addEventListener('pointermove', (event) => {
      if (!this.handle.hasPointerCapture(event.pointerId)) return;
      const rect = this.scrollbar.getBoundingClientRect();
      const scale = this.state.settings.scale;
      const available = Math.max(1, rect.height / scale - 38);
      const ratio = Math.max(0, Math.min(1, ((event.clientY - rect.top) / scale - 15) / available));
      this.viewport.scrollTop = ratio * (this.viewport.scrollHeight - this.viewport.clientHeight);
    });
    const release = (event) => {
      if (this.handle.hasPointerCapture(event.pointerId)) this.handle.releasePointerCapture(event.pointerId);
      this.scrollbar.classList.remove('winamp-active');
    };
    this.handle.addEventListener('pointerup', release);
    this.handle.addEventListener('pointercancel', release);
  }

  updateScrollbar() {
    const max = this.viewport.scrollHeight - this.viewport.clientHeight;
    const ratio = max > 0 ? this.viewport.scrollTop / max : 0;
    const available = Math.max(0, this.scrollbar.clientHeight - 38);
    this.handle.style.top = `${15 + ratio * available}px`;
    this.handle.style.visibility = max > 0 ? 'visible' : 'hidden';
    this.handle.setAttribute('aria-valuemin', '0');
    this.handle.setAttribute('aria-valuemax', String(Math.max(0, max)));
    this.handle.setAttribute('aria-valuenow', String(Math.round(this.viewport.scrollTop)));
  }

  bindResize() {
    const target = document.getElementById('playlist-resize-target');
    target.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      target.setPointerCapture(event.pointerId);
      const scale = this.state.settings.scale === 1 ? 1 : 2;
      this.resizing = { x: event.screenX, y: event.screenY, width: this.root.offsetWidth * scale, height: this.root.offsetHeight * scale };
    });
    target.addEventListener('pointermove', (event) => {
      if (!this.resizing || !target.hasPointerCapture(event.pointerId)) return;
      const width = this.resizing.width + event.screenX - this.resizing.x;
      const height = this.resizing.height + event.screenY - this.resizing.y;
      this.api.resizePlaylist(width, height).catch(this.reportError);
    });
    const stop = (event) => {
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
      this.resizing = null;
    };
    target.addEventListener('pointerup', stop);
    target.addEventListener('pointercancel', stop);
  }

  drawAnalyser(levels) {
    const canvas = document.getElementById('playlist-analyser');
    if (!canvas) return;
    const key = Array.isArray(levels) ? levels.join(',') : '';
    if (key === this.lastAnalyserKey) return;
    this.lastAnalyserKey = key;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!Array.isArray(levels)) return;
    levels.forEach((level, index) => {
      const height = Math.round(level * 28);
      context.fillStyle = '#29ce10';
      context.fillRect(index * 4, 30 - height, 2, height);
      if (height > 20) {
        context.fillStyle = '#ef3110';
        context.fillRect(index * 4, 30 - height, 2, height - 20);
      }
    });
  }

  reportError(error) {
    console.error(error);
    const menu = document.getElementById('playlist-manager');
    menu.replaceChildren();
    const message = document.createElement('div');
    message.className = 'menu-heading';
    message.textContent = error?.message || String(error);
    menu.appendChild(message);
    menu.hidden = false;
    setTimeout(() => { menu.hidden = true; }, 5000);
  }
}

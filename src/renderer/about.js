import { formatTime } from './bitmap.js';
import { getSkin } from './skins.js';

export class AboutController {
  constructor(root, api, state) {
    this.root = root;
    this.api = api;
    this.state = state;
  }

  init() {
    document.getElementById('about-ok').addEventListener('click', () => this.api.closeAbout());
    document.getElementById('close').addEventListener('click', () => this.api.closeAbout());
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.api.closeAbout();
    });
    this.api.onState((state) => {
      this.state = state;
      this.render();
    });
    this.render();
    document.getElementById('about-ok').focus();
  }

  render() {
    const playlist = this.state.playlists.find((item) => item.id === this.state.activePlaylistId) || this.state.playlists[0];
    const trackCount = this.state.playlists.reduce((sum, item) => sum + item.tracks.length, 0);
    const duration = this.state.playlists.reduce((sum, item) => sum + item.tracks.reduce((total, track) => total + (track.duration || 0), 0), 0);
    document.getElementById('about-skin-name').textContent = getSkin(this.state.settings.skin).name;
    document.getElementById('about-library').textContent = `${this.state.playlists.length} playlists · ${trackCount} local tracks · ${formatTime(duration, true)}`;
    document.getElementById('about-playlist').textContent = `Current playlist: ${playlist?.name || 'Default playlist'}`;
  }
}

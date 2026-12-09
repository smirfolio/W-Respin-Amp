import { SKINS } from '../../assets/skins/manifest.js';

export { SKINS };

export function getSkin(id) {
  return SKINS.find((skin) => skin.id === id) || SKINS[0];
}

const CURSOR_PROPERTIES = {
  VOLBAL: '--cursor-volume',
  POSBAR: '--cursor-position',
  EQSLID: '--cursor-eq',
  PVSCROLL: '--cursor-playlist-scroll',
  PSIZE: '--cursor-resize',
};

export function applySkin(root, id) {
  const skin = getSkin(id);
  if (!skin) return;
  root.dataset.skin = skin.id;
  root.style.setProperty('--skin-normal', skin.playlist.normal);
  root.style.setProperty('--skin-current', skin.playlist.current);
  root.style.setProperty('--skin-background', skin.playlist.background);
  root.style.setProperty('--skin-selected', skin.playlist.selected);
  root.style.setProperty('--skin-font', skin.playlist.font);
  skin.visualizer.forEach((color, index) => root.style.setProperty(`--vis-${index}`, color));
  const base = `../../assets/skins/${skin.id}`;
  for (const [cursor, property] of Object.entries(CURSOR_PROPERTIES)) {
    if (skin.cursors[cursor]) root.style.setProperty(property, `url("${base}/${skin.cursors[cursor]}")`);
    else root.style.removeProperty(property);
  }

  let link = document.getElementById('active-skin');
  if (!link) {
    link = document.createElement('link');
    link.id = 'active-skin';
    link.rel = 'stylesheet';
    document.head.appendChild(link);
  }
  if (link.dataset.skin !== skin.id) {
    delete root.dataset.skinLoaded;
    link.dataset.skin = skin.id;
    link.onload = () => {
      root.dataset.skinLoaded = skin.id;
      delete root.dataset.skinError;
    };
    link.onerror = () => { root.dataset.skinError = `Could not load ${skin.name}`; };
    link.href = `${base}/skin.css`;
  } else if (link.sheet) {
    root.dataset.skinLoaded = skin.id;
  }
}

import { mainTemplate, equalizerTemplate, playlistTemplate, aboutTemplate, milkdropTemplate } from './templates.js';
import { MainController } from './main-controller.js';
import { EqualizerController } from './equalizer.js';
import { PlaylistController } from './playlist.js';
import { AboutController } from './about.js';
import { MilkdropController } from './milkdrop.js';
import { applySkin } from './skins.js';

const root = document.getElementById('webamp');
const type = new URLSearchParams(location.search).get('window') || 'main';
root.dataset.window = type;
document.title = {
  main: 'W-Respin-Amp',
  equalizer: 'W-Respin-Amp Equalizer',
  playlist: 'W-Respin-Amp Playlist',
  about: 'About W-Respin-Amp Classic',
  milkdrop: 'Milkdrop Visualization',
}[type] || 'Winamp';

root.innerHTML = type === 'main'
  ? mainTemplate()
  : type === 'equalizer'
    ? equalizerTemplate()
    : type === 'about'
      ? aboutTemplate()
      : type === 'milkdrop'
        ? milkdropTemplate()
        : playlistTemplate();

let currentState;
let controller;

function applyScale(state) {
  currentState = state;
  const scale = state.settings.scale === 1 ? 1 : 2;
  root.style.setProperty('--winamp-scale', String(scale));
  const milkdropFullscreen = type === 'milkdrop' && Boolean(state.windows?.milkdrop?.fullscreen);
  if (milkdropFullscreen) {
    // The native fullscreen window takes over the current display, so the
    // scaled Webamp canvas must fill the whole viewport instead of the
    // remembered window size.
    root.style.width = `${window.innerWidth / scale}px`;
    root.style.height = `${window.innerHeight / scale}px`;
  } else if (type === 'playlist' || type === 'milkdrop') {
    // Fluid skinned windows must cover the real viewport. Fractional display
    // scaling can make the native window a pixel or two larger than the
    // requested size; using the remembered size would expose a black edge.
    root.style.width = `${window.innerWidth / scale}px`;
    root.style.height = `${window.innerHeight / scale}px`;
  } else {
    root.style.width = '275px';
    root.style.height = type === 'about' ? '190px' : `${state.windows?.[type]?.shade ? 14 : 116}px`;
  }
}

function installWindowDragging() {
  if (!['main', 'equalizer', 'playlist', 'milkdrop'].includes(type)) return;
  const titleBar = root.querySelector('#title-bar, .title-bar');
  let drag = null;
  let lastTitlePointerDown = 0;
  const point = (event) => ({ screenX: event.screenX, screenY: event.screenY });

  titleBar.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('button, input')) return;
    if (type === 'milkdrop') {
      // The drag handler prevents the compatibility dblclick event, so detect
      // a double click on the title bar ourselves.
      const now = performance.now();
      if (now - lastTitlePointerDown < 350) {
        lastTitlePointerDown = 0;
        window.winamp.windowAction('fullscreen', 'milkdrop');
        return;
      }
      lastTitlePointerDown = now;
    }
    event.preventDefault();
    drag = { pointerId: event.pointerId, last: point(event) };
    titleBar.setPointerCapture(event.pointerId);
    window.winamp.windowDragStart(type, drag.last);
  });
  titleBar.addEventListener('pointermove', (event) => {
    if (!drag || drag.pointerId !== event.pointerId || !(event.buttons & 1)) return;
    const next = point(event);
    if (drag.last.screenX === next.screenX && drag.last.screenY === next.screenY) return;
    lastTitlePointerDown = 0;
    drag.last = next;
    window.winamp.windowDragMove(type, drag.last);
  });
  const end = (event, includeFinalPoint) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const active = drag;
    drag = null;
    if (includeFinalPoint) {
      const finalPoint = point(event);
      if (active.last.screenX !== finalPoint.screenX || active.last.screenY !== finalPoint.screenY) {
        active.last = finalPoint;
        window.winamp.windowDragMove(type, active.last);
      }
    }
    if (titleBar.hasPointerCapture(event.pointerId)) titleBar.releasePointerCapture(event.pointerId);
    window.winamp.windowDragEnd(type, active.last);
  };
  titleBar.addEventListener('pointerup', (event) => end(event, true));
  titleBar.addEventListener('pointercancel', (event) => end(event, false));
  titleBar.addEventListener('lostpointercapture', (event) => end(event, false));
}

async function start() {
  if (!window.winamp) throw new Error('This player must run inside Electron');
  const state = await window.winamp.getState();
  applyScale(state);
  installWindowDragging();
  applySkin(root, state.settings.skin);
  window.winamp.onState((nextState) => {
    applyScale(nextState);
    applySkin(root, nextState.settings.skin);
  });
  window.winamp.onWindows((nextWindows) => {
    currentState = { ...currentState, windows: nextWindows };
    applyScale(currentState);
    if (type === 'playlist' && controller) requestAnimationFrame(() => controller.updateScrollbar());
  });
  if (type === 'main') controller = new MainController(root, window.winamp, state);
  else if (type === 'equalizer') controller = new EqualizerController(root, window.winamp, state);
  else if (type === 'about') controller = new AboutController(root, window.winamp, state);
  else if (type === 'milkdrop') controller = new MilkdropController(root, window.winamp, state);
  else controller = new PlaylistController(root, window.winamp, state);
  await controller.init();
  window.addEventListener('resize', () => {
    applyScale(currentState);
    if (type === 'playlist') requestAnimationFrame(() => controller.updateScrollbar());
  });
  document.documentElement.dataset.ready = 'true';
}

start().catch((error) => {
  console.error('W-Respin-Amp initialization failed', error);
  root.innerHTML = '';
  const message = document.createElement('div');
  message.style.cssText = 'width:265px;padding:5px;background:#000;color:#0f0;font:10px monospace';
  message.textContent = `W-Respin-Amp ERROR: ${error.message}`;
  root.appendChild(message);
  document.documentElement.dataset.ready = 'error';
});

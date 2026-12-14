'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { app, BrowserWindow, ipcMain, dialog, screen, shell, nativeImage } = require('electron');
const { LibraryStore } = require('./library-store.cjs');
const { WindowDocking } = require('./window-docking.cjs');
const { loadMilkdropScripts } = require('./milkdrop-scripts.cjs');
const { syncLinuxShortcut } = require('./linux-shortcut.cjs');
const bundledSkins = require('../assets/skins/manifest.json');
const { displayTitle, formatTime } = require('./library-utils.cjs');

const isDevelopment = process.argv.includes('--dev');
if (process.env.WINAMP_DATA_DIR) app.setPath('userData', path.resolve(process.env.WINAMP_DATA_DIR));
let store;
let mainWindow;
let aboutWindow;
let milkdropFullscreen = false;
let milkdropDesktop = false;
let milkdropBoundsBeforeFullscreen = null;
let quitting = false;
const windows = { main: null, equalizer: null, playlist: null, milkdrop: null };
const windowDrags = new Map();
const intendedSizes = new Map();
const shapeSizes = new Map();
const docking = new WindowDocking(windows, 20, (id, bounds) => {
  const size = intendedSizes.get(id);
  return size ? { ...bounds, width: size.width, height: size.height } : bounds;
}, 2);
const shades = { main: false, equalizer: false, playlist: false };
const restoreSizes = new Map();
const SHAPE_EDGE_PADDING = 2;
// Linux window managers do not read the icon from an AppImage bundle, so the
// icon must also be attached to every window at runtime. Native window APIs
// cannot read inside app.asar, so packaged builds use the copy from
// extraResources (resources/icon.png). Chromium publishes _NET_WM_ICON in one
// X11 request, which caps the usable icon size; 128x128 fits comfortably.
const APP_ICON_SOURCE = (() => {
  const source = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(__dirname, '..', 'assets', 'RespW.png');
  const image = nativeImage.createFromPath(source);
  return image.isEmpty() ? undefined : image;
})();
const APP_ICON = APP_ICON_SOURCE?.resize({ width: 128, height: 128, quality: 'best' });

// On Linux a packaged app creates a desktop launcher on first run. Subsequent
// runs repair it when the launcher is missing or points at an old executable
// path (e.g. after the user moved the AppImage to another folder).
function ensureLinuxDesktopShortcut() {
  if (process.platform !== 'linux' || !app.isPackaged) return;
  const appImage = process.env.APPIMAGE ? path.resolve(process.env.APPIMAGE) : null;
  const executable = appImage || process.execPath;
  let desktopDir;
  try {
    desktopDir = app.getPath('desktop');
  } catch {
    desktopDir = '';
  }
  if (!desktopDir) desktopDir = path.join(app.getPath('home'), 'Desktop');
  const iconPath = path.join(app.getPath('home'), '.local', 'share', 'icons', 'hicolor', '256x256', 'apps', 'w-respin-amp.png');
  const result = syncLinuxShortcut({
    desktopDir,
    executable,
    iconPath,
    arguments: appImage ? ['--no-sandbox'] : [],
    iconPng: APP_ICON_SOURCE
      ? () => APP_ICON_SOURCE.resize({ width: 256, height: 256, quality: 'best' }).toPNG()
      : undefined,
  });
  if (result.status !== 'unchanged') {
    // GNOME only launches desktop files marked as trusted; ignore failures on
    // desktops that do not provide gio or its metadata backend.
    execFile('gio', ['set', result.shortcutPath, 'metadata::trusted', 'true'], { timeout: 3000 }, () => {});
  }
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('force-device-scale-factor', '0.75');
const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.quit();

function broadcast(channel, payload) {
  for (const window of Object.values(windows)) {
    if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
  }
}

function broadcastState() {
  broadcast('state:changed', { ...store.snapshot(), windows: windowState() });
}

function windowState() {
  return Object.fromEntries(Object.entries(windows).map(([name, window]) => {
    const size = intendedSizes.get(name);
    const base = {
      visible: Boolean(window && !window.isDestroyed() && window.isVisible()),
      minimized: Boolean(window && !window.isDestroyed() && window.isMinimized()),
      focused: Boolean(window && !window.isDestroyed() && window.isFocused()),
      shade: shades[name],
      width: size?.width || 0,
      height: size?.height || 0,
    };
    if (name === 'milkdrop') {
      return [name, { ...base, fullscreen: milkdropFullscreen, desktop: milkdropDesktop }];
    }
    return [name, base];
  }));
}

function broadcastWindows() {
  broadcast('windows:changed', windowState());
}

async function mutate(operation) {
  const outcome = await operation();
  broadcastState();
  return outcome;
}

function scaledBounds(type, width, height) {
  const scale = store?.state.settings.scale || 2;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

function defaultLayout() {
  const area = screen.getPrimaryDisplay().workArea;
  const scale = store.state.settings.scale;
  const fullHeight = 538 * scale;
  const x = Math.round(area.x + (area.width - 275 * scale) / 2);
  const y = Math.round(area.y + Math.max(8, (area.height - fullHeight) / 2));
  return {
    main: { x, y },
    equalizer: { x, y: y + 116 * scale - 2 },
    playlist: { x, y: y + 232 * scale - 4 },
    milkdrop: { x, y: y + 422 * scale - 6 },
  };
}

function setWindowShape(window, size) {
  if (process.platform === 'win32') {
    window.setShape([{ x: 0, y: 0, width: size.width, height: size.height }]);
  }
}

function applyWindowShape(type) {
  const window = windows[type];
  const size = shapeSizes.get(type);
  if (!window || window.isDestroyed() || !size) return;
  setWindowShape(window, size);
}

function captureWindowShape(type) {
  const window = windows[type];
  if (!window || window.isDestroyed()) return;
  const [width, height] = window.getContentSize();
  shapeSizes.set(type, { width: width + SHAPE_EDGE_PADDING, height: height + SHAPE_EDGE_PADDING });
}

function createWindow(type) {
  const playlist = type === 'playlist';
  const milkdrop = type === 'milkdrop';
  const initialHeight = playlist ? 190 : milkdrop ? 116 : 116;
  const layout = defaultLayout();
  const size = scaledBounds(type, 275, initialHeight);
  intendedSizes.set(type, { ...size });
  const window = new BrowserWindow({
    ...layout[type],
    ...size,
    useContentSize: true,
    frame: false,
    roundedCorners: true,
    resizable: playlist || milkdrop,
    minimizable: true,
    maximizable: false,
    fullscreenable: milkdrop,
    show: false,
    autoHideMenuBar: true,
    hasShadow: false,
    backgroundColor: '#000000',
    icon: APP_ICON,
    skipTaskbar: type !== 'main',
    title: playlist ? 'W-Respin-Amp Playlist' : type === 'equalizer' ? 'W-Respin-Amp Equalizer' : type === 'milkdrop' ? 'Milkdrop Visualization' : 'W-Respin-Amp',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: true,
      spellcheck: false,
      // The main window owns audio playback and the playback broadcast, so it
      // keeps its timers running while hidden or minimized. The auxiliary
      // windows are throttled by Chromium whenever they are not visible.
      backgroundThrottling: type === 'main',
    },
  });
  if (playlist) {
    window.setMinimumSize(...Object.values(scaledBounds(type, 275, 116)));
  } else if (milkdrop) {
    window.setMinimumSize(...Object.values(scaledBounds(type, 160, 82)));
  } else {
    window.setResizable(false);
  }
  windows[type] = window;
  if (type === 'main') mainWindow = window;
  window.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { window: type } });
  window.once('ready-to-show', () => {
    // Rounding on fractional-DPI displays can leave the native window a few
    // pixels larger than the requested content size. Normalize once so the
    // renderer never has an unpainted black edge to fill.
    docking.suppressNativeMoves(type, 400);
    const size = intendedSizes.get(type);
    if (size) window.setContentSize(size.width, size.height);
    captureWindowShape(type);
    applyWindowShape(type);
    window.show();
    docking.attachExisting(type);
    broadcastWindows();
  });
  window.on('focus', broadcastWindows);
  window.on('blur', broadcastWindows);
  window.on('show', broadcastWindows);
  window.on('hide', broadcastWindows);
  window.on('minimize', broadcastWindows);
  window.on('restore', broadcastWindows);
  window.on('move', () => docking.handleMove(type));
  window.on('resize', () => {
    if (type === 'milkdrop') captureWindowShape(type);
    applyWindowShape(type);
    docking.attachExisting(type);
  });
  window.on('close', (event) => {
    if (type !== 'main' && !quitting) {
      event.preventDefault();
      window.hide();
    }
  });
  if (milkdrop) {
    // Handle the OS leaving fullscreen (for example with Esc) so the renderer
    // drops its fullscreen chrome and the saved window bounds come back.
    window.on('leave-full-screen', () => {
      if (!milkdropFullscreen) return;
      milkdropFullscreen = false;
      const restore = milkdropBoundsBeforeFullscreen;
      milkdropBoundsBeforeFullscreen = null;
      if (restore && !window.isDestroyed()) {
        docking.suppressNativeMoves('milkdrop', 600);
        window.setBounds(restore);
        docking.attachExisting('milkdrop');
      }
      broadcastWindows();
    });
  }
  window.on('closed', () => {
    windowDrags.delete(type);
    docking.detach(type);
    windows[type] = null;
    if (type === 'milkdrop') {
      milkdropFullscreen = false;
      milkdropDesktop = false;
      milkdropBoundsBeforeFullscreen = null;
    }
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  if (isDevelopment && type === 'main') window.webContents.openDevTools({ mode: 'detach' });
  docking.attachExisting(type);
  return window;
}

async function showOpenDialog(kind) {
  const parent = BrowserWindow.getFocusedWindow() || mainWindow;
  const options = kind === 'folder'
    ? { properties: ['openDirectory'] }
    : {
        title: 'Add MP3 files',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'MP3 audio', extensions: ['mp3'] }],
      };
  const result = await dialog.showOpenDialog(parent, options);
  if (result.canceled || !result.filePaths.length) return { result: { added: [], skipped: [] }, state: store.snapshot() };
  return mutate(() => store.addPaths(result.filePaths));
}

async function importPlaylist() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Load playlist',
    properties: ['openFile'],
    filters: [{ name: 'Playlists', extensions: ['m3u', 'm3u8'] }],
  });
  if (result.canceled || !result.filePaths[0]) return { result: { added: [], skipped: [] }, state: store.snapshot() };
  return mutate(() => store.importM3u(result.filePaths[0]));
}

async function exportPlaylist() {
  const playlist = store.activePlaylist();
  const safeName = playlist.name.replace(/[<>:"/\\|?*]/g, '_') || 'playlist';
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save playlist',
    defaultPath: path.join(app.getPath('documents'), `${safeName}.m3u`),
    filters: [{ name: 'M3U playlist', extensions: ['m3u'] }],
  });
  if (result.canceled || !result.filePath) return { result: null, state: store.snapshot() };
  await fs.writeFile(result.filePath, store.serializeActivePlaylist(), 'utf8');
  return { result: { path: result.filePath }, state: store.snapshot() };
}

async function toggleShade(type) {
  const window = windows[type];
  if (!window) return;
  const scale = store.state.settings.scale;
  const previousHeight = (intendedSizes.get(type) || { height: window.getContentSize()[1] }).height;
  shades[type] = !shades[type];
  docking.suppressNativeMoves(type, 300);
  if (shades[type]) {
    restoreSizes.set(type, { ...(intendedSizes.get(type) || { width: window.getContentSize()[0], height: window.getContentSize()[1] }) });
    window.setResizable(false);
    intendedSizes.set(type, { width: 275 * scale, height: 14 * scale });
    window.setContentSize(275 * scale, 14 * scale);
  } else {
    const restored = restoreSizes.get(type) || { width: 275 * scale, height: (type === 'playlist' ? 190 : 116) * scale };
    intendedSizes.set(type, { ...restored });
    window.setContentSize(restored.width, restored.height);
    window.setResizable(type === 'playlist');
  }
  docking.handleResize(type, previousHeight, intendedSizes.get(type).height);
  captureWindowShape(type);
  applyWindowShape(type);
  broadcastWindows();
}

async function windowAction(action, type = 'main') {
  if (action === 'tile') {
    const layout = defaultLayout();
    for (const [name, window] of Object.entries(windows)) {
      if (!window) continue;
      if (shades[name]) await toggleShade(name);
      const size = { width: 275 * store.state.settings.scale, height: (name === 'playlist' ? 190 : 116) * store.state.settings.scale };
      intendedSizes.set(name, size);
      docking.suppressNativeMoves(name, 400);
      window.setPosition(layout[name].x, layout[name].y);
      window.setContentSize(size.width, size.height);
      captureWindowShape(name);
      applyWindowShape(name);
      window.show();
    }
    for (const name of Object.keys(windows)) docking.attachExisting(name);
    return;
  }
  if (type === 'milkdrop') {
    const window = windows.milkdrop;
    if (!window) return;
    switch (action) {
      case 'close':
        window.hide();
        break;
      case 'minimize':
        window.minimize();
        break;
      case 'fullscreen': {
        const entering = !milkdropFullscreen;
        milkdropFullscreen = entering;
        milkdropDesktop = false;
        if (entering) {
          const currentBounds = window.getBounds();
          milkdropBoundsBeforeFullscreen = currentBounds;
          docking.suppressNativeMoves('milkdrop', 800);
          // Move the window onto the display it currently occupies before
          // entering native fullscreen so it does not jump to the primary
          // monitor.
          const display = screen.getDisplayMatching(currentBounds);
          window.setBounds(display.bounds);
          window.setFullScreen(true);
        } else {
          const restore = milkdropBoundsBeforeFullscreen;
          milkdropBoundsBeforeFullscreen = null;
          docking.suppressNativeMoves('milkdrop', 800);
          window.setFullScreen(false);
          if (restore) {
            let restored = false;
            const applyRestore = () => {
              if (restored || window.isDestroyed() || window.isFullScreen()) return;
              restored = true;
              docking.suppressNativeMoves('milkdrop', 600);
              intendedSizes.set('milkdrop', { width: restore.width, height: restore.height });
              window.setBounds(restore);
              docking.attachExisting('milkdrop');
              captureWindowShape('milkdrop');
              applyWindowShape('milkdrop');
              broadcastWindows();
            };
            if (window.isFullScreen()) {
              window.once('leave-full-screen', applyRestore);
              setTimeout(applyRestore, 750);
            } else {
              applyRestore();
            }
          }
        }
        broadcastWindows();
        break;
      }
      case 'desktop':
        milkdropDesktop = !milkdropDesktop;
        if (milkdropDesktop) {
          milkdropFullscreen = false;
          window.setFullScreen(false);
          window.setIgnoreMouseEvents(true, { forward: true });
          window.setAlwaysOnTop(true, 'desktop');
          window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        } else {
          window.setIgnoreMouseEvents(false);
          window.setAlwaysOnTop(false);
          window.setVisibleOnAllWorkspaces(false);
        }
        broadcastWindows();
        break;
      case 'show':
        window.show();
        window.focus();
        break;
      case 'toggle':
        if (window.isVisible()) window.hide();
        else { window.show(); window.focus(); }
        break;
      default:
        break;
    }
    broadcastWindows();
    return;
  }
  const window = windows[type];
  if (!window) return;
  switch (action) {
    case 'close':
      if (type === 'main') app.quit();
      else window.hide();
      break;
    case 'minimize':
      if (type === 'main') Object.values(windows).forEach((item) => item?.minimize());
      else window.minimize();
      break;
    case 'shade':
      await toggleShade(type);
      break;
    case 'show':
      window.show();
      window.focus();
      break;
    case 'toggle':
      if (window.isVisible()) window.hide();
      else { window.show(); window.focus(); }
      break;
    default:
      break;
  }
  broadcastWindows();
}

function showAbout() {
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.show();
    aboutWindow.focus();
    return;
  }
  const scale = store.state.settings.scale;
  const parentBounds = mainWindow.getBounds();
  const width = 275 * scale;
  const height = 190 * scale;
  aboutWindow = new BrowserWindow({
    parent: mainWindow,
    modal: true,
    x: Math.round(parentBounds.x + (parentBounds.width - width) / 2),
    y: Math.round(parentBounds.y + Math.max(0, (parentBounds.height - height) / 2)),
    width,
    height,
    useContentSize: true,
    frame: false,
    roundedCorners: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    icon: APP_ICON,
    title: 'About Winamp Classic',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: true,
      spellcheck: false,
    },
  });
  aboutWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { window: 'about' } });
  aboutWindow.once('ready-to-show', () => {
    if (aboutWindow) {
      const [shapeWidth, shapeHeight] = aboutWindow.getContentSize();
      setWindowShape(aboutWindow, { width: shapeWidth + SHAPE_EDGE_PADDING, height: shapeHeight + SHAPE_EDGE_PADDING });
    }
    aboutWindow?.show();
  });
  aboutWindow.on('closed', () => { aboutWindow = null; });
}

function dragRequest(event, type, point) {
  if (!['main', 'equalizer', 'playlist', 'milkdrop'].includes(type)) return null;
  if (!Number.isFinite(point?.screenX) || !Number.isFinite(point?.screenY)) return null;
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window || window.isDestroyed() || windows[type] !== window) return null;
  return { window, point };
}

function registerIpc() {
  ipcMain.handle('state:get', () => ({ ...store.snapshot(), windows: windowState() }));
  ipcMain.on('window:drag-start', (event, type, point) => {
    const request = dragRequest(event, type, point);
    if (!request) return;
    for (const [otherId, drag] of windowDrags) {
      if (otherId === type) continue;
      docking.finishMove(otherId, drag.last);
      windowDrags.delete(otherId);
    }
    const bounds = request.window.getBounds();
    windowDrags.set(type, {
      windowId: request.window.id,
      startX: request.point.screenX,
      startY: request.point.screenY,
      origin: bounds,
      last: { x: bounds.x, y: bounds.y },
    });
    docking.beginExplicitMove(type);
  });
  ipcMain.on('window:drag-move', (event, type, point) => {
    const request = dragRequest(event, type, point);
    const drag = windowDrags.get(type);
    if (!request || !drag || drag.windowId !== request.window.id) return;
    const x = Math.round(drag.origin.x + request.point.screenX - drag.startX);
    const y = Math.round(drag.origin.y + request.point.screenY - drag.startY);
    if (drag.last.x === x && drag.last.y === y) return;
    drag.last = { x, y };
    docking.handleMove(type, drag.last);
    const size = intendedSizes.get(type);
    if (size) {
      // Keep the native size pinned; see WindowDocking#setNativePosition.
      request.window.setBounds({ x, y, width: size.width, height: size.height }, false);
    } else {
      request.window.setPosition(x, y, false);
    }
  });
  ipcMain.on('window:drag-end', (event, type, point) => {
    const request = dragRequest(event, type, point);
    const drag = windowDrags.get(type);
    if (!request || !drag || drag.windowId !== request.window.id) return;
    windowDrags.delete(type);
    docking.finishMove(type, drag.last);
  });
  ipcMain.handle('files:add', () => showOpenDialog('files'));
  ipcMain.handle('folder:add', () => showOpenDialog('folder'));
  ipcMain.handle('paths:add', (_event, paths) => mutate(() => store.addPaths(Array.isArray(paths) ? paths : [])));
  ipcMain.handle('track:read', async (_event, filePath) => {
    if (typeof filePath !== 'string' || path.extname(filePath).toLowerCase() !== '.mp3') throw new Error('Only local MP3 files can be decoded');
    const buffer = await fs.readFile(filePath);
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  });
  ipcMain.handle('track:info', async (_event, id) => {
    const track = store.state.playlists.flatMap((playlist) => playlist.tracks).find((item) => item.id === id);
    if (!track) return;
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Track information',
      message: displayTitle(track),
      detail: [
        track.path,
        '',
        `Album: ${track.album || 'Unknown'}`,
        `Duration: ${formatTime(track.duration)}`,
        `Bitrate: ${track.bitrate || 'Unknown'} kbps`,
        `Sample rate: ${track.sampleRate ? track.sampleRate / 1000 : 'Unknown'} kHz`,
        `Channels: ${track.channels || 'Unknown'}`,
      ].join('\n'),
    });
  });
  ipcMain.handle('playlist:create', (_event, name) => mutate(() => store.createPlaylist(name)));
  ipcMain.handle('playlist:rename', (_event, id, name) => mutate(() => store.renamePlaylist(id, name)));
  ipcMain.handle('playlist:delete', (_event, id) => mutate(() => store.deletePlaylist(id)));
  ipcMain.handle('playlist:switch', (_event, id) => mutate(() => store.switchPlaylist(id)));
  ipcMain.handle('playlist:remove', (_event, ids) => mutate(() => store.removeTracks(Array.isArray(ids) ? ids : [])));
  ipcMain.handle('playlist:clear', (_event, options) => mutate(() => store.clearTracks(options)));
  ipcMain.handle('playlist:reorder', (_event, id, index) => mutate(() => store.reorderTrack(id, index)));
  ipcMain.handle('playlist:sort', (_event, mode) => mutate(() => store.sortTracks(mode)));
  ipcMain.handle('playlist:import', importPlaylist);
  ipcMain.handle('playlist:export', exportPlaylist);
  ipcMain.handle('settings:update', async (_event, patch) => {
    const previousScale = store.state.settings.scale;
    const outcome = await mutate(() => store.updateSettings(patch || {}));
    if (previousScale !== store.state.settings.scale) {
      for (const [type, window] of Object.entries(windows)) {
        if (!window) continue;
        const [width, height] = window.getContentSize();
        const current = intendedSizes.get(type) || { width, height };
        const ratio = store.state.settings.scale / previousScale;
        const size = { width: Math.round(current.width * ratio), height: Math.round(current.height * ratio) };
        docking.suppressNativeMoves(type, 400);
        intendedSizes.set(type, size);
        window.setContentSize(size.width, size.height);
        docking.handleResize(type, current.height, size.height);
        captureWindowShape(type);
        applyWindowShape(type);
      }
      if (aboutWindow && !aboutWindow.isDestroyed()) {
        const width = 275 * store.state.settings.scale;
        const height = 190 * store.state.settings.scale;
        aboutWindow.setContentSize(width, height);
        const [shapeWidth, shapeHeight] = aboutWindow.getContentSize();
        setWindowShape(aboutWindow, { width: shapeWidth + SHAPE_EDGE_PADDING, height: shapeHeight + SHAPE_EDGE_PADDING });
      }
      broadcastWindows();
    }
    return outcome;
  });
  ipcMain.handle('player:control', (_event, command) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('player:control', command);
  });
  ipcMain.on('playback:update', (_event, playback) => broadcast('playback:changed', playback));
  ipcMain.on('milkdrop:audio', (_event, frame) => {
    const window = windows.milkdrop;
    if (window && !window.isDestroyed() && window.isVisible()) {
      window.webContents.send('milkdrop:audio', frame);
    }
  });
  ipcMain.handle('window:action', (_event, action, type) => windowAction(action, type));
  ipcMain.handle('playlist:resize', (_event, width, height) => {
    const window = windows.playlist;
    if (!window || shades.playlist) return;
    const scale = store.state.settings.scale;
    const previousHeight = (intendedSizes.get('playlist') || { height: window.getContentSize()[1] }).height;
    const safeWidth = Math.max(275 * scale, Math.min(2000, Math.round(Number(width) || 0)));
    const safeHeight = Math.max(116 * scale, Math.min(2000, Math.round(Number(height) || 0)));
    const size = { width: safeWidth, height: safeHeight };
    docking.suppressNativeMoves('playlist', 300);
    intendedSizes.set('playlist', size);
    window.setContentSize(safeWidth, safeHeight);
    docking.handleResize('playlist', previousHeight, safeHeight);
    captureWindowShape('playlist');
    applyWindowShape('playlist');
    broadcastWindows();
  });
  ipcMain.handle('milkdrop:resize', (_event, width, height) => {
    const window = windows.milkdrop;
    if (!window) return;
    const scale = store.state.settings.scale;
    const previousHeight = (intendedSizes.get('milkdrop') || { height: window.getContentSize()[1] }).height;
    const safeWidth = Math.max(160 * scale, Math.min(4000, Math.round(Number(width) || 0)));
    const safeHeight = Math.max(82 * scale, Math.min(4000, Math.round(Number(height) || 0)));
    const size = { width: safeWidth, height: safeHeight };
    docking.suppressNativeMoves('milkdrop', 300);
    intendedSizes.set('milkdrop', size);
    window.setContentSize(safeWidth, safeHeight);
    docking.handleResize('milkdrop', previousHeight, safeHeight);
    captureWindowShape('milkdrop');
    applyWindowShape('milkdrop');
    broadcastWindows();
  });
  ipcMain.handle('app:about', () => showAbout());
  ipcMain.handle('about:close', () => {
    if (aboutWindow && !aboutWindow.isDestroyed()) aboutWindow.close();
  });
  ipcMain.handle('milkdrop:get-scripts', async () => {
    try {
      return await loadMilkdropScripts({
        packaged: app.isPackaged,
        appPath: app.getAppPath(),
        resourcesPath: process.resourcesPath,
      });
    } catch (error) {
      console.error('Failed to read Milkdrop scripts:', error);
      return { butterchurn: null, presets: null, converter: null };
    }
  });
}

app.whenReady().then(async () => {
  store = new LibraryStore(path.join(app.getPath('userData'), 'playlists.json'));
  await store.load();
  if (!bundledSkins.some((skin) => skin.id === store.state.settings.skin)) await store.updateSettings({ skin: 'base' });
  try {
    ensureLinuxDesktopShortcut();
  } catch (error) {
    console.error('Failed to create Linux desktop shortcut:', error);
  }
  registerIpc();
  createWindow('main');
  createWindow('equalizer');
  createWindow('playlist');
  createWindow('milkdrop');
  app.on('activate', () => {
    if (!windows.main) createWindow('main');
    else windows.main.show();
  });
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

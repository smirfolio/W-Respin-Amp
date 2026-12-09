'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

function subscribe(channel) {
  return (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld('winamp', Object.freeze({
  getState: () => ipcRenderer.invoke('state:get'),
  addFiles: () => ipcRenderer.invoke('files:add'),
  addFolder: () => ipcRenderer.invoke('folder:add'),
  addPaths: (paths) => ipcRenderer.invoke('paths:add', paths),
  readTrack: (filePath) => ipcRenderer.invoke('track:read', filePath),
  showTrackInfo: (id) => ipcRenderer.invoke('track:info', id),
  createPlaylist: (name) => ipcRenderer.invoke('playlist:create', name),
  renamePlaylist: (id, name) => ipcRenderer.invoke('playlist:rename', id, name),
  deletePlaylist: (id) => ipcRenderer.invoke('playlist:delete', id),
  switchPlaylist: (id) => ipcRenderer.invoke('playlist:switch', id),
  removeTracks: (ids) => ipcRenderer.invoke('playlist:remove', ids),
  clearTracks: (options) => ipcRenderer.invoke('playlist:clear', options),
  reorderTrack: (id, index) => ipcRenderer.invoke('playlist:reorder', id, index),
  sortTracks: (mode) => ipcRenderer.invoke('playlist:sort', mode),
  importPlaylist: () => ipcRenderer.invoke('playlist:import'),
  exportPlaylist: () => ipcRenderer.invoke('playlist:export'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  control: (command) => ipcRenderer.invoke('player:control', command),
  sendPlayback: (playback) => ipcRenderer.send('playback:update', playback),
  sendMilkdropAudio: (frame) => ipcRenderer.send('milkdrop:audio', frame),
  windowAction: (action, type) => ipcRenderer.invoke('window:action', action, type),
  resizePlaylist: (width, height) => ipcRenderer.invoke('playlist:resize', width, height),
  resizeMilkdrop: (width, height) => ipcRenderer.invoke('milkdrop:resize', width, height),
  about: () => ipcRenderer.invoke('app:about'),
  closeAbout: () => ipcRenderer.invoke('about:close'),
  windowDragStart: (type, point) => ipcRenderer.send('window:drag-start', type, point),
  windowDragMove: (type, point) => ipcRenderer.send('window:drag-move', type, point),
  windowDragEnd: (type, point) => ipcRenderer.send('window:drag-end', type, point),
  pathForFile: (file) => webUtils.getPathForFile(file),
  getMilkdropScripts: () => ipcRenderer.invoke('milkdrop:get-scripts'),
  onControl: subscribe('player:control'),
  onState: subscribe('state:changed'),
  onPlayback: subscribe('playback:changed'),
  onMilkdropAudio: subscribe('milkdrop:audio'),
  onWindows: subscribe('windows:changed'),
}));

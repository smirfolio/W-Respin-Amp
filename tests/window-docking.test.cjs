'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { WindowDocking, areDocked, snapBounds } = require('../src/window-docking.cjs');

const mainBounds = { x: 100, y: 100, width: 550, height: 232 };
const equalizerBounds = { x: 100, y: 332, width: 550, height: 232 };
const playlistBounds = { x: 100, y: 564, width: 550, height: 380 };

test('touching window edges are docked, including the classic vertical stack', () => {
  assert.equal(areDocked(mainBounds, equalizerBounds), true);
  assert.equal(areDocked(equalizerBounds, playlistBounds), true);
  assert.equal(areDocked(mainBounds, playlistBounds), false);
  assert.equal(areDocked(mainBounds, { ...equalizerBounds, x: 900 }), false);
});

test('nearby windows snap and align; distant windows remain independent', () => {
  const below = snapBounds({ ...equalizerBounds, x: 105, y: 340 }, [{ id: 'main', bounds: mainBounds }]);
  assert.equal(below.target, 'main');
  assert.deepEqual(below.bounds, equalizerBounds);
  const right = snapBounds({ ...mainBounds, x: 658, y: 337 }, [{ id: 'equalizer', bounds: equalizerBounds }]);
  assert.equal(right.target, 'equalizer');
  assert.equal(right.bounds.x, equalizerBounds.x + equalizerBounds.width);
  assert.equal(right.bounds.y, equalizerBounds.y);
  const overlapped = snapBounds({ ...equalizerBounds, x: 105, y: 338 }, [{ id: 'main', bounds: mainBounds }], 12, 2);
  assert.deepEqual(overlapped.bounds, { ...equalizerBounds, y: 330 });
  assert.equal(snapBounds({ ...mainBounds, x: 900, y: 900 }, [{ id: 'main', bounds: mainBounds }]), null);
});

class FakeWindow {
  constructor(bounds) {
    this.bounds = { ...bounds };
    this.destroyed = false;
    this.setPositionCalls = 0;
  }
  getBounds() { return { ...this.bounds }; }
  setBounds(bounds) {
    this.setPositionCalls += 1;
    this.bounds = { ...this.bounds, ...bounds };
    this.onMove?.();
  }
  setPosition(x, y) {
    this.setPositionCalls += 1;
    this.bounds = { ...this.bounds, x, y };
    this.onMove?.();
  }
  isDestroyed() { return this.destroyed; }
}

test('Main moves the docked stack; auxiliary windows detach individually and can snap back', () => {
  const windows = {
    main: new FakeWindow(mainBounds),
    equalizer: new FakeWindow(equalizerBounds),
    playlist: new FakeWindow(playlistBounds),
  };
  const docking = new WindowDocking(windows);
  for (const id of Object.keys(windows)) {
    windows[id].onMove = () => docking.handleMove(id);
    docking.attachExisting(id);
  }
  assert.deepEqual([...docking.group('main')].sort(), ['equalizer', 'main', 'playlist']);

  windows.main.bounds = { ...mainBounds, x: 130, y: 120 };
  docking.handleMove('main');
  assert.deepEqual(windows.main.getBounds(), { ...mainBounds, x: 130, y: 120 });
  assert.deepEqual(windows.equalizer.getBounds(), { ...equalizerBounds, x: 130, y: 352 });
  assert.deepEqual(windows.playlist.getBounds(), { ...playlistBounds, x: 130, y: 584 });

  const beforeDetach = Object.fromEntries(Object.entries(windows).map(([id, window]) => [id, window.getBounds()]));
  // A second native event may arrive while the auxiliary drag is still marked active.
  docking.activeMoves.set('equalizer', null);
  windows.equalizer.bounds = { ...beforeDetach.equalizer, x: beforeDetach.equalizer.x + 40, y: beforeDetach.equalizer.y + 30 };
  docking.handleMove('equalizer');
  assert.deepEqual(windows.main.getBounds(), beforeDetach.main);
  assert.deepEqual(windows.playlist.getBounds(), beforeDetach.playlist);
  assert.equal(docking.group('main').has('equalizer'), false);
  assert.equal(docking.group('main').has('playlist'), false);

  const detachedEqualizer = windows.equalizer.getBounds();
  const detachedPlaylist = windows.playlist.getBounds();
  const beforeMainOnly = windows.main.getBounds();
  windows.main.bounds = { ...beforeMainOnly, x: beforeMainOnly.x + 15, y: beforeMainOnly.y + 10 };
  docking.handleMove('main');
  assert.deepEqual(windows.equalizer.getBounds(), detachedEqualizer);
  assert.deepEqual(windows.playlist.getBounds(), detachedPlaylist);

  const currentMain = windows.main.getBounds();
  windows.equalizer.bounds = { ...detachedEqualizer, x: currentMain.x + 5, y: currentMain.y + currentMain.height + 8 };
  docking.handleMove('equalizer');
  docking.finishMove('equalizer');
  assert.equal(windows.equalizer.getBounds().x, currentMain.x);
  assert.equal(windows.equalizer.getBounds().y, currentMain.y + currentMain.height);
  assert.equal(docking.group('main').has('equalizer'), true);

  const redockedEqualizer = windows.equalizer.getBounds();
  windows.main.bounds = { ...currentMain, x: currentMain.x + 20, y: currentMain.y + 20 };
  docking.handleMove('main');
  assert.deepEqual(windows.equalizer.getBounds(), { ...redockedEqualizer, x: redockedEqualizer.x + 20, y: redockedEqualizer.y + 20 });
  assert.deepEqual(windows.playlist.getBounds(), detachedPlaylist);
  for (const id of Object.keys(windows)) docking.detach(id);
});

test('auxiliary drags never write position until release; no-op release emits no native move', () => {
  const windows = {
    main: new FakeWindow(mainBounds),
    equalizer: new FakeWindow(equalizerBounds),
  };
  const docking = new WindowDocking(windows);
  for (const id of Object.keys(windows)) {
    windows[id].onMove = () => docking.handleMove(id);
    docking.attachExisting(id);
  }

  for (let step = 1; step <= 20; step += 1) {
    windows.equalizer.bounds = { ...equalizerBounds, x: equalizerBounds.x + step, y: equalizerBounds.y + step };
    docking.handleMove('equalizer');
  }
  assert.equal(windows.equalizer.setPositionCalls, 0, 'native position must not be written during a drag');
  assert.equal(docking.group('main').has('equalizer'), false);
  docking.finishMove('equalizer');
  assert.equal(windows.equalizer.setPositionCalls, 0, 'a distant release must remain detached');

  windows.equalizer.bounds = { ...equalizerBounds, x: equalizerBounds.x + 5, y: equalizerBounds.y + 8 };
  docking.handleMove('equalizer');
  assert.equal(windows.equalizer.setPositionCalls, 0);
  docking.finishMove('equalizer');
  assert.equal(windows.equalizer.setPositionCalls, 1, 'release should snap exactly once');
  assert.deepEqual(windows.equalizer.getBounds(), equalizerBounds);
  assert.equal(docking.group('main').has('equalizer'), true);

  docking.handleMove('equalizer');
  docking.finishMove('equalizer');
  assert.equal(windows.equalizer.setPositionCalls, 1, 'an unchanged snap target must be a no-op');
  assert.deepEqual(windows.equalizer.getBounds(), equalizerBounds);
  assert.equal(windows.main.setPositionCalls, 0);
  for (const id of Object.keys(windows)) docking.detach(id);
});

test('docking uses visible skin bounds when native frameless bounds are inflated', () => {
  const visible = new Map([
    ['main', { width: 550, height: 232 }],
    ['equalizer', { width: 550, height: 232 }],
  ]);
  const windows = {
    main: new FakeWindow({ x: 100, y: 100, width: 561, height: 271 }),
    equalizer: new FakeWindow({ x: 100, y: 332, width: 561, height: 271 }),
  };
  const docking = new WindowDocking(windows, 12, (id, bounds) => ({ ...bounds, ...visible.get(id) }));
  for (const id of Object.keys(windows)) docking.attachExisting(id);
  assert.equal(docking.group('main').has('equalizer'), true, 'visible edges touch despite larger native bounds');

  windows.equalizer.bounds = { x: 170, y: 430, width: 593, height: 279 };
  docking.handleMove('equalizer');
  docking.finishMove('equalizer');
  assert.equal(docking.group('main').has('equalizer'), false);

  windows.equalizer.bounds = { x: 100, y: 332, width: 593, height: 279 };
  docking.handleMove('equalizer');
  docking.finishMove('equalizer');
  assert.equal(docking.group('main').has('equalizer'), true, 'dragging the visible edge back re-pins the window');
  for (const id of Object.keys(windows)) docking.detach(id);
});

test('explicit pointer drag ignores native echoes, pauses without snapping, and snaps once on release', async () => {
  const windows = {
    main: new FakeWindow(mainBounds),
    equalizer: new FakeWindow(equalizerBounds),
  };
  const docking = new WindowDocking(windows);
  for (const id of Object.keys(windows)) {
    windows[id].onMove = () => docking.handleMove(id);
    docking.attachExisting(id);
  }

  docking.beginExplicitMove('equalizer');
  const released = { x: equalizerBounds.x + 5, y: equalizerBounds.y + 8 };
  docking.handleMove('equalizer', released);
  windows.equalizer.setPosition(released.x, released.y);
  assert.equal(windows.equalizer.setPositionCalls, 1, 'one pointer movement should write one position');
  assert.equal(docking.activeMoves.get('equalizer'), 'explicit');
  await new Promise((resolve) => setTimeout(resolve, 220));
  assert.deepEqual(windows.equalizer.getBounds(), { ...equalizerBounds, ...released }, 'a paused drag must not snap');
  assert.equal(windows.equalizer.setPositionCalls, 1, 'a paused explicit drag must not start a snap timer');

  docking.finishMove('equalizer', released);
  assert.equal(windows.equalizer.setPositionCalls, 2, 'pointer release should add exactly one snap write');
  assert.deepEqual(windows.equalizer.getBounds(), equalizerBounds);
  assert.equal(docking.group('main').has('equalizer'), true);
  assert.equal(docking.activeMoves.has('equalizer'), false);
  for (const id of Object.keys(windows)) docking.detach(id);
});

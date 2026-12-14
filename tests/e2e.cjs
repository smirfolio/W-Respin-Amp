'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { _electron: electron, expect } = require('@playwright/test');

const execute = promisify(execFile);
const project = path.resolve(__dirname, '..');

async function makeTrack(filePath, frequency, title, bitrate) {
  await execute('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `sine=frequency=${frequency}:duration=30:sample_rate=44100`,
    '-codec:a', 'libmp3lame', '-b:a', bitrate,
    '-metadata', `title=${title}`, '-metadata', 'artist=Test Artist',
    '-metadata', 'album=Web Audio Verification', '-metadata', 'genre=Electronic',
    filePath,
  ]);
}

async function launch(dataDirectory) {
  const environment = {
    ...process.env,
    WINAMP_DATA_DIR: dataDirectory,
  };
  delete environment.ELECTRON_RUN_AS_NODE;
  const options = { cwd: project, env: environment, timeout: 30000 };
  if (process.env.WINAMP_EXECUTABLE) {
    options.executablePath = process.env.WINAMP_EXECUTABLE;
    options.args = [];
  } else {
    options.args = ['.'];
  }
  return electron.launch(options);
}

async function readDigits(main) {
  return main.locator('#time .digit').evaluateAll((digits) => digits.map((digit) => digit.textContent).join(''));
}

async function nativeBounds(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const names = { 'W-Respin-Amp': 'main', 'W-Respin-Amp Equalizer': 'equalizer', 'W-Respin-Amp Playlist': 'playlist', 'Milkdrop Visualization': 'milkdrop' };
    return Object.fromEntries(BrowserWindow.getAllWindows().flatMap((window) => {
      const name = names[window.getTitle()];
      return name ? [[name, window.getBounds()]] : [];
    }));
  });
}

async function milkdropState(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().includes('window=milkdrop'));
    if (!window) return null;
    return { bounds: window.getBounds(), visible: window.isVisible(), fullscreen: window.isFullScreen() };
  });
}

async function moveNativeWindow(app, id, x, y) {
  return app.evaluate(({ BrowserWindow }, movement) => {
    const titles = {
      main: 'W-Respin-Amp',
      equalizer: 'W-Respin-Amp Equalizer',
      playlist: 'W-Respin-Amp Playlist',
      milkdrop: 'Milkdrop Visualization',
    };
    const window = BrowserWindow.getAllWindows().find((item) => item.getTitle() === titles[movement.id]);
    if (!window) throw new Error(`Missing native window ${movement.id}`);
    window.setPosition(movement.x, movement.y, false);
  }, { id, x: Math.round(x), y: Math.round(y) });
}

async function applicationWindows(app) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const pages = app.windows();
    const main = pages.find((page) => page.url().includes('window=main'));
    const equalizer = pages.find((page) => page.url().includes('window=equalizer'));
    const playlist = pages.find((page) => page.url().includes('window=playlist'));
    const milkdrop = pages.find((page) => page.url().includes('window=milkdrop'));
    if (main && equalizer && playlist && milkdrop) {
      await Promise.all([main, equalizer, playlist, milkdrop].map((page) => expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 15000 })));
      return { main, equalizer, playlist, milkdrop };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Expected four W-Respin-Amp windows; received ${app.windows().map((page) => page.url()).join(', ')}`);
}

(async () => {
  const temporary = await fs.mkdtemp(path.join(process.env.TMPDIR || project, 'winamp-e2e-'));
  const dataDirectory = path.join(temporary, 'data');
  const firstTrack = path.join(temporary, 'Test_Tone_One.mp3');
  const secondTrack = path.join(temporary, 'Test_Tone_Two.mp3');
  const screenshots = path.join(project, 'test-results');
  await fs.mkdir(screenshots, { recursive: true });
  await Promise.all([
    makeTrack(firstTrack, 440, 'Test Tone One', '128k'),
    makeTrack(secondTrack, 660, 'Test Tone Two', '192k'),
  ]);
  let app;
  const errors = [];
  try {
    app = await launch(dataDirectory);
    let { main, equalizer, playlist } = await applicationWindows(app);
    for (const page of app.windows()) {
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') console.error(`[renderer ${page.url()}] ${message.text()}`);
      });
    }

    await main.locator('#option').click();
    await expect(main.locator('#menu-skins')).toBeVisible();
    await expect(main.locator('#menu-import-skin')).toHaveCount(0);
    await main.keyboard.press('Escape');

    const initialBounds = await nativeBounds(app);
    await moveNativeWindow(app, 'main', initialBounds.main.x + 35, initialBounds.main.y + 20);
    let groupedBounds;
    await expect.poll(async () => {
      groupedBounds = await nativeBounds(app);
      return ['main', 'equalizer', 'playlist', 'milkdrop'].every((id) =>
        groupedBounds[id].x === initialBounds[id].x + 35 && groupedBounds[id].y === initialBounds[id].y + 20);
    }).toBe(true);

    await moveNativeWindow(app, 'equalizer', groupedBounds.equalizer.x + 40, groupedBounds.equalizer.y + 35);
    let detachedBounds;
    await expect.poll(async () => {
      detachedBounds = await nativeBounds(app);
      return detachedBounds.equalizer.x === groupedBounds.equalizer.x + 40 &&
        detachedBounds.equalizer.y === groupedBounds.equalizer.y + 35;
    }).toBe(true);
    assert.deepEqual(detachedBounds.main, groupedBounds.main);
    assert.deepEqual(detachedBounds.playlist, groupedBounds.playlist);

    await moveNativeWindow(app, 'main', detachedBounds.main.x + 15, detachedBounds.main.y + 10);
    let mainOnlyBounds;
    await expect.poll(async () => {
      mainOnlyBounds = await nativeBounds(app);
      return mainOnlyBounds.main.x === detachedBounds.main.x + 15 && mainOnlyBounds.main.y === detachedBounds.main.y + 10;
    }).toBe(true);
    assert.deepEqual(mainOnlyBounds.equalizer, detachedBounds.equalizer);
    assert.deepEqual(mainOnlyBounds.playlist, detachedBounds.playlist);

    await moveNativeWindow(app, 'equalizer', mainOnlyBounds.main.x + 5, mainOnlyBounds.main.y + mainOnlyBounds.main.height + 8);
    await expect.poll(async () => {
      const bounds = await nativeBounds(app);
      return bounds.equalizer.x === mainOnlyBounds.main.x && bounds.equalizer.y === mainOnlyBounds.main.y + mainOnlyBounds.main.height - 2;
    }).toBe(true);
    const redockedBounds = await nativeBounds(app);
    await moveNativeWindow(app, 'main', redockedBounds.main.x + 20, redockedBounds.main.y + 15);
    await expect.poll(async () => {
      const bounds = await nativeBounds(app);
      return bounds.main.x === redockedBounds.main.x + 20 && bounds.main.y === redockedBounds.main.y + 15 &&
        bounds.equalizer.x === redockedBounds.equalizer.x + 20 && bounds.equalizer.y === redockedBounds.equalizer.y + 15;
    }).toBe(true);
    const finalDockBounds = await nativeBounds(app);
    assert.deepEqual(finalDockBounds.playlist, redockedBounds.playlist);

    await moveNativeWindow(app, 'milkdrop', finalDockBounds.milkdrop.x + 120, finalDockBounds.milkdrop.y + 60);
    await expect.poll(async () => (await nativeBounds(app)).milkdrop.x).toBe(finalDockBounds.milkdrop.x + 120);
    await moveNativeWindow(app, 'playlist', finalDockBounds.equalizer.x + 6, finalDockBounds.equalizer.y + finalDockBounds.equalizer.height + 8);
    await expect.poll(async () => {
      const bounds = await nativeBounds(app);
      return bounds.playlist.x === finalDockBounds.equalizer.x &&
        bounds.playlist.y === finalDockBounds.equalizer.y + finalDockBounds.equalizer.height - 2;
    }).toBe(true);
    const playlistPinnedBounds = await nativeBounds(app);
    await moveNativeWindow(app, 'milkdrop', playlistPinnedBounds.playlist.x + 6, playlistPinnedBounds.playlist.y + playlistPinnedBounds.playlist.height + 8);
    await expect.poll(async () => {
      const bounds = await nativeBounds(app);
      return bounds.milkdrop.x === playlistPinnedBounds.playlist.x &&
        bounds.milkdrop.y === playlistPinnedBounds.playlist.y + playlistPinnedBounds.playlist.height - 2;
    }).toBe(true);
    const fullStackBounds = await nativeBounds(app);
    await moveNativeWindow(app, 'main', fullStackBounds.main.x - 25, fullStackBounds.main.y - 15);
    await expect.poll(async () => {
      const bounds = await nativeBounds(app);
      return ['main', 'equalizer', 'playlist', 'milkdrop'].every((id) =>
        bounds[id].x === fullStackBounds[id].x - 25 && bounds[id].y === fullStackBounds[id].y - 15);
    }).toBe(true);

    await playlist.evaluate((directory) => window.winamp.addPaths([directory]), temporary);
    await expect(playlist.locator('.track-row')).toHaveCount(2);
    await playlist.evaluate((directory) => window.winamp.addPaths([directory]), temporary);
    await expect(playlist.locator('.track-row')).toHaveCount(2);
    await expect(playlist.locator('.track-title').nth(0)).toHaveText('1. Test Artist - Test Tone One');
    await expect(playlist.locator('.track-title').nth(1)).toHaveText('2. Test Artist - Test Tone Two');
    await expect(main.locator('#kbps')).toHaveAttribute('aria-label', '128');
    await expect(main.locator('#khz')).toHaveAttribute('aria-label', '44');
    await main.evaluate(() => {
      const stats = window.__audioStats = { active: 0, started: 0, ended: 0 };
      const createBufferSource = AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createBufferSource = function (...args) {
        const source = createBufferSource.apply(this, args);
        const start = source.start.bind(source);
        let live = false;
        source.start = (...startArgs) => {
          if (!live) {
            live = true;
            stats.active += 1;
            stats.started += 1;
          }
          return start(...startArgs);
        };
        source.addEventListener('ended', () => {
          if (live) {
            live = false;
            stats.active -= 1;
            stats.ended += 1;
          }
        }, { once: true });
        return source;
      };
    });

    const firstId = await playlist.locator('.track-row').nth(0).getAttribute('data-track-id');
    const secondId = await playlist.locator('.track-row').nth(1).getAttribute('data-track-id');
    await main.locator('#play').evaluate((button) => {
      button.click();
      button.click();
      button.click();
    });
    await expect(main.locator('#webamp')).toHaveAttribute('data-status', 'play', { timeout: 15000 });
    await expect(main.locator('#webamp')).toHaveAttribute('data-track-id', firstId);
    await expect.poll(() => main.evaluate(() => window.__audioStats.active)).toBe(1);
    await expect.poll(() => readDigits(main)).not.toBe('0000');
    assert.ok(Number(await main.locator('#position').inputValue()) > 0, 'Seek position advances during real decoding/playback');

    await playlist.locator('.track-row').nth(1).dblclick();
    await expect(main.locator('#webamp')).toHaveAttribute('data-status', 'play', { timeout: 15000 });
    await expect(main.locator('#webamp')).toHaveAttribute('data-track-id', secondId);
    await expect.poll(() => main.evaluate(() => window.__audioStats.active)).toBe(1);
    assert.equal(await main.evaluate(() => window.__audioStats.started), 2, 'A direct track switch starts exactly one replacement source');
    await expect.poll(() => readDigits(main)).not.toBe('0000');
    await expect(main.locator('#kbps')).toHaveAttribute('aria-label', '192');

    await main.locator('#pause').click();
    await expect(main.locator('#webamp')).toHaveAttribute('data-status', 'pause');
    const pausedAt = await main.locator('#position').inputValue();
    const pausedDigits = await readDigits(main);
    await main.waitForTimeout(350);
    assert.equal(await main.locator('#position').inputValue(), pausedAt, 'Pause keeps the position fixed');
    assert.equal(await readDigits(main), pausedDigits, 'Pause freezes the visible timestamp');
    await main.locator('#play').click();
    await expect(main.locator('#webamp')).toHaveAttribute('data-status', 'play');
    await expect.poll(() => main.locator('#position').inputValue().then(Number)).toBeGreaterThan(Number(pausedAt));

    const seek = main.locator('#position');
    const seekBounds = await seek.boundingBox();
    await seek.click({ position: { x: seekBounds.width * 0.6, y: seekBounds.height / 2 } });
    await expect.poll(() => seek.inputValue().then(Number)).toBeGreaterThan(500);
    await expect.poll(() => seek.getAttribute('aria-valuetext')).toContain('0:18');
    await expect.poll(() => main.evaluate(() => window.__audioStats.active)).toBe(1);
    await main.locator('#stop').click();
    await expect(main.locator('#webamp')).toHaveAttribute('data-status', 'stop');
    await expect(main.locator('#position')).toHaveValue('0');
    await expect.poll(() => readDigits(main)).toBe('0000');
    await expect.poll(() => main.evaluate(() => window.__audioStats.active)).toBe(0);

    await main.locator('#previous').click();
    await expect(main.locator('#webamp')).toHaveAttribute('data-track-id', firstId);
    await main.locator('#next').click();
    await expect(main.locator('#webamp')).toHaveAttribute('data-status', 'play', { timeout: 15000 });
    await expect(main.locator('#webamp')).toHaveAttribute('data-track-id', secondId);
    await expect(main.locator('#kbps')).toHaveAttribute('aria-label', '192');

    const milkdrop = app.windows().find((page) => page.url().includes('window=milkdrop'));
    assert.ok(milkdrop, 'Milkdrop window is created at startup');
    await expect(milkdrop.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 15000 });
    await main.locator('#option').click();
    await main.locator('#menu-milkdrop').click();
    await main.locator('#option').click();
    await main.locator('#menu-milkdrop').click();
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().includes('window=milkdrop'))?.isVisible())).toBe(true);
    await expect(milkdrop.locator('#webamp')).toHaveAttribute('data-visualizer', 'ready', { timeout: 30000 });
    await expect(milkdrop.locator('#webamp')).not.toHaveAttribute('data-error', /.*/);
    const preset = await milkdrop.locator('#webamp').getAttribute('data-preset');
    assert.ok(preset, 'Bundled Milkdrop presets loaded');
    assert.ok(Number(await milkdrop.locator('#webamp').getAttribute('data-preset-count')) > 50);
    await expect.poll(() => milkdrop.locator('#webamp').getAttribute('data-audio-frames').then(Number), { timeout: 15000 }).toBeGreaterThan(0);
    await expect.poll(() => milkdrop.locator('#webamp').getAttribute('data-render-frames').then(Number), { timeout: 15000 }).toBeGreaterThan(0);

    await expect(milkdrop.locator('#milkdrop-window')).toHaveClass(/gen-window/);
    await expect(milkdrop.locator('#milkdrop-window .gen-top')).toBeVisible();
    await expect(milkdrop.locator('#milkdrop-window .gen-top-title .gen-text-letter')).toHaveCount(8);
    await expect(milkdrop.locator('#milkdrop-window #milkdrop-close')).toBeVisible();
    await expect(milkdrop.locator('#milkdrop-window .gen-bottom #gen-resize-target')).toBeVisible();
    const canvasSize = await milkdrop.locator('#milkdrop-canvas').evaluate((canvas) => ({
      width: canvas.width,
      height: canvas.height,
      clientWidth: canvas.clientWidth,
      clientHeight: canvas.clientHeight,
    }));
    assert.deepEqual(canvasSize, { width: 256, height: 82, clientWidth: 256, clientHeight: 82 });
    await milkdrop.screenshot({ path: path.join(screenshots, 'milkdrop.png') });

    const beforeResize = (await milkdropState(app)).bounds;
    const resizeBox = await milkdrop.locator('#gen-resize-target').boundingBox();
    await milkdrop.mouse.move(resizeBox.x + resizeBox.width / 2, resizeBox.y + resizeBox.height / 2);
    await milkdrop.mouse.down();
    await milkdrop.mouse.move(resizeBox.x + resizeBox.width / 2 + 40, resizeBox.y + resizeBox.height / 2 + 20, { steps: 6 });
    await milkdrop.mouse.up();
    await expect.poll(async () => (await milkdropState(app)).bounds.width, { timeout: 5000 }).toBe(beforeResize.width + 40);
    await expect.poll(async () => (await milkdropState(app)).bounds.height, { timeout: 5000 }).toBe(beforeResize.height + 20);

    const display = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds);
    await milkdrop.locator('#milkdrop-canvas-container').dblclick();
    await expect.poll(async () => (await milkdropState(app)).fullscreen, { timeout: 5000 }).toBe(true);
    await expect(milkdrop.locator('#milkdrop-window')).toHaveClass(/fullscreen/);
    const fullscreenBounds = (await milkdropState(app)).bounds;
    assert.ok(
      fullscreenBounds.width >= display.width - 2 && fullscreenBounds.height >= display.height - 2,
      'Fullscreen covers the current monitor',
    );
    const fullscreenCanvas = await milkdrop.locator('#milkdrop-canvas').evaluate((canvas) => ({
      width: canvas.width,
      height: canvas.height,
    }));
    assert.ok(fullscreenCanvas.width > 256, 'Fullscreen canvas grows to the display');
    await expect.poll(() => milkdrop.locator('#milkdrop-canvas').evaluate((canvas) => canvas.width), { timeout: 5000 }).toBeGreaterThan(256);
    await milkdrop.screenshot({ path: path.join(screenshots, 'milkdrop-fullscreen.png') });

    await milkdrop.locator('#milkdrop-canvas-container').dblclick();
    await expect.poll(async () => (await milkdropState(app)).fullscreen, { timeout: 5000 }).toBe(false);
    await expect(milkdrop.locator('#milkdrop-window')).not.toHaveClass(/fullscreen/);
    await expect.poll(async () => (await milkdropState(app)).bounds.width, { timeout: 5000 }).toBe(beforeResize.width + 40);

    await milkdrop.locator('#milkdrop-close').click();
    await expect.poll(async () => (await milkdropState(app)).visible, { timeout: 5000 }).toBe(false);

    await equalizer.locator('#presets').click();
    await equalizer.locator('#preset-menu button', { hasText: 'ROCK' }).click();
    await expect(equalizer.locator('#band-60')).toHaveAttribute('aria-valuenow', '4.8');
    await equalizer.locator('#on').click();
    await expect(equalizer.locator('#on')).toHaveAttribute('aria-pressed', 'false');
    await equalizer.locator('#on').click();
    await expect(equalizer.locator('#on')).toHaveAttribute('aria-pressed', 'true');

    await equalizer.locator('#equalizer-close').click();
    await expect(main.locator('#equalizer-button')).not.toHaveClass(/selected/);
    await main.locator('#equalizer-button').click();
    await expect(main.locator('#equalizer-button')).toHaveClass(/selected/);

    await playlist.locator('#playlist-list-menu').click({ position: { x: 10, y: 10 } });
    await playlist.locator('[data-action="new-list"]').click();
    await playlist.locator('#dialog-input').fill('Night Drive');
    await playlist.locator('#dialog-ok').click();
    await expect(playlist.locator('.track-row')).toHaveCount(0);
    await playlist.locator('#playlist-list-menu').click({ position: { x: 10, y: 10 } });
    await playlist.locator('[data-action="manage-lists"]').click();
    await expect(playlist.locator('#playlist-manager')).toContainText('Night Drive (0)');
    await expect(playlist.locator('#playlist-manager')).toContainText('Default playlist (2)');
    await playlist.locator('#playlist-manager button[title="Switch to Default playlist"]').click();
    await expect(playlist.locator('.track-row')).toHaveCount(2);

    await main.locator('#stop').click();

    const bundledSkins = JSON.parse(await fs.readFile(path.join(project, 'assets', 'skins', 'manifest.json'), 'utf8'));
    assert.ok(bundledSkins.length >= 5);
    const skinSignatures = new Set();
    for (const skin of bundledSkins) {
      await main.locator('#option').click();
      await expect(main.locator('#winamp-menu')).toBeVisible();
      await main.locator('#menu-skins').click();
      await expect(main.locator('#skin-submenu')).toBeVisible();
      await expect(main.locator('#skin-submenu [data-skin-id]')).toHaveCount(bundledSkins.length);
      if (skin.id === 'nucleo') await main.screenshot({ path: path.join(screenshots, 'winamp-menu.png') });
      await main.locator(`#skin-submenu [data-skin-id="${skin.id}"]`).click();
      for (const page of [main, equalizer, playlist]) {
        await expect(page.locator('#webamp')).toHaveAttribute('data-skin-loaded', skin.id, { timeout: 15000 });
      }
      await expect(main.locator('#winamp-menu')).toBeHidden();
      const signature = await main.locator('#main-window').evaluate((element) => getComputedStyle(element).backgroundImage);
      assert.ok(signature.includes('data:image/png;base64,'), `${skin.name} main background is a compiled local sprite`);
      skinSignatures.add(signature);
      await expect.poll(() => equalizer.locator('#equalizer-window').evaluate((element) => getComputedStyle(element).backgroundImage.includes('data:image/png;base64,'))).toBe(true);
      await expect.poll(() => playlist.locator('.playlist-top-title').evaluate((element) => getComputedStyle(element).backgroundImage.includes('data:image/png;base64,'))).toBe(true);
      await main.screenshot({ path: path.join(screenshots, `main-skin-${skin.id}.png`) });
      await equalizer.screenshot({ path: path.join(screenshots, `equalizer-skin-${skin.id}.png`) });
      await playlist.screenshot({ path: path.join(screenshots, `playlist-skin-${skin.id}.png`) });
    }
    assert.equal(skinSignatures.size, bundledSkins.length, 'Every menu selection installs distinct artwork');

    await main.locator('#option').click();
    await main.locator('#menu-about').click();
    await expect.poll(() => app.windows().some((page) => page.url().includes('window=about'))).toBe(true);
    const about = app.windows().find((page) => page.url().includes('window=about'));
    about.on('pageerror', (error) => errors.push(error.message));
    await expect(about.locator('html')).toHaveAttribute('data-ready', 'true');
    await expect(about.getByRole('dialog')).toBeVisible();
    await expect(about.locator('#about-skin-name')).toHaveText(bundledSkins.at(-1).name);
    await expect(about.locator('#about-library')).toContainText('2 playlists');
    const modal = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().includes('window=about'))?.isModal());
    assert.equal(modal, true, 'About is a native modal child window');
    await about.screenshot({ path: path.join(screenshots, 'about.png') });
    await about.locator('#about-ok').click();
    await expect.poll(() => app.windows().some((page) => page.url().includes('window=about'))).toBe(false);

    await main.screenshot({ path: path.join(screenshots, 'main.png') });
    await equalizer.screenshot({ path: path.join(screenshots, 'equalizer.png') });
    await playlist.screenshot({ path: path.join(screenshots, 'playlist.png') });

    const saved = JSON.parse(await fs.readFile(path.join(dataDirectory, 'playlists.json'), 'utf8'));
    assert.equal(saved.playlists.length, 2);
    assert.equal(saved.playlists.flatMap((item) => item.tracks).length, 2);
    assert.equal(saved.playlists.find((item) => item.name === 'Default playlist').tracks[0].title, 'Test Tone One');
    assert.equal(saved.settings.skin, bundledSkins.at(-1).id);
    await app.close();
    app = null;

    app = await launch(dataDirectory);
    ({ main, equalizer, playlist } = await applicationWindows(app));
    await expect(playlist.locator('.track-row')).toHaveCount(2);
    await expect(playlist.locator('.track-title').nth(0)).toHaveText('1. Test Artist - Test Tone One');
    for (const page of [main, equalizer, playlist]) {
      await expect(page.locator('#webamp')).toHaveAttribute('data-skin-loaded', bundledSkins.at(-1).id);
    }

    await app.close();
    app = null;
    const staleState = JSON.parse(await fs.readFile(path.join(dataDirectory, 'playlists.json'), 'utf8'));
    staleState.settings.skin = 'imported-deleted-skin';
    await fs.writeFile(path.join(dataDirectory, 'playlists.json'), JSON.stringify(staleState));
    app = await launch(dataDirectory);
    ({ main, equalizer, playlist } = await applicationWindows(app));
    for (const page of [main, equalizer, playlist]) {
      await expect(page.locator('#webamp')).toHaveAttribute('data-skin-loaded', 'base');
    }
    const fallbackState = JSON.parse(await fs.readFile(path.join(dataDirectory, 'playlists.json'), 'utf8'));
    assert.equal(fallbackState.settings.skin, 'base');

    assert.deepEqual(errors, [], `Renderer errors: ${errors.join('; ')}`);
    console.log('PASS: Electron launched Main, Equalizer, and Playlist windows');
    console.log('PASS: Main moved the docked stack, Equalizer detached independently, and snap-back restored group movement');
    console.log('PASS: Recursive IPC import read two real MP3 files and their ID3 metadata');
    console.log('PASS: Web Audio decoded and played MP3; position advanced, pause/resume/stop worked');
    console.log('PASS: Next-track, EQ presets/toggles, window visibility, and playlist management worked');
    console.log('PASS: Milkdrop loaded bundled presets and rendered frames from the live audio feed');
    console.log('PASS: Milkdrop uses the skinned GenWindow, resizes, closes, and double-clicks to fullscreen on its display');
    console.log(`PASS: ${bundledSkins.length} distinct offline skins applied to every window and the native About modal opened/closed`);
    console.log('PASS: Two playlists, both tracks, and the selected skin survived an application restart');
    console.log('PASS: Import Skin is absent and a deleted imported-skin preference falls back to Base');
    console.log(`Screenshots: ${screenshots}`);
  } finally {
    if (app) await app.close();
    await fs.rm(temporary, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

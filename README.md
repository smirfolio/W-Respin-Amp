<p align="center">
  <img src="assets/RespW.png" alt="W-Respin-Amp logo" width="200">
</p>

# W-Respin-Amp

## Why This Project Exists

This project was built with passion (and with the help of AI) out of pure nostalgia—a tribute to my teenage years and childhood spent customizing skins, building playlists, and watching visualizations while listening to MP3s.

On Linux, there aren't many modern desktop players that capture that classic Winamp feel out of the box, so I wanted to bring that experience back to my desktop.

### Credits & Inspiration

This project is based on **[Webamp](https://github.com/captbaritone/webamp/)** by **captbaritone** (Jordan Eldredge). Huge thanks to him for his incredible work recreating Winamp in the browser and keeping this piece of computing history alive:

- **Webamp:** https://webamp.org/
- **GitHub Repository:** https://github.com/captbaritone/webamp/
- **Winamp Skin Museum:** https://skins.webamp.org/ — an amazing effort to preserve, import, and archive thousands of historical Winamp skins for everyone to enjoy.

### Classic Winamp-Style Alternatives on Linux

If you're looking for native Linux media players inspired by Winamp, check out these projects:

- **Qmmp (Qt-based Multimedia Player)** — A native Qt player with a classic Winamp-inspired interface and support for Winamp skins (search for *Qmmp media player* / `qmmp.ylsoftware.com` to grab the latest official link for your distro).
- **Audacious** — A lightweight native Linux audio player (GTK/Qt) that includes a Winamp Classic interface mode and `.wsz` skin support (`audacious-media-player.org`).
- **DeaDBeeF** — A lightweight, customizable native Linux audio player with a classic desktop feel (`deadbeef.sourceforge.io`).


A local-first, multiplatform Electron MP3 player with the original Winamp 2.91 Classic interface. It uses JavaScript and Chromium's Web Audio `decodeAudioData()` for MP3 decoding; playback, equalization, seeking, and visualisation all use real Web Audio nodes.

## Run

Requirements: Node.js 22 or newer and npm.

```sh
npm install
npm start
```

The app opens three independent native windows in the reference arrangement: Main, Equalizer, and Playlist. They can be dragged by their title bars. Windows within 12 screen pixels snap together and align. Dragging Main moves every window in its docked group; dragging Equalizer or Playlist detaches and moves only that window. Drag an auxiliary window near another window to dock it again. The default 2x scale preserves the original 275 x 116 pixel sprites without blurring.

## W-Respin-Amp menu and skins

Click the W-Respin-Amp icon at the upper-left of the Main title bar:

- **Skins** opens the bundled choices: Winamp Base 2.91, Winamp 5 Classified, Mac OS X Aqua, TopazAmp, Nucleo NLog v2G, and the locally added Pip Boy 2000.
- Selecting a skin immediately updates Main, Equalizer, Playlist, bitmap typography, colors, analyser palette, and available cursors. The selection is saved and restored on restart.
- **About W-Respin-Amp...** opens a real modal Electron child window with version, active-skin, and local-library details. OK or Escape closes it.

Bundled skins work offline. Their original `.wsz` archives are vendored under `skins/source/`; `npm run build:skins` compiles them into `assets/skins/` at build time. Every packaging command runs this compiler automatically, and the generated sprites are bundled inside `resources/app.asar`. The player has no runtime skin downloader, URL importer, or runtime skin compiler.

## Local files and playlists

- Eject or ADD opens MP3 files; ADD also imports a folder recursively.
- Drop MP3 files or folders onto the playlist.
- Double-click a track to play it. Select with Ctrl/Cmd and Shift; drag rows to reorder.
- REM removes selected tracks, crops to the selection, or clears the playlist. These operations never delete audio files from disk.
- SEL provides select all, select none, and invert selection.
- MISC shows track information and sorting by title, artist, path, duration, or reverse order.
- LIST OPTS creates, loads, and saves M3U/M3U8 playlists. MANAGE LISTS switches, renames, and deletes saved playlists.
- Playlists and settings are stored atomically in Electron's per-user application data directory as `playlists.json`. Set `WINAMP_DATA_DIR` to use a different data directory.

ID3 titles, artists, albums, genres, durations, bitrates, sample rates, and channel counts are read locally with `music-metadata`. No files, metadata, or playlists are uploaded.

## Controls

- Space: play/pause
- Left/Right: seek five seconds (main window)
- Up/Down: volume (main window)
- Enter: play the selected playlist track
- Delete: remove selected tracks from the playlist
- Ctrl/Cmd+A: select all playlist tracks
- Ctrl/Cmd+O: add files
- Ctrl/Cmd+E: toggle Equalizer
- Ctrl/Cmd+P: toggle Playlist
- Ctrl/Cmd+D: switch 1x/2x size
- Double-click a title bar: window shade mode

The Equalizer provides a preamp and ten filters at 60, 170, 310, 600, 1k, 3k, 6k, 12k, 14k, and 16k Hz. It includes classic presets and optional genre-based automatic presets. Sliders also support arrow, Home, and End keys.

## Verify

```sh
npm test
xvfb-run -a npm run test:e2e
```

The end-to-end test launches the real Electron application, verifies native Main-group movement, auxiliary detachment, snapping and re-docking, generates temporary tagged MP3 fixtures with FFmpeg, imports them, decodes and plays audio, checks transport and EQ controls, exercises playlist management, selects and visually captures every bundled skin, opens the native About modal, verifies built-in skin and playlist restart persistence, confirms deleted imported-skin settings fall back to Base, and writes screenshots to `test-results/`.

On a desktop with a display, `npm run test:e2e` works without `xvfb-run`. To verify a packaged executable instead of the development runtime:

```sh
WINAMP_EXECUTABLE="$PWD/dist/linux-unpacked/W-Respin-Amp" xvfb-run -a npm run test:e2e
```

## Packages

```sh
npm run build:skins  # Recompile the vendored .wsz files
npm run pack         # Unpacked application for this platform
npm run build:linux  # Linux AppImage
npm run build:win    # Windows NSIS installer
npm run build:mac    # macOS DMG and ZIP
```

Cross-platform packaging follows Electron Builder's host requirements. Windows installers are normally built on Windows, and macOS DMGs on macOS.

## Skin attribution

The authentic Base 2.91 artwork and original layout coordinates come from the Webamp project. The bundled skin sources and Webamp's MIT license are preserved in:

- `assets/skins/ATTRIBUTION.md`
- `assets/skins/LICENSE.webamp.txt`
- `skins/README.md`

Upstream project: https://github.com/captbaritone/webamp

Winamp and the bundled skin artwork belong to their respective owners. This independent project is not affiliated with or endorsed by Winamp.

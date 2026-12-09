export function mainTemplate() {
  return `
    <section id="main-window" class="window selected" aria-label="W-Respin-Amp main player">
      <div id="title-bar" class="title-bar">
        <div id="option-context"><button id="option" aria-label="W-Respin-Amp menu" title="W-Respin-Amp menu"></button></div>
        <button id="minimize" aria-label="Minimize" title="Minimize"></button>
        <button id="shade" aria-label="Window shade" title="Window shade"></button>
        <button id="close" aria-label="Close W-Respin-Amp" title="Close"></button>
      </div>
      <div id="clutter-bar">
        <div id="button-o"></div><div id="button-a"></div><div id="button-i"></div><div id="button-d"></div><div id="button-v" role="button" tabindex="0" title="Milkdrop visualization" aria-label="Milkdrop visualization"></div>
      </div>
      <div class="webamp-status">
        <div id="work-indicator"></div>
        <div id="play-pause" aria-hidden="true"></div>
        <div id="time" title="Click to toggle elapsed / remaining time" role="button" tabindex="0" aria-label="Toggle elapsed or remaining time">
          <div id="minus-sign"></div>
          <div id="minute-first-digit" class="digit digit-0">0</div>
          <div id="minute-second-digit" class="digit digit-0">0</div>
          <div id="second-first-digit" class="digit digit-0">0</div>
          <div id="second-second-digit" class="digit digit-0">0</div>
        </div>
      </div>
      <canvas id="visualizer" width="76" height="16" aria-label="Spectrum analyser"></canvas>
      <div id="marquee" title="Current track"><div id="track-title" class="bitmap-text">W-Respin-Amp</div></div>
      <div class="media-info">
        <div id="kbps" class="bitmap-text" aria-label="Bitrate"></div>
        <div id="khz" class="bitmap-text" aria-label="Sample rate"></div>
        <div class="mono-stereo" aria-hidden="true"><div id="mono"></div><div id="stereo"></div></div>
      </div>
      <div id="volume" title="Volume"><input id="volume-slider" type="range" min="0" max="100" value="80" aria-label="Volume"></div>
      <input id="balance" type="range" min="-100" max="100" value="0" aria-label="Stereo balance" title="Balance">
      <div class="windows">
        <button id="equalizer-button" class="selected" aria-label="Toggle equalizer" title="Equalizer"></button>
        <button id="playlist-button" class="selected" aria-label="Toggle playlist" title="Playlist"></button>
      </div>
      <input id="position" type="range" min="0" max="1000" value="0" aria-label="Seek" title="Position">
      <div class="actions">
        <button id="previous" aria-label="Previous track" title="Previous"></button>
        <button id="play" aria-label="Play" title="Play"></button>
        <button id="pause" aria-label="Pause" title="Pause"></button>
        <button id="stop" aria-label="Stop" title="Stop"></button>
        <button id="next" aria-label="Next track" title="Next"></button>
      </div>
      <button id="eject" aria-label="Add MP3 files" title="Open files"></button>
      <div class="shuffle-repeat">
        <button id="shuffle" aria-label="Shuffle" aria-pressed="false" title="Shuffle"></button>
        <button id="repeat" aria-label="Repeat playlist" aria-pressed="false" title="Repeat"></button>
      </div>
      <button id="about" aria-label="About W-Respin-Amp" title="About"></button>
      <nav id="winamp-menu" class="pixel-menu" aria-label="W-Respin-Amp menu" hidden>
        <button id="menu-skins" aria-haspopup="menu" aria-expanded="false">SKINS <span aria-hidden="true">▶</span></button>
        <button id="menu-milkdrop">MILKDROP VISUALIZER</button>
        <button id="menu-about">ABOUT W-Respin-Amp...</button>
      </nav>
      <div id="skin-submenu" class="pixel-menu" role="menu" aria-label="Available skins" hidden></div>
    </section>`;
}

export function aboutTemplate() {
  return `
    <section id="about-window" class="window selected" aria-label="About W-Respin-Amp" role="dialog" aria-modal="true" aria-labelledby="about-heading">
      <div id="title-bar" class="title-bar"><button id="close" aria-label="Close About" title="Close"></button></div>
      <div class="about-content">
        <div id="about-heading" class="about-heading">W-Respin-Amp <span>CLASSIC</span></div>
        <div class="about-version">VERSION 1.0 · ELECTRON + WEB AUDIO</div>
        <div class="about-rule"></div>
        <p>A local-first MP3 player with JavaScript decoding, a ten-band equalizer, persistent playlists, and bundled classic Winamp skins.</p>
        <div id="about-skin-name" class="about-skin"></div>
        <div id="about-library" class="about-detail"></div>
        <div id="about-playlist" class="about-detail"></div>
        <p class="about-credits">Original skin artwork belongs to its respective authors. Webamp sprite coordinates and compiler mappings are used under the MIT license.</p>
        <button id="about-ok">OK</button>
      </div>
    </section>`;
}

export function equalizerTemplate() {
  const frequencies = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];
  const bands = frequencies.map((frequency, index) => `
    <div id="band-${frequency}" class="band" role="slider" tabindex="0" aria-label="${frequency} hertz" aria-valuemin="-12" aria-valuemax="12" aria-valuenow="0" data-band="${index}">
      <div class="slider-handle"></div>
    </div>`).join('');
  return `
    <section id="equalizer-window" class="window selected" aria-label="W-Respin-Amp equalizer">
      <div class="equalizer-top title-bar">
        <button id="equalizer-shade" aria-label="Window shade" title="Window shade"></button>
        <button id="equalizer-close" aria-label="Close equalizer" title="Close equalizer"></button>
      </div>
      <button id="on" class="selected" aria-label="Equalizer enabled" aria-pressed="true" title="Equalizer on"></button>
      <button id="auto" aria-label="Automatic presets" aria-pressed="false" title="Automatic presets"></button>
      <canvas id="eqGraph" width="113" height="19" aria-label="Equalizer response graph"></canvas>
      <div id="presets-context"><button id="presets" aria-label="Equalizer presets" title="Presets"></button></div>
      <div id="preamp" class="band" role="slider" tabindex="0" aria-label="Preamplifier" aria-valuemin="-12" aria-valuemax="12" aria-valuenow="0" data-band="preamp"><div class="slider-handle"></div></div>
      <button id="plus12db" aria-label="Set all bands to plus 12 decibels"></button>
      <button id="zerodb" aria-label="Reset all bands to zero decibels"></button>
      <button id="minus12db" aria-label="Set all bands to minus 12 decibels"></button>
      ${bands}
      <div id="preset-menu" class="pixel-menu" hidden></div>
    </section>`;
}

function spriteItem(className, action, label) {
  return `<li><button class="${className}" data-action="${action}" aria-label="${label}" title="${label}"></button></li>`;
}

export function playlistTemplate() {
  return `
    <section id="playlist-window" class="window selected" aria-label="W-Respin-Amp playlist">
      <div class="playlist-top title-bar">
        <div class="playlist-top-left"></div><div class="playlist-top-left-spacer"></div><div class="playlist-top-left-fill"></div>
        <div class="playlist-top-title"></div>
        <div class="playlist-top-right-spacer"></div><div class="playlist-top-right-fill"></div><div class="playlist-top-right"></div>
        <button id="playlist-shade-button" aria-label="Window shade" title="Window shade"></button>
        <button id="playlist-close-button" aria-label="Close playlist" title="Close playlist"></button>
      </div>
      <div class="playlist-middle">
        <div class="playlist-middle-left"></div>
        <div class="playlist-middle-center">
          <div id="playlist-viewport" tabindex="0" aria-label="Tracks. Double-click to play" aria-multiselectable="true"></div>
        </div>
        <div class="playlist-middle-right" id="playlist-scrollbar">
          <button id="playlist-scroll-up-button" aria-label="Scroll up"></button>
          <div id="playlist-scrollbar-handle" class="playlist-scrollbar-handle" role="scrollbar" tabindex="0" aria-label="Playlist scrollbar"></div>
          <button id="playlist-scroll-down-button" aria-label="Scroll down"></button>
        </div>
      </div>
      <div class="playlist-bottom">
        <div class="playlist-bottom-left"></div>
        <div class="playlist-visualizer"><canvas id="playlist-analyser" width="72" height="31" aria-hidden="true"></canvas></div>
        <div class="playlist-bottom-right">
          <div id="playlist-running-time" class="playlist-running-time-display"></div>
          <div id="playlist-mini-time" class="mini-time"></div>
        </div>
        <div id="playlist-add-menu" class="playlist-menu" aria-label="Add menu">
          <span class="bar"></span><ul>
            ${spriteItem('add-file', 'add-files', 'Add files')}
            ${spriteItem('add-dir', 'add-folder', 'Add folder')}
          </ul>
        </div>
        <div id="playlist-remove-menu" class="playlist-menu" aria-label="Remove menu">
          <span class="bar"></span><ul>
            ${spriteItem('remove-selected', 'remove-selected', 'Remove selected')}
            ${spriteItem('crop', 'crop', 'Crop to selected')}
            ${spriteItem('remove-all', 'remove-all', 'Remove all')}
          </ul>
        </div>
        <div id="playlist-selection-menu" class="playlist-menu" aria-label="Selection menu">
          <span class="bar"></span><ul>
            ${spriteItem('select-all', 'select-all', 'Select all')}
            ${spriteItem('select-zero', 'select-none', 'Select none')}
            ${spriteItem('invert-selection', 'invert-selection', 'Invert selection')}
          </ul>
        </div>
        <div id="playlist-misc-menu" class="playlist-menu" aria-label="Miscellaneous menu">
          <span class="bar"></span><ul>
            ${spriteItem('file-info', 'file-info', 'Track information')}
            ${spriteItem('sort-list', 'sort-title', 'Sort by title')}
            ${spriteItem('misc-options', 'sort-menu', 'More sorting options')}
          </ul>
        </div>
        <div id="playlist-list-menu" class="playlist-menu" aria-label="Playlist management menu">
          <span class="bar"></span><ul>
            ${spriteItem('new-list', 'new-list', 'New playlist')}
            ${spriteItem('load-list', 'load-list', 'Load M3U playlist')}
            ${spriteItem('save-list', 'save-list', 'Save M3U playlist')}
            <li class="extra-item"><button class="text-menu-item" data-action="manage-lists">MANAGE LISTS</button></li>
          </ul>
        </div>
        <div id="playlist-resize-target" title="Resize playlist"></div>
      </div>
      <div id="sort-menu" class="pixel-menu" hidden>
        <button data-sort="title">SORT BY TITLE</button><button data-sort="artist">SORT BY ARTIST</button>
        <button data-sort="path">SORT BY PATH</button><button data-sort="duration">SORT BY LENGTH</button><button data-sort="reverse">REVERSE LIST</button>
      </div>
      <div id="playlist-manager" class="pixel-menu" hidden></div>
      <div id="classic-dialog" class="classic-dialog" hidden>
        <div class="dialog-title" id="dialog-title">NEW PLAYLIST</div>
        <input id="dialog-input" maxlength="120" autocomplete="off" spellcheck="false" aria-label="Playlist name">
        <div class="dialog-actions"><button id="dialog-ok">OK</button><button id="dialog-cancel">CANCEL</button></div>
      </div>
      <div id="playlist-drop-message" hidden>DROP MP3 FILES TO ADD</div>
    </section>`;
}

function genTitleLetters(title) {
  return title.split('').map((letter) => {
    const glyph = letter === ' ' ? 'space' : letter.toLowerCase();
    return `<div class="draggable gen-text-letter gen-text-${glyph}"></div>`;
  }).join('');
}

export function milkdropTemplate() {
  return `
    <section id="milkdrop-window" class="gen-window window selected" aria-label="Milkdrop visualization">
      <div class="gen-top title-bar draggable">
        <div class="gen-top-left draggable"></div>
        <div class="gen-top-left-fill draggable"></div>
        <div class="gen-top-left-end draggable"></div>
        <div class="gen-top-title draggable">${genTitleLetters('Milkdrop')}</div>
        <div class="gen-top-right-end draggable"></div>
        <div class="gen-top-right-fill draggable"></div>
        <div class="gen-top-right draggable">
          <button id="milkdrop-close" class="gen-close" aria-label="Close Milkdrop" title="Close"></button>
        </div>
      </div>
      <div class="gen-middle">
        <div class="gen-middle-left draggable"><div class="gen-middle-left-bottom draggable"></div></div>
        <div id="milkdrop-canvas-container" class="gen-middle-center">
          <canvas id="milkdrop-canvas" aria-hidden="true"></canvas>
          <div id="milkdrop-preset-overlay" class="milkdrop-overlay" hidden></div>
          <div id="milkdrop-status" class="milkdrop-status" hidden></div>
        </div>
        <div class="gen-middle-right draggable"><div class="gen-middle-right-bottom draggable"></div></div>
      </div>
      <div class="gen-bottom draggable">
        <div class="gen-bottom-left draggable"></div>
        <div class="gen-bottom-right draggable">
          <div id="gen-resize-target" class="gen-resize-target" title="Resize Milkdrop window"></div>
        </div>
      </div>
      <div id="milkdrop-context-menu" class="pixel-menu" hidden>
        <button id="milkdrop-fullscreen" aria-pressed="false">FULLSCREEN</button>
        <button id="milkdrop-desktop" aria-pressed="false">DESKTOP MODE</button>
        <button id="milkdrop-quit">QUIT</button>
      </div>
    </section>`;
}

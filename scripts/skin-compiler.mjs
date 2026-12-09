import { unzipSync } from 'fflate';
import { decode as decodeBmp } from '@nktkas/bmp';
import { PNG } from 'pngjs';

function findFile(archive, baseName, extensions = ['bmp', 'png']) {
  const matches = Object.keys(archive).filter((name) => {
    const base = name.split(/[\\/]/).pop().toLowerCase();
    return extensions.some((extension) => base === `${baseName.toLowerCase()}.${extension}`);
  });
  return matches.length ? archive[matches.at(-1)] : null;
}

function decodeImage(bytes) {
  if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
    const png = PNG.sync.read(Buffer.from(bytes));
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
  }
  const decoded = decodeBmp(bytes);
  const rgba = new Uint8Array(decoded.width * decoded.height * 4);
  for (let pixel = 0; pixel < decoded.width * decoded.height; pixel += 1) {
    const source = pixel * decoded.channels;
    const target = pixel * 4;
    if (decoded.channels === 1) {
      rgba[target] = decoded.data[source];
      rgba[target + 1] = decoded.data[source];
      rgba[target + 2] = decoded.data[source];
    } else {
      rgba[target] = decoded.data[source];
      rgba[target + 1] = decoded.data[source + 1];
      rgba[target + 2] = decoded.data[source + 2];
    }
    rgba[target + 3] = decoded.channels === 4 ? decoded.data[source + 3] : 255;
  }
  return { width: decoded.width, height: decoded.height, data: rgba };
}

function crop(image, sprite) {
  const png = new PNG({ width: sprite.width, height: sprite.height });
  for (let y = 0; y < sprite.height; y += 1) {
    for (let x = 0; x < sprite.width; x += 1) {
      const sourceX = sprite.x + x;
      const sourceY = sprite.y + y;
      if (sourceX < 0 || sourceY < 0 || sourceX >= image.width || sourceY >= image.height) continue;
      const source = (sourceY * image.width + sourceX) * 4;
      const target = (y * sprite.width + x) * 4;
      png.data[target] = image.data[source];
      png.data[target + 1] = image.data[source + 1];
      png.data[target + 2] = image.data[source + 2];
      png.data[target + 3] = image.data[source + 3];
    }
  }
  return PNG.sync.write(png).toString('base64');
}

function parseIni(bytes) {
  const output = {};
  if (!bytes) return output;
  for (const line of new TextDecoder().decode(bytes).split(/\r?\n/)) {
    const match = line.match(/^\s*([^=;]+?)\s*=\s*(.*?)\s*$/);
    if (match) output[match[1].toLowerCase()] = match[2];
  }
  return output;
}

function normalizeColor(value, fallback) {
  if (!value) return fallback;
  const color = value.startsWith('#') ? value : `#${value}`;
  return /^#[\da-f]{6}/i.test(color) ? color.slice(0, 7).toUpperCase() : fallback;
}

function playlistStyle(archive) {
  const ini = parseIni(findFile(archive, 'pledit', ['txt']));
  return {
    normal: normalizeColor(ini.normal, '#00FF00'),
    current: normalizeColor(ini.current, '#FFFFFF'),
    background: normalizeColor(ini.normalbg, '#000000'),
    selected: normalizeColor(ini.selectedbg, '#0000C6'),
    font: ini.font || 'Arial',
  };
}

function visualizerColors(archive) {
  const defaults = [
    '0,0,0', '24,33,41', '239,49,16', '206,41,16', '214,90,0', '214,102,0',
    '214,115,0', '198,123,8', '222,165,24', '214,181,33', '189,222,41', '148,222,33',
    '41,206,16', '50,190,16', '57,181,16', '49,156,8', '41,148,0', '24,132,8',
    '255,255,255', '214,214,222', '181,189,189', '160,170,175', '148,156,165', '150,150,150',
  ];
  const bytes = findFile(archive, 'viscolor', ['txt']);
  if (!bytes) return defaults.map((color) => `rgb(${color})`);
  const lines = new TextDecoder().decode(bytes).split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('//'));
  return defaults.map((fallback, index) => {
    const values = lines[index]?.split('//')[0].split(',').slice(0, 3).map((value) => Number(value.trim()));
    return values?.length === 3 && values.every((value) => Number.isFinite(value) && value >= 0 && value <= 255)
      ? `rgb(${values.join(',')})`
      : `rgb(${fallback})`;
  });
}

export async function compileSkinArchive(bytes, { id, name, source, maps, imported = false } = {}) {
  if (!maps) throw new Error('Build-time sprite maps are required');
  const { spriteMap, imageSelectors } = maps;
  const archive = unzipSync(bytes);
  const entries = Object.keys(archive);
  const expandedSize = entries.reduce((sum, key) => sum + archive[key].byteLength, 0);
  if (entries.length > 500 || expandedSize > 100 * 1024 * 1024) throw new Error('The skin archive expands beyond the safe size limit');
  const images = {};
  for (const [sheetName, sprites] of Object.entries(spriteMap)) {
    const sheet = findFile(archive, sheetName);
    if (!sheet) continue;
    let decoded;
    try {
      decoded = decodeImage(sheet);
    } catch (error) {
      throw new Error(`Failed to decode ${name || 'skin'}/${sheetName}: ${error.message}`);
    }
    for (const sprite of sprites) images[sprite.name] = crop(decoded, sprite);
  }
  if (!images.MAIN_WINDOW_BACKGROUND) throw new Error('The archive is not a compatible classic skin: MAIN.BMP is missing');

  const rules = ['/* Generated from a local Winamp .wsz archive. */'];
  for (const [spriteName, selectors] of Object.entries(imageSelectors)) {
    if (!images[spriteName]) continue;
    const prefixed = selectors.map((selector) => `#webamp ${selector}`).join(',\n');
    rules.push(`${prefixed} { background-image: url(data:image/png;base64,${images[spriteName]}); }`);
  }
  const cursors = {};
  const cursorFiles = [];
  for (const cursorName of ['VOLBAL', 'POSBAR', 'EQSLID', 'PVSCROLL', 'PSIZE', 'MAINMENU', 'NORMAL', 'TITLEBAR']) {
    const cursor = findFile(archive, cursorName, ['cur']);
    if (!cursor) continue;
    const fileName = `${cursorName}.CUR`;
    cursors[cursorName] = fileName;
    cursorFiles.push({ fileName, data: cursor });
  }
  return {
    css: `${rules.join('\n')}\n`,
    cursorFiles,
    metadata: {
      id,
      name,
      source,
      imported: Boolean(imported),
      playlist: playlistStyle(archive),
      visualizer: visualizerColors(archive),
      cursors,
      sprites: Object.keys(images).length,
    },
  };
}

'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const SCRIPT_FILES = Object.freeze({
  butterchurn: ['butterchurn', 'dist', 'butterchurn.min.js'],
  presets: ['butterchurn-presets', 'dist', 'base.min.js'],
  converter: ['milkdrop-preset-converter', 'dist', 'milkdrop-preset-converter.min.js'],
});

// Development runs from the project root, while packaged builds keep the
// dependencies inside resources/app.asar.unpacked because Butterchurn loads
// WebAssembly that cannot be read from inside an asar archive.
function moduleDirectories({ packaged, appPath, resourcesPath }) {
  if (!packaged) return [path.join(appPath, 'node_modules')];
  return [
    path.join(resourcesPath, 'app.asar.unpacked', 'node_modules'),
    path.join(resourcesPath, 'app', 'node_modules'),
    path.join(appPath, 'node_modules'),
  ];
}

async function readScript(directories, segments) {
  for (const directory of directories) {
    const filePath = path.join(directory, ...segments);
    try {
      return await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return null;
}

async function loadMilkdropScripts(context, read = readScript) {
  const directories = moduleDirectories(context);
  const entries = await Promise.all(
    Object.entries(SCRIPT_FILES).map(async ([key, segments]) => [key, await read(directories, segments)]),
  );
  return Object.fromEntries(entries);
}

module.exports = {
  SCRIPT_FILES,
  loadMilkdropScripts,
  moduleDirectories,
};

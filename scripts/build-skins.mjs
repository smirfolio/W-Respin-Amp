import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSkinArchive } from './skin-compiler.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skinsDirectory = path.join(root, 'skins');
const outputDirectory = path.join(root, 'assets', 'skins');
const manifest = JSON.parse(await fs.readFile(path.join(skinsDirectory, 'skins.json'), 'utf8'));

function extractObject(source, declaration, terminator) {
  const normalized = source.replace(/\r\n/g, '\n');
  const start = normalized.indexOf(declaration);
  if (start < 0) throw new Error(`Cannot locate ${declaration}`);
  const end = normalized.indexOf(terminator, start + declaration.length);
  if (end < 0) throw new Error(`Cannot locate terminator for ${declaration}`);
  return normalized.slice(start + declaration.length, end);
}

// These two vendored Webamp files contain data literals, not executable skin code.
const spriteSource = await fs.readFile(path.join(skinsDirectory, 'compiler', 'skinSprites.ts'), 'utf8');
const selectorSource = await fs.readFile(path.join(skinsDirectory, 'compiler', 'skinSelectors.ts'), 'utf8');
const fontLiteral = extractObject(
  spriteSource,
  'export const FONT_LOOKUP: { [letter: string]: [number, number] } = {',
  '\n};\n\nexport const imageConstFromChar',
);
const fontLookup = Function('UTF8_ELLIPSIS', `return ({${fontLiteral}});`)('…');
const characterSprites = Object.entries(fontLookup).map(([character, [row, column]]) => ({
  name: `CHARACTER_${character.charCodeAt(0)}`,
  x: column * 5,
  y: row * 6,
  width: 5,
  height: 6,
}));
const spriteLiteral = extractObject(spriteSource, 'const sprites: SpriteMap = {', '\n};\n\nexport default sprites;');
const spriteMap = Function('characterSprites', `return ({${spriteLiteral}});`)(characterSprites);
const selectorLiteral = extractObject(selectorSource, 'export const imageSelectors: Selectors = {', '\n};\n\nObject.keys(FONT_LOOKUP)');
const imageSelectors = Function(`return ({${selectorLiteral}});`)();
for (const character of Object.keys(fontLookup)) {
  imageSelectors[`CHARACTER_${character.charCodeAt(0)}`] = [`.character-${character.charCodeAt(0)}`];
}
const maps = { spriteMap, imageSelectors };

await fs.mkdir(outputDirectory, { recursive: true });
const compiled = [];
for (const skin of manifest) {
  const bytes = await fs.readFile(path.join(skinsDirectory, 'source', skin.file));
  const result = await compileSkinArchive(bytes, { ...skin, maps });
  const skinOutput = path.join(outputDirectory, skin.id);
  await fs.mkdir(skinOutput, { recursive: true });
  await fs.writeFile(path.join(skinOutput, 'skin.css'), result.css);
  for (const cursor of result.cursorFiles) {
    await fs.writeFile(path.join(skinOutput, cursor.fileName), cursor.data);
  }
  compiled.push(result.metadata);
  console.log(`${result.metadata.name}: ${result.metadata.sprites} sprites, ${result.cursorFiles.length} cursors`);
}
await fs.writeFile(path.join(outputDirectory, 'manifest.json'), `${JSON.stringify(compiled, null, 2)}\n`);
await fs.writeFile(
  path.join(outputDirectory, 'manifest.js'),
  `/* Generated at build time. */\nexport const SKINS = ${JSON.stringify(compiled, null, 2)};\n`,
);
console.log(`Built ${compiled.length} offline skins in ${outputDirectory}`);

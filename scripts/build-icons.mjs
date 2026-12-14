import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'assets', 'RespW.png');
const outputDir = path.join(root, 'build', 'icons');
const SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];

// Area-average resample with fractional coverage, done in premultiplied alpha
// so transparent edges do not darken the icon.
function resample(source, targetWidth, targetHeight) {
  const { width: sourceWidth, height: sourceHeight, data } = source;
  const horizontal = new Float64Array(sourceHeight * targetWidth * 4);

  for (let y = 0; y < sourceHeight; y += 1) {
    for (let x = 0; x < targetWidth; x += 1) {
      const start = x * sourceWidth / targetWidth;
      const end = (x + 1) * sourceWidth / targetWidth;
      let r = 0; let g = 0; let b = 0; let a = 0; let total = 0;
      for (let sx = Math.floor(start); sx < Math.ceil(end); sx += 1) {
        const weight = Math.min(end, sx + 1) - Math.max(start, sx);
        if (weight <= 0) continue;
        const index = (y * sourceWidth + sx) * 4;
        const alpha = data[index + 3] / 255;
        r += data[index] * alpha * weight;
        g += data[index + 1] * alpha * weight;
        b += data[index + 2] * alpha * weight;
        a += data[index + 3] * weight;
        total += weight;
      }
      const out = (y * targetWidth + x) * 4;
      horizontal[out] = r / total;
      horizontal[out + 1] = g / total;
      horizontal[out + 2] = b / total;
      horizontal[out + 3] = a / total;
    }
  }

  const output = new PNG({ width: targetWidth, height: targetHeight });
  for (let y = 0; y < targetHeight; y += 1) {
    const start = y * sourceHeight / targetHeight;
    const end = (y + 1) * sourceHeight / targetHeight;
    for (let x = 0; x < targetWidth; x += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0; let total = 0;
      for (let sy = Math.floor(start); sy < Math.ceil(end); sy += 1) {
        const weight = Math.min(end, sy + 1) - Math.max(start, sy);
        if (weight <= 0) continue;
        const index = (sy * targetWidth + x) * 4;
        r += horizontal[index] * weight;
        g += horizontal[index + 1] * weight;
        b += horizontal[index + 2] * weight;
        a += horizontal[index + 3] * weight;
        total += weight;
      }
      const out = (y * targetWidth + x) * 4;
      const alpha = a / total;
      if (alpha <= 0) {
        output.data[out] = 0;
        output.data[out + 1] = 0;
        output.data[out + 2] = 0;
        output.data[out + 3] = 0;
        continue;
      }
      output.data[out] = Math.min(255, Math.round(r / total / (alpha / 255)));
      output.data[out + 1] = Math.min(255, Math.round(g / total / (alpha / 255)));
      output.data[out + 2] = Math.min(255, Math.round(b / total / (alpha / 255)));
      output.data[out + 3] = Math.min(255, Math.round(alpha));
    }
  }
  return output;
}

const source = PNG.sync.read(fs.readFileSync(sourcePath));
if (source.width !== source.height) throw new Error(`${sourcePath} must be square`);
if (source.width < 512) throw new Error(`${sourcePath} must be at least 512x512 for the macOS icon`);
fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });
for (const size of SIZES) {
  if (size > source.width) continue;
  const icon = resample(source, size, size);
  // electron-builder's Linux icon directory convention is <width>x<height>.png.
  fs.writeFileSync(path.join(outputDir, `${size}x${size}.png`), PNG.sync.write(icon));
}
console.log(`Built ${SIZES.filter((size) => size <= source.width).length} Linux icons in ${path.relative(root, outputDir)} from ${path.relative(root, sourcePath)}`);

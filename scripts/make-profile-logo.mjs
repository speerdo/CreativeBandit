/*
 * Rasterises scripts/profile-logo.svg into public/creative-bandit-logo-300.png,
 * the 300x300 square logo for the LinkedIn company page and other avatars.
 * Re-run after any change to the SVG:  node scripts/make-profile-logo.mjs
 */
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const svg = await readFile('scripts/profile-logo.svg');
const png = await sharp(svg, { density: 72 * 4 })
  .resize(300, 300)
  .png({ compressionLevel: 9 })
  .toBuffer();
await writeFile('public/creative-bandit-logo-300.png', png);
console.log('Wrote public/creative-bandit-logo-300.png');

// Crops the landing-page background art out of the design reference images and fills the baked-in text areas
// with a row-wise gradient between the pixels on either side, so the copy can be real HTML over the art.
const sharp = require('sharp');
const path = require('path');
const SRC = process.argv[2];
const OUT = process.argv[3];

async function load(name) {
  const {data, info} = await sharp(path.join(SRC, name)).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  return {data: Buffer.from(data), w: info.width, h: info.height, c: 4};
}
function fill(img, x0, y0, x1, y1) {
  const {data, w, c} = img;
  const avg = (xa, xb, y) => {
    const s = [0, 0, 0, 0];
    let n = 0;
    for (let yy = Math.max(0, y - 2); yy <= y + 2; yy++) for (let x = xa; x <= xb; x++) { const i = (yy * w + x) * c; for (let k = 0; k < c; k++) s[k] += data[i + k]; n++; }
    return s.map(v => v / n);
  };
  for (let y = y0; y <= y1; y++) {
    const L = avg(x0 - 8, x0 - 2, y), R = avg(x1 + 2, x1 + 8, y);
    for (let x = x0; x <= x1; x++) {
      const t = (x - x0) / Math.max(1, x1 - x0), i = (y * w + x) * c;
      for (let k = 0; k < c; k++) data[i + k] = L[k] * (1 - t) + R[k] * t;
    }
  }
}
async function save(img, left, top, width, height, name) {
  await sharp(img.data, {raw: {width: img.w, height: img.h, channels: img.c}}).extract({left, top, width, height}).png({compressionLevel: 9}).toFile(path.join(OUT, name));
}
(async () => {
  const hero = await load('4.png');
  fill(hero, 1212, 74, 1486, 272);           // checklist card
  fill(hero, 735, 418, 762, 440);            // tail of the 'Electronic Receipts' caption
  await save(hero, 735, 62, hero.w - 735, hero.h - 62, 'landing-hero-art.png');
  const feat = await load('5.png');
  fill(feat, 930, 340, 1225, 552);           // hub title + checklist
  await save(feat, 893, 329, 1535 - 893, 558 - 329, 'landing-hub-card.png');
  const pr = await load('6.png');
  fill(pr, 540, 538, 1062, 676);             // CTA title, copy and buttons
  await save(pr, 0, 528, pr.w, pr.h - 528 - 4, 'landing-cta-bg.png');
  // Features overview illustrations and the menu's folder-cloud art, cropped from the features design (9.png).
  const feat9 = await load('9.png');
  const crops = {
    'feature-cloud-storage.png': [66, 584, 164, 138],
    'feature-device-protection.png': [590, 590, 164, 134],
    'feature-electronic-receipts.png': [1106, 584, 164, 142],
    'feature-recovery.png': [66, 766, 164, 142],
    'feature-identity-vault.png': [594, 766, 164, 142],
    'feature-security.png': [1106, 764, 164, 142],
    'feature-menu-art.png': [462, 226, 190, 160],
  };
  for (const [name, [l, t, w, h]] of Object.entries(crops)) await save(feat9, l, t, w, h, name);
})();

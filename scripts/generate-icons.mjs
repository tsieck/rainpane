import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILD_DIR = join(ROOT, 'build');
const ICONSET_DIR = join(BUILD_DIR, 'icon.iconset');

const rgba = (r, g, b, a = 255) => ({ r, g, b, a });

// Palette drawn from the app UI (src/styles/globals.css).
const COLORS = {
  fogTop: rgba(196, 214, 203),
  fogBottom: rgba(104, 132, 124),
  fogLight: rgba(238, 244, 236),
  paneTop: rgba(12, 24, 27),
  paneBottom: rgba(28, 46, 46),
  warmLight: rgba(232, 196, 138),
  coolLight: rgba(159, 198, 193),
  seeThrough: rgba(16, 30, 32),
  dropLight: rgba(206, 228, 216),
  highlight: rgba(252, 253, 248),
};

// The mark: misted glass with one clear focus pane wiped into it. Beads of
// condensation are clear little windows into the dark, and a single runner has
// cut a clear channel down through the mist.
const FOCUS_PANE = { x: 236, y: 268, width: 552, height: 392, radius: 92 };
const DROPS = [
  { x: 196, y: 206, r: 34 },
  { x: 268, y: 172, r: 15 },
  { x: 404, y: 196, r: 11 },
  { x: 560, y: 176, r: 22 },
  { x: 812, y: 214, r: 27 },
  { x: 846, y: 300, r: 12 },
  { x: 168, y: 470, r: 19 },
  { x: 862, y: 520, r: 23 },
  { x: 186, y: 752, r: 28 },
  { x: 300, y: 846, r: 14 },
  { x: 650, y: 790, r: 17 },
  { x: 818, y: 818, r: 38 },
];
const RUNNER = { x: 452, bottom: 846, r: 30 };
const BOKEH = [
  { x: 640, y: 420, r: 92, color: 'warmLight', alpha: 0.34 },
  { x: 380, y: 520, r: 70, color: 'coolLight', alpha: 0.22 },
  { x: 700, y: 560, r: 44, color: 'warmLight', alpha: 0.2 },
];

function mix(a, b, t) {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
    a: a.a + (b.a - a.a) * t,
  };
}

function hashNoise(x, y) {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

function valueNoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hashNoise(xi, yi);
  const b = hashNoise(xi + 1, yi);
  const c = hashNoise(xi, yi + 1);
  const d = hashNoise(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function drawDrop(buffer, index, px, py, drop, feather) {
  const d = distCircle(px, py, drop.x, drop.y, drop.r);
  if (d > feather * 2) {
    return;
  }

  // A bead clears the mist, so it reads as a small lens onto the darker scene
  // behind: darkest just under its top edge, with light pooling at the bottom.
  const inside = shapeAlpha(d, feather);
  const vertical = clamp((py - (drop.y - drop.r)) / (drop.r * 2), 0, 1);
  overPixel(buffer, index, COLORS.seeThrough, inside * (0.62 - vertical * 0.3));
  const crescent = distCircle(px, py, drop.x, drop.y - drop.r * 0.22, drop.r * 0.96);
  const lowerRing = inside * (1 - shapeAlpha(crescent, feather + drop.r * 0.16));
  overPixel(buffer, index, COLORS.highlight, lowerRing * smoothstep(0.5, 1, vertical) * 0.7);
  const glint = distEllipse(px, py, drop.x - drop.r * 0.32, drop.y - drop.r * 0.4, drop.r * 0.24, drop.r * 0.16);
  overPixel(buffer, index, COLORS.highlight, shapeAlpha(glint, feather) * 0.92);
}

function distTaper(px, py, x1, y1, r1, x2, y2, r2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const c = clamp(((px - x1) * vx + (py - y1) * vy) / (vx * vx + vy * vy), 0, 1);
  return Math.hypot(px - (x1 + vx * c), py - (y1 + vy * c)) - (r1 + (r2 - r1) * c);
}

// Fine condensation: many tiny beads, placed by a fixed hash so builds are stable.
const MICRO_DROPS = [];
for (let i = 0; MICRO_DROPS.length < 90 && i < 2000; i += 1) {
  const x = 130 + hashNoise(i, 1.7) * 764;
  const y = 130 + hashNoise(i, 9.1) * 764;
  const r = 3.5 + hashNoise(i, 4.3) ** 2 * 7;
  const nearPane = distRoundedRect(x, y, FOCUS_PANE.x, FOCUS_PANE.y, FOCUS_PANE.width, FOCUS_PANE.height, FOCUS_PANE.radius);
  const nearDrop = DROPS.some((drop) => Math.hypot(x - drop.x, y - drop.y) < drop.r + r + 10);
  if (nearPane > 14 && !nearDrop) {
    MICRO_DROPS.push({ x, y, r });
  }
}

function drawIcon(size) {
  const buffer = new Uint8Array(size * size * 4);
  const scale = 1024 / size;
  const feather = Math.max(1.6, scale * 0.9);
  const plate = { x: 100, y: 100, width: 824, height: 824, radius: 186 };
  const pane = FOCUS_PANE;
  const small = size < 48;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = (x + 0.5) * scale;
      const py = (y + 0.5) * scale;
      const index = (y * size + x) * 4;

      const plateDistance = distRoundedRect(px, py, plate.x, plate.y, plate.width, plate.height, plate.radius);
      const plateAlpha = shapeAlpha(plateDistance, feather);
      if (plateAlpha <= 0) {
        continue;
      }

      // Misted glass, brighter toward the top, with fine mottling.
      const t = clamp((py - plate.y) / plate.height, 0, 1);
      let color = mix(COLORS.fogTop, COLORS.fogBottom, smoothstep(0, 1, t));
      const glow = Math.exp(-(((px - 330) / 380) ** 2 + ((py - 220) / 300) ** 2));
      color = mix(color, COLORS.fogLight, glow * 0.45);
      const mottling = valueNoise(px / 22, py / 22) * 0.6 + valueNoise(px / 8, py / 8) * 0.4;
      color = mix(color, COLORS.fogBottom, (mottling - 0.5) * 0.18);
      overPixel(buffer, index, color, plateAlpha);

      // The runner's clear channel through the mist.
      const trail = distTaper(px, py, RUNNER.x - 8, pane.y + pane.height - 24, 9, RUNNER.x, RUNNER.bottom - RUNNER.r, RUNNER.r * 0.82);
      overPixel(buffer, index, COLORS.seeThrough, shapeAlpha(trail, feather + 3) * 0.42 * plateAlpha);

      // The clear focus pane, with a soft wiped edge and out-of-focus room light.
      const paneDistance = distRoundedRect(px, py, pane.x, pane.y, pane.width, pane.height, pane.radius);
      const paneAlpha = shapeAlpha(paneDistance, feather + (small ? 0 : 7));
      if (paneAlpha > 0) {
        const pt = clamp((py - pane.y) / pane.height, 0, 1);
        let paneColor = mix(COLORS.paneTop, COLORS.paneBottom, pt);
        for (const light of BOKEH) {
          const falloff = Math.exp(-((Math.hypot(px - light.x, py - light.y) / light.r) ** 2));
          paneColor = mix(paneColor, COLORS[light.color], falloff * light.alpha);
        }
        const sheen = Math.exp(-((((px - pane.x) * 0.6 - (py - pane.y) * 0.8 + 40) / 34) ** 2));
        paneColor = mix(paneColor, COLORS.highlight, sheen * 0.09);
        overPixel(buffer, index, paneColor, paneAlpha * plateAlpha);
      }

      if (!small) {
        for (const drop of MICRO_DROPS) {
          drawDrop(buffer, index, px, py, drop, feather);
        }
        for (const drop of DROPS) {
          drawDrop(buffer, index, px, py, drop, feather);
        }
      }
      drawDrop(buffer, index, px, py, { x: RUNNER.x, y: RUNNER.bottom - RUNNER.r, r: RUNNER.r }, feather);

      // Glass rim highlight along the top edge.
      const rim = Math.abs(plateDistance + 3) - 2.4;
      const rimLight = 1 - smoothstep(plate.y, plate.y + plate.height * 0.7, py);
      overPixel(buffer, index, COLORS.highlight, shapeAlpha(rim, feather) * 0.35 * rimLight);
    }
  }

  return buffer;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function distRoundedRect(px, py, x, y, width, height, radius) {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const qx = Math.abs(px - cx) - width / 2 + radius;
  const qy = Math.abs(py - cy) - height / 2 + radius;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - radius;
}

function distCircle(px, py, cx, cy, radius) {
  return Math.hypot(px - cx, py - cy) - radius;
}

function distEllipse(px, py, cx, cy, rx, ry) {
  const dx = (px - cx) / rx;
  const dy = (py - cy) / ry;
  return (Math.hypot(dx, dy) - 1) * Math.min(rx, ry);
}

function distCapsule(px, py, x1, y1, x2, y2, radius) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const wx = px - x1;
  const wy = py - y1;
  const c = clamp((wx * vx + wy * vy) / (vx * vx + vy * vy), 0, 1);
  return Math.hypot(px - (x1 + vx * c), py - (y1 + vy * c)) - radius;
}

function shapeAlpha(distance, feather = 2.2) {
  return 1 - smoothstep(-feather, feather, distance);
}

function overPixel(buffer, index, color, alpha) {
  const sourceAlpha = clamp((color.a / 255) * alpha, 0, 1);
  const destAlpha = buffer[index + 3] / 255;
  const outAlpha = sourceAlpha + destAlpha * (1 - sourceAlpha);

  if (outAlpha <= 0) {
    return;
  }

  buffer[index] = Math.round((color.r * sourceAlpha + buffer[index] * destAlpha * (1 - sourceAlpha)) / outAlpha);
  buffer[index + 1] = Math.round((color.g * sourceAlpha + buffer[index + 1] * destAlpha * (1 - sourceAlpha)) / outAlpha);
  buffer[index + 2] = Math.round((color.b * sourceAlpha + buffer[index + 2] * destAlpha * (1 - sourceAlpha)) / outAlpha);
  buffer[index + 3] = Math.round(outAlpha * 255);
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);

  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function pngFromRgba(width, height, rgbaBuffer) {
  const stride = width * 4;
  const scanlines = Buffer.alloc((stride + 1) * height);

  for (let y = 0; y < height; y += 1) {
    const sourceStart = y * stride;
    const targetStart = y * (stride + 1);
    scanlines[targetStart] = 0;
    Buffer.from(rgbaBuffer.subarray(sourceStart, sourceStart + stride)).copy(scanlines, targetStart + 1);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function writePng(file, size) {
  const png = pngFromRgba(size, size, drawIcon(size));
  writeFileSync(file, png);
  return png;
}

function writeIco(file, entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  const directory = Buffer.alloc(entries.length * 16);
  let offset = 6 + directory.length;

  for (let index = 0; index < entries.length; index += 1) {
    const { size, png } = entries[index];
    const cursor = index * 16;
    directory[cursor] = size >= 256 ? 0 : size;
    directory[cursor + 1] = size >= 256 ? 0 : size;
    directory[cursor + 2] = 0;
    directory[cursor + 3] = 0;
    directory.writeUInt16LE(1, cursor + 4);
    directory.writeUInt16LE(32, cursor + 6);
    directory.writeUInt32LE(png.length, cursor + 8);
    directory.writeUInt32LE(offset, cursor + 12);
    offset += png.length;
  }

  writeFileSync(file, Buffer.concat([header, directory, ...entries.map((entry) => entry.png)]));
}

function writeIcns(file, entries) {
  const chunks = entries.map(({ type, png }) => {
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([header, png]);
  });
  const length = 8 + chunks.reduce((total, chunk) => total + chunk.length, 0);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(length, 4);
  writeFileSync(file, Buffer.concat([header, ...chunks]));
}

const svgDrops = DROPS.map(({ x, y, r }) => (
  `  <circle cx="${x}" cy="${y}" r="${r}" fill="#101e20" fill-opacity=".5"/>\n` +
  `  <ellipse cx="${(x - r * 0.32).toFixed(1)}" cy="${(y - r * 0.4).toFixed(1)}" rx="${(r * 0.24).toFixed(1)}" ry="${(r * 0.16).toFixed(1)}" fill="#fcfdf8" fill-opacity=".9"/>`
)).join('\n');

// Vector version of the mark, for docs and the web. The app UI uses the same
// composition in src/components/BrandMark.tsx.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="fog" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#c4d6cb"/>
      <stop offset="1" stop-color="#68847c"/>
    </linearGradient>
    <linearGradient id="pane" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0c181b"/>
      <stop offset="1" stop-color="#1c2e2e"/>
    </linearGradient>
    <radialGradient id="lamp" cx="640" cy="420" r="150" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#e8c48a" stop-opacity=".42"/>
      <stop offset="1" stop-color="#e8c48a" stop-opacity="0"/>
    </radialGradient>
    <filter id="soft"><feGaussianBlur stdDeviation="5"/></filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#fog)"/>
  <path d="M${RUNNER.x - 17} ${FOCUS_PANE.y + FOCUS_PANE.height - 24}h18l${8 + RUNNER.r * 0.82} ${RUNNER.bottom - RUNNER.r - FOCUS_PANE.y - FOCUS_PANE.height + 24}h-${RUNNER.r * 1.64}z" fill="#101e20" fill-opacity=".42"/>
  <g filter="url(#soft)">
    <rect x="${FOCUS_PANE.x}" y="${FOCUS_PANE.y}" width="${FOCUS_PANE.width}" height="${FOCUS_PANE.height}" rx="${FOCUS_PANE.radius}" fill="url(#pane)"/>
    <rect x="${FOCUS_PANE.x}" y="${FOCUS_PANE.y}" width="${FOCUS_PANE.width}" height="${FOCUS_PANE.height}" rx="${FOCUS_PANE.radius}" fill="url(#lamp)"/>
  </g>
${svgDrops}
  <circle cx="${RUNNER.x}" cy="${RUNNER.bottom - RUNNER.r}" r="${RUNNER.r}" fill="#101e20" fill-opacity=".55"/>
  <ellipse cx="${RUNNER.x - RUNNER.r * 0.32}" cy="${RUNNER.bottom - RUNNER.r * 1.4}" rx="${RUNNER.r * 0.24}" ry="${RUNNER.r * 0.16}" fill="#fcfdf8" fill-opacity=".9"/>
</svg>
`;

mkdirSync(BUILD_DIR, { recursive: true });
rmSync(ICONSET_DIR, { force: true, recursive: true });
mkdirSync(ICONSET_DIR, { recursive: true });

writeFileSync(join(BUILD_DIR, 'icon.svg'), svg);
const sourcePng = join(BUILD_DIR, 'icon.png');
writePng(sourcePng, 1024);

const iconsetSizes = [
  ['icon_16x16.png', 16],
  ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32],
  ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024],
];

const pngBySize = new Map([[1024, Buffer.from(pngFromRgba(1024, 1024, drawIcon(1024)))]]);

for (const [name, size] of iconsetSizes) {
  const png = pngBySize.get(size) ?? Buffer.from(pngFromRgba(size, size, drawIcon(size)));
  pngBySize.set(size, png);
  writeFileSync(join(ICONSET_DIR, name), png);
}

writeIco(join(BUILD_DIR, 'icon.ico'), [16, 32, 48, 256].map((size) => ({
  size,
  png: writePng(join(BUILD_DIR, `icon-${size}.png`), size),
})));

writeIcns(join(BUILD_DIR, 'icon.icns'), [
  { type: 'icp4', png: pngBySize.get(16) },
  { type: 'icp5', png: pngBySize.get(32) },
  { type: 'icp6', png: pngBySize.get(64) },
  { type: 'ic07', png: pngBySize.get(128) },
  { type: 'ic08', png: pngBySize.get(256) },
  { type: 'ic09', png: pngBySize.get(512) },
  { type: 'ic10', png: pngBySize.get(1024) },
]);

// Tray glyph: a pane outline with a single bead running from it. macOS uses it
// as a template image (alpha only, tinted by the menu bar); Windows gets the
// full-colour icon. Electron's nativeImage cannot decode SVG, so the PNGs are
// embedded as base64 in electron/trayIcon.ts.
function drawTrayGlyph(size) {
  const buffer = new Uint8Array(size * size * 4);
  const scale = 1024 / size;
  const feather = Math.max(1.6, scale * 0.75);
  const ink = rgba(0, 0, 0);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = (x + 0.5) * scale;
      const py = (y + 0.5) * scale;
      const index = (y * size + x) * 4;
      // Misted glass (half ink) with a clear focus pane cut into it.
      const glass = distRoundedRect(px, py, 64, 64, 896, 680, 170);
      const pane = distRoundedRect(px, py, 214, 200, 596, 400, 80);
      const glassAlpha = shapeAlpha(glass, feather) * (1 - shapeAlpha(pane, feather));
      overPixel(buffer, index, ink, glassAlpha * 0.62);
      const paneEdge = Math.abs(pane) - 34;
      overPixel(buffer, index, ink, shapeAlpha(paneEdge, feather) * shapeAlpha(glass, feather));
      const trail = distTaper(px, py, 600, 690, 30, 620, 860, 62);
      const bead = distCircle(px, py, 622, 862, 98);
      overPixel(buffer, index, ink, shapeAlpha(Math.min(trail, bead), feather));
    }
  }
  return buffer;
}

const trayPngs = {
  template1x: Buffer.from(pngFromRgba(16, 16, drawTrayGlyph(16))),
  template2x: Buffer.from(pngFromRgba(32, 32, drawTrayGlyph(32))),
  color1x: pngBySize.get(16),
  color2x: pngBySize.get(32),
};

writeFileSync(join(ROOT, 'electron', 'trayIcon.ts'), `// Generated by scripts/generate-icons.mjs. Do not edit by hand.
export const TRAY_TEMPLATE_1X = '${trayPngs.template1x.toString('base64')}';
export const TRAY_TEMPLATE_2X = '${trayPngs.template2x.toString('base64')}';
export const TRAY_COLOR_1X = '${trayPngs.color1x.toString('base64')}';
export const TRAY_COLOR_2X = '${trayPngs.color2x.toString('base64')}';
`);

console.log('Generated build/icon.svg, build/icon.png, build/icon.icns, build/icon.ico, and electron/trayIcon.ts');

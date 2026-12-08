// Draws the plugin icon (plugin/.claude-plugin/icon.png): an amber shield with a check mark on slate.
// No dependencies: shapes are sampled 4×4 per pixel for smooth edges and written as a PNG with zlib.
// Run with: node scripts/make-icon.ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const SIZE = 1024;
const SAMPLES = 4;
type RGB = [number, number, number];
const BG: RGB = [0x1e, 0x29, 0x3b];
const SHIELD: RGB = [0xf5, 0x9e, 0x0b];
const RIM: RGB = [0xfb, 0xbf, 0x24];
const CHECK: RGB = [0x1e, 0x29, 0x3b];

const quad = (a: number[], b: number[], c: number[], n = 24) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return [(1 - t) ** 2 * a[0]! + 2 * (1 - t) * t * b[0]! + t * t * c[0]!, (1 - t) ** 2 * a[1]! + 2 * (1 - t) * t * b[1]! + t * t * c[1]!];
  });

/** The shield outline, scaled about the centre by `s`. */
function shield(s: number): number[][] {
  const pts = [
    [512, 170],
    ...quad([512, 170], [640, 250], [790, 250]),
    ...quad([790, 250], [800, 640], [512, 860]),
    ...quad([512, 860], [224, 640], [234, 250]),
    ...quad([234, 250], [384, 250], [512, 170]),
  ];
  return pts.map(([x, y]) => [512 + (x! - 512) * s, 515 + (y! - 515) * s]);
}

function inside(poly: number[][], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) hit = !hit;
  }
  return hit;
}

function segDist(x: number, y: number, a: number[], b: number[]): number {
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  const t = Math.max(0, Math.min(1, ((x - a[0]!) * dx + (y - a[1]!) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (a[0]! + t * dx), y - (a[1]! + t * dy));
}

function roundedSquare(x: number, y: number, r: number): boolean {
  const cx = Math.min(Math.max(x, r), SIZE - r);
  const cy = Math.min(Math.max(y, r), SIZE - r);
  return Math.hypot(x - cx, y - cy) <= r;
}

const outer = shield(1);
const inner = shield(0.86);
const check = [
  [395, 520],
  [480, 610],
  [640, 415],
];

function colorAt(x: number, y: number): [...RGB, number] {
  if (!roundedSquare(x, y, 190)) return [0, 0, 0, 0];
  if (segDist(x, y, check[0]!, check[1]!) < 38 || segDist(x, y, check[1]!, check[2]!) < 38) return [...CHECK, 255];
  if (inside(inner, x, y)) return [...SHIELD, 255];
  if (inside(outer, x, y)) return [...RIM, 255];
  return [...BG, 255];
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let py = 0; py < SIZE; py++) {
  raw[py * (SIZE * 4 + 1)] = 0; // filter: none
  for (let px = 0; px < SIZE; px++) {
    const acc = [0, 0, 0, 0];
    for (let sy = 0; sy < SAMPLES; sy++) {
      for (let sx = 0; sx < SAMPLES; sx++) {
        const c = colorAt(px + (sx + 0.5) / SAMPLES, py + (sy + 0.5) / SAMPLES);
        // Premultiply so transparent corners don't darken the edge.
        for (let k = 0; k < 3; k++) acc[k]! += c[k]! * c[3]!;
        acc[3]! += c[3]!;
      }
    }
    const o = py * (SIZE * 4 + 1) + 1 + px * 4;
    const a = acc[3]!;
    for (let k = 0; k < 3; k++) raw[o + k] = a ? Math.round(acc[k]! / a) : 0;
    raw[o + 3] = Math.round(a / (SAMPLES * SAMPLES));
  }
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf: Buffer) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0);
header.writeUInt32BE(SIZE, 4);
header[8] = 8; // bit depth
header[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const out = join(import.meta.dirname, '..', 'plugin', '.claude-plugin', 'icon.png');
writeFileSync(out, png);
console.log(`Wrote ${out} (${SIZE}×${SIZE}, ${Math.round(png.length / 1024)} KB)`);

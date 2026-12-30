#!/usr/bin/env node
// Generates build/icon.png (256x256) and build/icon.ico with zero dependencies.
// The mark is a rounded-square tile with a teal→violet gradient and a white M
// monogram, matching the app's accent palette.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const buildDir = path.join(here, '..', 'build');
const SIZE = 256;

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const clamp01 = (value) => Math.max(0, Math.min(1, value));
const mix = (a, b, t) => a + (b - a) * t;

function segmentDistance(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lengthSquared = vx * vx + vy * vy;
  const t = lengthSquared === 0 ? 0 : clamp01((wx * vx + wy * vy) / lengthSquared);
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

function buildPixels(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = size * 0.235;
  const stroke = size * 0.058;
  const m = [
    [0.305, 0.715, 0.305, 0.295],
    [0.305, 0.295, 0.5, 0.545],
    [0.5, 0.545, 0.695, 0.295],
    [0.695, 0.295, 0.695, 0.715],
  ].map((segment) => segment.map((value) => value * size));

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      // Rounded-square coverage with 1px antialias.
      const dx = Math.max(radius - px, px - (size - radius), 0);
      const dy = Math.max(radius - py, py - (size - radius), 0);
      const corner = Math.hypot(dx, dy);
      const tileAlpha = clamp01(radius - corner + 0.5);

      const t = clamp01((x + y) / (size * 2));
      let r = mix(20, 124, t);
      let g = mix(184, 92, t);
      let b = mix(166, 255, t);

      let minDistance = Infinity;
      for (const [ax, ay, bx, by] of m) {
        minDistance = Math.min(minDistance, segmentDistance(px, py, ax, ay, bx, by));
      }
      const markAlpha = clamp01(stroke / 2 - minDistance + 0.5);
      r = mix(r, 255, markAlpha);
      g = mix(g, 255, markAlpha);
      b = mix(b, 255, markAlpha);

      const index = (y * size + x) * 4;
      rgba[index] = Math.round(r);
      rgba[index + 1] = Math.round(g);
      rgba[index + 2] = Math.round(b);
      rgba[index + 3] = Math.round(tileAlpha * 255);
    }
  }
  return rgba;
}

function encodeIco(pngBuffer) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = 0; // 256 px
  entry[1] = 0;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuffer.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, pngBuffer]);
}

fs.mkdirSync(buildDir, { recursive: true });
const png = encodePng(SIZE, SIZE, buildPixels(SIZE));
fs.writeFileSync(path.join(buildDir, 'icon.png'), png);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), encodeIco(png));
fs.writeFileSync(path.join(buildDir, 'icon-32.png'), encodePng(32, 32, buildPixels(32)));
console.log(`icon.png ${png.length} bytes, icon.ico written, icon-32.png written`);

// Tells whether a picture really shows something at a place. A window can know its text long before it has drawn it.
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

export function decode(file) {
  const data = readFileSync(file), parts = []; let head, palette;
  for (let at = 8; at < data.length;) {
    const size = data.readUInt32BE(at), type = data.toString('latin1', at + 4, at + 8), body = data.subarray(at + 8, at + 8 + size); at += size + 12;
    if (type === 'IHDR') head = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], woven: body[12] };
    else if (type === 'PLTE') palette = body; else if (type === 'IDAT') parts.push(body);
  }
  const { width, height, depth, color, woven } = head, channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  if (woven || (depth < 8 && color !== 3 && color !== 0)) throw new Error('This kind of PNG is not read here.');
  const raw = inflateSync(Buffer.concat(parts)), step = Math.max(1, channels * depth / 8), row = Math.ceil(width * channels * depth / 8), lines = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const left = x >= step ? lines[y * row + x - step] : 0, up = y ? lines[(y - 1) * row + x] : 0, corner = y && x >= step ? lines[(y - 1) * row + x - step] : 0;
      const guess = left + up - corner, a = Math.abs(guess - left), b = Math.abs(guess - up), c = Math.abs(guess - corner);
      lines[y * row + x] = raw[y * (row + 1) + 1 + x] + [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter];
    }
  }
  const pixel = (x, y) => {
    if (depth < 8) { const value = (lines[y * row + (x * depth >> 3)] >> (8 - depth - (x * depth & 7))) & ((1 << depth) - 1); return color === 3 ? [...palette.subarray(value * 3, value * 3 + 3)] : Array(3).fill(value * 255 / ((1 << depth) - 1)); }
    const at = y * row + x * step, take = index => lines[at + index * depth / 8];
    return color === 3 ? [...palette.subarray(take(0) * 3, take(0) * 3 + 3)] : channels < 3 ? Array(3).fill(take(0)) : [take(0), take(1), take(2)];
  };
  return { width, height, pixel };
}

// The share of the box that differs from its most common colour. Empty: 0. Drawn text: far above 2%.
export function drawn({ width, height, pixel }, { x, y, w, h }) {
  const counts = new Map(), all = [];
  for (let row = Math.max(0, Math.round(y)); row < Math.min(height, y + h); row++) for (let column = Math.max(0, Math.round(x)); column < Math.min(width, x + w); column++) {
    const value = pixel(column, row), key = value.map(part => part >> 3).join(); all.push(value);
    const seen = counts.get(key) || { count: 0, value }; seen.count++; counts.set(key, seen);
  }
  if (all.length < 40) return 0;
  const { value: ground } = [...counts.values()].reduce((most, item) => item.count > most.count ? item : most);
  return all.filter(value => value.some((part, index) => Math.abs(part - ground[index]) > 24)).length / all.length;
}
export const shows = (file, box) => Boolean(box) && drawn(decode(file), box) > 0.02;

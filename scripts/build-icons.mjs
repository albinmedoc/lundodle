import { deflateSync } from 'node:zlib';
import { arg, cityArg } from './lib/args.mts';
import { cityContext, readCityText, writeGeneratedFiles } from './lib/city.mts';

const TOP = ['version', 'canvas', 'colors', 'tower', 'render'];
const CANVAS = ['size', 'cornerRadius'];
const COLORS = ['background', 'light', 'shade'];
const TOWER = ['floors', 'top', 'bottom', 'gap', 'centerX', 'twist', 'twistOffset', 'halfWidth', 'taper', 'mastOffset', 'mastTopOffset', 'strokeWidth'];
const RENDER = ['maskableScale', 'ogScale'];

function parseBrand(text) {
  const parsed = JSON.parse(text);
  let at = 0;
  const space = () => { while (/\s/.test(text[at] ?? '')) at++; };
  const string = () => {
    const start = at++;
    while (at < text.length) {
      if (text[at] === '\\') at += 2;
      else if (text[at++] === '"') break;
    }
    return JSON.parse(text.slice(start, at));
  };
  const value = (path) => {
    space();
    if (text[at] === '{') object(path);
    else if (text[at] === '[') array(path);
    else if (text[at] === '"') string();
    else while (at < text.length && !/[,}\]]/.test(text[at])) at++;
    space();
  };
  const object = (path) => {
    at++;
    space();
    const keys = new Set();
    while (text[at] !== '}') {
      const key = string();
      if (keys.has(key)) throw new Error(`duplicate brand field: ${path ? `${path}.` : ''}${key}`);
      keys.add(key);
      space();
      at++;
      value(path ? `${path}.${key}` : key);
      if (text[at] === ',') { at++; space(); }
    }
    at++;
  };
  const array = (path) => {
    at++;
    space();
    while (text[at] !== ']') {
      value(path);
      if (text[at] === ',') { at++; space(); }
    }
    at++;
  };
  value('');
  return parsed;
}

function exact(value, field, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`);
  for (const key of Object.keys(value)) if (!fields.includes(key)) throw new Error(`unknown brand field: ${field}.${key}`);
  for (const key of fields) if (!Object.hasOwn(value, key)) throw new Error(`missing brand field: ${field}.${key}`);
  return value;
}

function number(value, field, { integer = false, min = 0, max = 100 } = {}) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) throw new Error(`${field} must be ${integer ? 'an integer' : 'a number'} from ${min} to ${max}`);
  return value;
}

function color(value, field) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/.test(value)) throw new Error(`${field} must be a lowercase six-digit hex color`);
  return value.match(/[0-9a-f]{2}/g).map((part) => Number.parseInt(part, 16));
}

function validateBrand(value) {
  const brand = exact(value, 'brand', TOP);
  if (brand.version !== 1) throw new Error('brand.version must be 1');
  const canvas = exact(brand.canvas, 'canvas', CANVAS);
  const colors = exact(brand.colors, 'colors', COLORS);
  const tower = exact(brand.tower, 'tower', TOWER);
  const render = exact(brand.render, 'render', RENDER);
  const size = number(canvas.size, 'canvas.size', { min: 8, max: 256 });
  const top = number(tower.top, 'tower.top', { min: 0, max: size });
  const bottom = number(tower.bottom, 'tower.bottom', { min: 0, max: size });
  const floors = number(tower.floors, 'tower.floors', { integer: true, min: 1, max: 50 });
  const gap = number(tower.gap, 'tower.gap', { min: 0, max: size });
  if (bottom <= top || bottom - top <= gap * (floors - 1)) throw new Error('tower vertical dimensions must leave positive floor height');
  return {
    canvas: { size, cornerRadius: number(canvas.cornerRadius, 'canvas.cornerRadius', { min: 0, max: size / 2 }) },
    colors: { background: color(colors.background, 'colors.background'), light: color(colors.light, 'colors.light'), shade: color(colors.shade, 'colors.shade') },
    tower: {
      floors, top, bottom, gap,
      centerX: number(tower.centerX, 'tower.centerX', { min: 0, max: size }),
      twist: number(tower.twist, 'tower.twist', { min: 0, max: 4 }),
      twistOffset: number(tower.twistOffset, 'tower.twistOffset', { min: -10, max: 10 }),
      halfWidth: number(tower.halfWidth, 'tower.halfWidth', { min: 0.1, max: size }),
      taper: number(tower.taper, 'tower.taper', { min: -size, max: size }),
      mastOffset: number(tower.mastOffset, 'tower.mastOffset', { min: -size, max: size }),
      mastTopOffset: number(tower.mastTopOffset, 'tower.mastTopOffset', { min: -size, max: size }),
      strokeWidth: number(tower.strokeWidth, 'tower.strokeWidth', { min: 0.01, max: size }),
    },
    render: {
      maskableScale: number(render.maskableScale, 'render.maskableScale', { min: 0.1, max: 1 }),
      ogScale: number(render.ogScale, 'render.ogScale', { min: 0.1, max: 1 }),
    },
  };
}

function canvas(w, h, bg) {
  const px = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px[i * 4] = bg[0]; px[i * 4 + 1] = bg[1]; px[i * 4 + 2] = bg[2]; px[i * 4 + 3] = 255;
  }
  return { w, h, px };
}

function blend(c, x, y, rgb, a) {
  if (a <= 0 || x < 0 || y < 0 || x >= c.w || y >= c.h) return;
  const i = (y * c.w + x) * 4;
  for (let k = 0; k < 3; k++) c.px[i + k] = Math.round(c.px[i + k] * (1 - a) + rgb[k] * a);
}

function fill(c, rgb, inside) {
  const samples = 3;
  for (let y = 0; y < c.h; y++) {
    for (let x = 0; x < c.w; x++) {
      let hits = 0;
      for (let sy = 0; sy < samples; sy++) for (let sx = 0; sx < samples; sx++) if (inside(x + (sx + 0.5) / samples, y + (sy + 0.5) / samples)) hits++;
      if (hits) blend(c, x, y, rgb, hits / (samples * samples));
    }
  }
}

const polygon = (points) => (x, y) => {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

function bar(x1, y1, x2, y2, width) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = dx * dx + dy * dy;
  return (x, y) => {
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / length));
    return (x - (x1 + t * dx)) ** 2 + (y - (y1 + t * dy)) ** 2 <= (width / 2) ** 2;
  };
}

const CRC = Int32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png({ w, h, px }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function tower(brand) {
  const { floors, top, bottom, gap, centerX, twist, twistOffset, halfWidth, taper, mastOffset, mastTopOffset } = brand.tower;
  const tall = (bottom - top - gap * (floors - 1)) / floors;
  const along = (y) => (bottom - y) / (bottom - top);
  const angle = (y) => along(y) * (Math.PI / 2) * twist + twistOffset;
  const half = (y) => halfWidth - along(y) * taper;
  const corner = (y, k) => centerX + half(y) * Math.SQRT2 * Math.cos(angle(y) + Math.PI / 4 + (k * Math.PI) / 2);
  const depth = (y, k) => Math.sin(angle(y) + Math.PI / 4 + (k * Math.PI) / 2);
  const edge = (y) => Math.max(...[0, 1, 2, 3].map((k) => corner(y, k)));
  const mast = centerX + mastOffset;
  const faces = [];
  const spine = [[mast, top - mastTopOffset, mast, bottom]];
  for (let i = 0; i < floors; i++) {
    const y1 = bottom - i * (tall + gap);
    const y0 = y1 - tall;
    const mid = (y0 + y1) / 2;
    const ks = [0, 1, 2, 3].sort((a, b) => depth(mid, b) - depth(mid, a));
    const front = ks[0];
    const [left, right] = [ks[1], ks[2]].sort((a, b) => corner(mid, a) - corner(mid, b));
    const quad = (a, b) => [[corner(y0, a), y0], [corner(y0, b), y0], [corner(y1, b), y1], [corner(y1, a), y1]];
    faces.push({ lit: true, points: quad(left, front) }, { lit: false, points: quad(front, right) });
    spine.push([mast, y1, edge(mid), mid]);
  }
  return { faces, spine };
}

const hex = (rgb) => `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
const round = (n) => Math.round(n * 100) / 100;

function svg(brand) {
  const { faces, spine } = tower(brand);
  const { size, cornerRadius } = brand.canvas;
  const shapes = faces.map((face) => `  <path d="M${face.points.map(([x, y]) => `${round(x)} ${round(y)}`).join('L')}Z" fill="${hex(face.lit ? brand.colors.light : brand.colors.shade)}"/>`);
  const steel = spine.map(([x0, y0, x1, y1]) => `M${round(x0)} ${round(y0)}L${round(x1)} ${round(y1)}`).join('');
  return [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">`, `  <rect width="${size}" height="${size}" rx="${cornerRadius}" fill="${hex(brand.colors.background)}"/>`, ...shapes, `  <path d="${steel}" stroke="${hex(brand.colors.light)}" stroke-width="${brand.tower.strokeWidth}" stroke-linecap="round" fill="none"/>`, '</svg>', ''].join('\n');
}

function draw(c, scale, brand) {
  const size = brand.canvas.size;
  const ax = (n) => (n - size / 2) * scale + c.w / 2;
  const ay = (n) => (n - size / 2) * scale + c.h / 2;
  const { faces, spine } = tower(brand);
  for (const face of faces) fill(c, face.lit ? brand.colors.light : brand.colors.shade, polygon(face.points.map(([x, y]) => [ax(x), ay(y)])));
  for (const [x0, y0, x1, y1] of spine) fill(c, brand.colors.light, bar(ax(x0), ay(y0), ax(x1), ay(y1), brand.tower.strokeWidth * scale));
  return c;
}

const mark = (size, brand, scale = 1) => draw(canvas(size, size, brand.colors.background), (size / brand.canvas.size) * scale, brand);
const card = (w, h, brand) => draw(canvas(w, h, brand.colors.background), (h / brand.canvas.size) * brand.render.ogScale, brand);

function manifest(city) {
  return `${JSON.stringify({
    name: city.productName,
    short_name: city.productName,
    description: `Tio platser i ${city.cityName} om dagen. Hitta dem på kartan.`,
    lang: city.locale.split('-')[0],
    start_url: '/', scope: '/', display: 'standalone', orientation: 'any',
    background_color: '#f8f4f0', theme_color: '#f8f4f0',
    categories: ['education', 'games', 'travel'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
  }, null, 2)}\n`;
}

const context = cityContext(cityArg(), arg('--city-root', undefined));
const brand = validateBrand(parseBrand(readCityText(context, 'assets/brand.json')));
const files = [
  ['app/icons/icon.svg', svg(brand)],
  ['app/icons/icon-180.png', png(mark(180, brand))],
  ['app/icons/icon-192.png', png(mark(192, brand))],
  ['app/icons/icon-512.png', png(mark(512, brand))],
  ['app/icons/icon-maskable-512.png', png(mark(512, brand, brand.render.maskableScale))],
  ['app/icons/og.png', png(card(1200, 630, brand))],
  ['app/manifest.webmanifest', manifest(context.config)],
];
writeGeneratedFiles(context, files.map(([relative, data]) => ({ relative: `build/${context.config.id}/${relative}`, data })));
for (const [relative, data] of files) console.log(`-> ${context.buildPath(relative)}${Buffer.isBuffer(data) ? `  ${(data.length / 1024).toFixed(1)} KB` : ''}`);

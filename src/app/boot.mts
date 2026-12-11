import { Map, AttributionControl, NavigationControl, addProtocol } from './vendor/maplibre-gl.mjs';
import { bootstrapCityIdentity } from './city.mts';
import { el } from './dom.mts';
import { forget, readText, rescueCacheNames, storageKeys, writeText } from './storage.mts';
import { sv } from './text/sv.mts';

const STUCK = 20000;
const boot = el('boot');
const bootmsg = el('bootmsg');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const workers = 'serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname)) ? navigator.serviceWorker : null;
const controlled = Boolean(workers?.controller);
let watch: ReturnType<typeof setTimeout> | undefined;
let splashGone: () => void;
let identity: ReturnType<typeof bootstrapCityIdentity>;
let keys: ReturnType<typeof storageKeys>;

export const booted = new Promise<void>((resolve) => { splashGone = resolve; });

try {
  identity = bootstrapCityIdentity();
  keys = storageKeys(identity);
} catch (err) {
  fail(sv.gameFlow.questionsLoadFailed, err);
  throw err;
}

async function rescue(): Promise<void> {
  if (!workers!.controller || readText(keys.rescued, true)) return;
  if (!writeText(keys.rescued, '1', true)) return;
  console.warn('boot: stuck with the offline worker, starting over without it');
  try {
    for (const reg of await workers!.getRegistrations()) await reg.unregister();
    for (const key of rescueCacheNames(identity, await caches.keys())) await caches.delete(key);
  } catch (err) {
    console.warn('boot:', err);
  }
  location.reload();
}

function stir(): void {
  clearTimeout(watch);
  if (workers) watch = setTimeout(rescue, STUCK);
}

export function fail(what: string, err: any): void {
  clearTimeout(watch);
  console.error(what, err);
  boot.classList.add('failed');
  boot.classList.remove('done');
  bootmsg.textContent = `${what}. ${err?.message ?? ''}`.trim();
}

export function progress(fraction: number): void {
  stir();
  el('bootbar').style.transform = `scaleX(${Math.max(0.04, Math.min(1, fraction))})`;
}

export function started(): void {
  clearTimeout(watch);
  forget(keys.rescued, true);
  setTimeout(() => {
    boot.classList.add('done');
    setTimeout(splashGone, reducedMotion ? 0 : 450);
  }, Math.max(reducedMotion ? 0 : 250, 500 - performance.now()));
}

async function loadArchive(url: string): Promise<File> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  const reader = res.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) progress((got / total) * 0.9);
  }
  return new File(chunks, url.split('/').pop()!);
}

if (!document.createElement('canvas').getContext('webgl2')) {
  const err = new Error('Webbläsaren saknar stöd för WebGL2.');
  fail('Kartan kunde inte visas', err);
  throw err;
}

stir();
let playedHere = false;
let stale = false;

const idle = (): boolean => !playedHere || document.hidden;

export function answered(): void {
  playedHere = true;
}

function reloadWhenIdle(): void {
  if (!stale || !idle()) return;
  stale = false;
  location.reload();
}

function takeUpdate(reg: ServiceWorkerRegistration): void {
  if (controlled && reg.waiting && idle()) reg.waiting.postMessage('skip');
}

workers?.addEventListener('controllerchange', () => {
  if (!controlled) return;
  stale = true;
  reloadWhenIdle();
});

workers?.register('/sw.js', { scope: '/' }).then((reg) => {
  if (!reg) return;
  takeUpdate(reg);
  const taken = (next: ServiceWorker | null) => next?.addEventListener('statechange', () => { if (next.state === 'installed') takeUpdate(reg); });
  taken(reg.installing);
  reg.addEventListener('updatefound', () => taken(reg.installing));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { takeUpdate(reg); reloadWhenIdle(); } else reg.update().catch(() => {});
  });
}, (err) => console.warn('sw:', err));

let opened: any;
let archiveFile: File;
try {
  const protocol = new pmtiles.Protocol();
  addProtocol('pmtiles', protocol.tile);
  archiveFile = await loadArchive('/map.pmtiles');
  opened = new pmtiles.PMTiles(new pmtiles.FileSource(archiveFile));
  protocol.add(opened);
} catch (err) {
  fail('Kartan kunde inte laddas', err);
  throw err;
}

export const archive = opened;

const style = await fetch('/style.json').then((r) => r.json());
style.sprite = location.origin + style.sprite;
style.glyphs = location.origin + style.glyphs;

export const header = await archive.getHeader();

export const map = new Map({
  container: 'map',
  style,
  center: [header.centerLon, header.centerLat],
  zoom: 12,
  minZoom: 9,
  maxZoom: header.maxZoom + 2,
  maxBounds: [[header.minLon - 1, header.minLat - 0.5], [header.maxLon + 1, header.maxLat + 0.5]],
  bearing: 0,
  pitch: 0,
  dragRotate: false,
  doubleClickZoom: false,
  pitchWithRotate: false,
  touchPitch: false,
  rollEnabled: false,
  attributionControl: false,
  maplibreLogo: false,
  fadeDuration: 120,
  locale: { 'NavigationControl.ZoomIn': 'Zooma in', 'NavigationControl.ZoomOut': 'Zooma ut' },
});
map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();
map.addControl(new AttributionControl({ compact: false }), 'bottom-right');
map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
(window as any).map = map;

export const loaded = new Promise<void>((resolve) => { map.on('load', () => resolve()); });

if (workers && !controlled) {
  workers.ready.then((reg) => reg.active?.postMessage({ url: '/map.pmtiles', file: archiveFile }));
}

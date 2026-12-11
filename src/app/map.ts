import { Marker } from './vendor/maplibre-gl.mjs';
import { around, bounds, union } from './geo.mjs';
import { PALETTE, paintFor } from './palette.mts';
import type { Box, Geometry, Item, Position } from '../types/game.ts';

type Shown = Pick<Item, 'name' | 'point' | 'geometry'> & { kind?: string };
type Mark = { item: Shown, role?: string, named?: boolean };
type Scored = { item: Shown, color: string };
type Filter = unknown[];
type Layer = { id: string, layout?: Record<string, unknown>, [key: string]: unknown };

let COLOR: Record<string, string> = {};
let HALO = '#ffffff';

const EMPTY = { type: 'FeatureCollection', features: [] };

const feature = (geometry: unknown, properties: Record<string, unknown>) => ({ type: 'Feature', geometry, properties });

let map: any = null;
let labelLayers: string[] = [];
let pin: any = null;
let guessed: any = null;

const isPolygon = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];
const isLine = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
const isPoint = ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]];
const spots = (item: Shown): Position[] => (item.geometry?.type === 'MultiPoint' ? item.geometry.coordinates : [item.point]);
const roleColor = () => ['match', ['get', 'role'], 'context', COLOR.context, 'hit', COLOR.hit, COLOR.answer];

export function applyPalette(mapInstance: any): void {
  map = mapInstance;
  COLOR = PALETTE.marks;
  HALO = PALETTE.map.halo;
  for (const layer of map.getStyle().layers) {
    for (const [property, value] of Object.entries(paintFor(layer, PALETTE.map))) {
      map.setPaintProperty(layer.id, property, value);
    }
  }
}

export function setupLayers(mapInstance: any): void {
  map = mapInstance;
  labelLayers = map.getStyle().layers.filter((l: any) => l.type === 'symbol').map((l: any) => l.id);

  map.addSource('focus', { type: 'geojson', data: EMPTY });
  map.addSource('focus-labels', { type: 'geojson', data: EMPTY });
  map.addSource('tap', { type: 'geojson', data: EMPTY });

  map.addLayer({
    id: 'focus-fill', type: 'fill', source: 'focus', filter: isPolygon,
    paint: { 'fill-color': roleColor(), 'fill-opacity': 0.22 },
  });
  map.addLayer({
    id: 'focus-line', type: 'line', source: 'focus', filter: ['!', isPoint],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': roleColor(), 'line-width': ['case', isPolygon, 2.5, 6] },
  });
  map.addLayer({
    id: 'tap-line', type: 'line', source: 'tap', filter: isLine,
    paint: { 'line-color': COLOR.tap, 'line-width': 1.5, 'line-dasharray': [2, 2] },
  });

  map.addSource('scored', { type: 'geojson', data: EMPTY });
  map.addSource('scored-labels', { type: 'geojson', data: EMPTY });
  addScored({
    id: 'scored-glow-line', type: 'line', source: 'scored', filter: glowing(null, ['!', isPoint]),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': ['case', isPolygon, 12, 20], 'line-blur': 10, 'line-opacity': 0.6 },
  });
  addScored({
    id: 'scored-glow-point', type: 'circle', source: 'scored-labels', filter: glowing(null, ['!=', ['get', 'kind'], 'area']),
    paint: { 'circle-radius': 22, 'circle-color': ['get', 'color'], 'circle-blur': 0.8, 'circle-opacity': 0.6 },
  });
  addScored({
    id: 'scored-fill', type: 'fill', source: 'scored', filter: isPolygon,
    paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.28 },
  });
  addScored({
    id: 'scored-line', type: 'line', source: 'scored', filter: ['!', isPoint],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': ['case', isPolygon, 2.5, 6] },
  });
  addScored({
    id: 'scored-points', type: 'circle', source: 'scored-labels', filter: ['!=', ['get', 'kind'], 'area'],
    paint: { 'circle-radius': 8, 'circle-color': ['get', 'color'], 'circle-stroke-color': HALO, 'circle-stroke-width': 2.5 },
  });
  addScored({
    id: 'scored-labels', type: 'symbol', source: 'scored-labels',
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Roboto Medium'],
      'text-size': 13,
      'text-anchor': ['case', ['==', ['get', 'kind'], 'area'], 'center', 'top'],
      'text-offset': ['case', ['==', ['get', 'kind'], 'area'], ['literal', [0, 0]], ['literal', [0, 0.9]]],
      'text-max-width': 9,
    },
    paint: { 'text-color': COLOR.tap, 'text-halo-color': HALO, 'text-halo-width': 2 },
  });

  map.addLayer({
    id: 'focus-circle', type: 'circle', source: 'focus', filter: isPoint,
    paint: { 'circle-radius': 8, 'circle-color': roleColor(), 'circle-stroke-color': HALO, 'circle-stroke-width': 2.5 },
  });
  map.addLayer({
    id: 'focus-label', type: 'symbol', source: 'focus-labels',
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Roboto Medium'],
      'text-size': 14,
      'text-anchor': 'top',
      'text-offset': [0, 0.9],
      'text-max-width': 10,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': roleColor(), 'text-halo-color': HALO, 'text-halo-width': 2 },
  });
}

const scoredLayers: string[] = [];

const glowing = (name: string | null | undefined, filter: Filter): Filter => ['all', filter, ['==', ['get', 'name'], name ?? '']];

export function glowScored(name?: string | null): void {
  map.setFilter('scored-glow-line', glowing(name, ['!', isPoint]));
  map.setFilter('scored-glow-point', glowing(name, ['!=', ['get', 'kind'], 'area']));
}

function addScored(layer: Layer): void {
  map.addLayer({ ...layer, layout: { ...layer.layout, visibility: 'none' } });
  scoredLayers.push(layer.id);
}

export function showScored(marks: Scored[]): void {
  const at = (item: Shown, color: string) => ({ name: item.name, kind: item.kind, color });
  map.getSource('scored').setData({
    type: 'FeatureCollection',
    features: marks.map(({ item, color }) => feature(item.geometry, at(item, color))),
  });
  map.getSource('scored-labels').setData({
    type: 'FeatureCollection',
    features: marks.flatMap(({ item, color }) => spots(item).map((c) => feature({ type: 'Point', coordinates: c }, at(item, color)))),
  });
  const visibility = marks.length ? 'visible' : 'none';
  for (const id of scoredLayers) map.setLayoutProperty(id, 'visibility', visibility);
}

export function hideLabels(): void {
  for (const id of labelLayers) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
}

export function show(marks: Mark[]): void {
  map.getSource('focus').setData({
    type: 'FeatureCollection',
    features: marks.map(({ item, role }) => feature(item.geometry, { name: item.name, role })),
  });
  map.getSource('focus-labels').setData({
    type: 'FeatureCollection',
    features: marks
      .filter((m) => m.named)
      .flatMap(({ item, role }) => spots(item).map((c) => feature({ type: 'Point', coordinates: c }, { name: item.name, role }))),
  });
}

const DROP = '<svg viewBox="0 0 30 42" aria-hidden="true"><path d="M15 41C15 41 2 25 2 15a13 13 0 0 1 26 0c0 10-13 26-13 26z"/><circle cx="15" cy="15" r="5"/></svg>';

function droppe(): HTMLElement {
  const element = document.createElement('div');
  element.className = 'pin';
  element.innerHTML = `<div class="drop">${DROP}</div>`;
  return element;
}

export function placePin(at: Position, moved: () => void): void {
  if (pin) {
    pin.setLngLat(at);
    const shape = pin.getElement().firstElementChild;
    shape.classList.remove('drop');
    void shape.offsetWidth;
    shape.classList.add('drop');
    return;
  }
  pin = new Marker({ element: droppe(), anchor: 'bottom', draggable: true }).setLngLat(at).addTo(map);
  pin.on('dragend', moved);
}

export function pinAt(): Position | null {
  if (!pin) return null;
  const { lng, lat } = pin.getLngLat();
  return [lng, lat];
}

export function clearPin(): void {
  pin?.remove();
  pin = null;
}

export function showTap(tap: Position, near?: Position | null): void {
  const features = near && (near[0] !== tap[0] || near[1] !== tap[1])
    ? [feature({ type: 'LineString', coordinates: [tap, near] }, {})]
    : [];
  map.getSource('tap').setData({ type: 'FeatureCollection', features });
  guessed?.remove();
  const element = droppe();
  element.firstElementChild!.classList.remove('drop');
  element.classList.add('guessed');
  guessed = new Marker({ element, anchor: 'bottom' }).setLngLat(tap).addTo(map);
}

export function clear(): void {
  clearPin();
  guessed?.remove();
  guessed = null;
  map.getSource('focus').setData(EMPTY);
  map.getSource('focus-labels').setData(EMPTY);
  map.getSource('tap').setData(EMPTY);
}

function padding() {
  const gap = 20;
  const top = Math.max(0, ...[...document.querySelectorAll('[data-edge="top"]:not([hidden])')]
    .map((el) => el.getBoundingClientRect().bottom));
  const bottoms = [...document.querySelectorAll('[data-edge="bottom"]:not([hidden])')]
    .map((el) => el.getBoundingClientRect().top);
  const h = map.getContainer().clientHeight;
  const bottom = bottoms.length ? h - Math.min(...bottoms) : 0;
  const w = map.getContainer().clientWidth;
  const side = Math.min(gap * 2, w / 10);
  const shown = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
    .filter((el) => !el.hidden && el.getClientRects().length)
    .map((el) => el.getBoundingClientRect());
  const columns = shown('[data-edge="left"]');
  const beside = Math.max(0, ...columns.filter((r) => r.right < w * 0.6).map((r) => r.right));
  const above = Math.max(0, ...columns.filter((r) => r.right >= w * 0.6).map((r) => r.bottom));
  const sides = shown('[data-edge="side"]');
  const tall = (r: DOMRect) => r.left > w * 0.4 && r.height > h / 2;
  const right = Math.max(0, ...sides.filter(tall).map((r) => w - r.left));
  const across = sides.filter((r) => !tall(r));
  const under = Math.max(top, ...across.filter((r) => r.top < h / 2).map((r) => r.bottom));
  const over = Math.max(bottom, ...across.filter((r) => r.top >= h / 2).map((r) => h - r.top));
  const zoom = Math.max(0, ...shown('.maplibregl-ctrl-group').filter((r) => r.left > w / 2).map((r) => w - r.left));
  return {
    top: above ? Math.min(above + gap, h * 0.7) : Math.min(under + gap, h * 0.45),
    bottom: Math.min(over + gap, h * 0.45),
    left: beside && beside < w * 0.6 ? beside + gap * 5 : side,
    right: Math.max(right ? right + gap : side, zoom && zoom + gap),
  };
}

function frame(box: Box, { duration = 500, maxZoom = 15.5 } = {}): void {
  map.fitBounds(box, { padding: padding(), maxZoom, duration });
}

export function frameItems(items: Shown[], context: number, extra: Position[] = []): void {
  let box: Box | null = null;
  for (const it of items) {
    const b = union(bounds([it.geometry]), around(it.point, context));
    box = box ? union(box, b) : b;
  }
  for (const p of extra) box = union(box!, around(p, 150));
  frame(box!);
}

function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

export function frameHome(items: { point: Position }[]): void {
  const lng = items.map((it) => it.point[0]);
  const lat = items.map((it) => it.point[1]);
  frame([[quantile(lng, 0.1), quantile(lat, 0.1)], [quantile(lng, 0.9), quantile(lat, 0.9)]], { maxZoom: 13.5 });
}

export function frameReveal(geometries: Geometry[], points: Position[]): void {
  let box = bounds(geometries);
  for (const p of points) box = union(box, around(p, 150));
  frame(box, { maxZoom: 15 });
}

export function pickScored(point: { x: number, y: number }): string | null {
  const layers = ['scored-points', 'scored-labels', 'scored-line', 'scored-fill'];
  if (map.getLayoutProperty(layers[0], 'visibility') !== 'visible') return null;
  const reach = 10;
  const hits = map.queryRenderedFeatures([[point.x - reach, point.y - reach], [point.x + reach, point.y + reach]], { layers });
  for (const id of layers) {
    const hit = hits.find((h: any) => h.layer.id === id);
    if (hit) return hit.properties.name;
  }
  return null;
}

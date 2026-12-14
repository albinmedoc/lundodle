import { BAND_COLORS } from '/daily.mts';
import { Map, addProtocol } from '/vendor/maplibre-gl.mjs';
import { applyPalette, setupLayers } from '/map.ts';
import { several } from '/questions.mts';
import { decoyItems, known, pool, style } from '/bygg/atlas.ts';
import { BROKEN, COLOR, FAINT, INK, PAPER, POINTED, POOL_COLOR, WHITE } from '/bygg/names.ts';
import { builderCenter } from '/bygg/style-metadata.ts';
import type { Flags, Tier } from '../types/builder.ts';
import type { Item, Position } from '../types/game.ts';

type Layer = { id: string, base?: unknown, fade?: [string, unknown][], paint?: Record<string, unknown>, [key: string]: unknown };
type Faded = Layer & { fade: [string, unknown][] };

const protocol = new pmtiles.Protocol();
addProtocol('pmtiles', protocol.tile);
const archive = await fetch('/map.pmtiles').then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`map.pmtiles: ${r.status}`))));
protocol.add(new pmtiles.PMTiles(new pmtiles.FileSource(new File([archive], 'map.pmtiles'))));
style.sprite = location.origin + style.sprite;
style.glyphs = location.origin + style.glyphs;

export const map: any = new Map({
  container: 'buildmap',
  style,
  center: builderCenter(style),
  zoom: 12,
  dragRotate: false,
  pitchWithRotate: false,
  attributionControl: false,
  maplibreLogo: false,
});
map.touchZoomRotate.disableRotation();
map.keyboard.disable();
(window as any).map = map;

await new Promise((resolve) => map.on('load', resolve));
applyPalette(map);
export const baseLabels: string[] = map.getStyle().layers.filter((l: any) => l.type === 'symbol').map((l: any) => l.id);
setupLayers(map);
for (const [layer, prop] of [['focus-fill', 'fill-color'], ['focus-line', 'line-color'], ['focus-circle', 'circle-color'], ['focus-label', 'text-color']]) {
  map.setPaintProperty(layer, prop, ['match', ['get', 'role'], 'close', BAND_COLORS.orange, map.getPaintProperty(layer, prop)]);
}

export const feature = (geometry: unknown, properties: Record<string, unknown>) => ({ type: 'Feature', geometry, properties });
export const collection = (features: unknown[]) => ({ type: 'FeatureCollection', features });
const props = (it: Item, tier: Tier) => ({ name: it.name, kind: it.kind, cat: it.kind === 'landmark' ? it.category : it.kind, tier });

map.addSource('atlas', { type: 'geojson', data: collection([...known.values()].map(({ it, tier }) => feature(it.geometry, props(it, tier)))) });
const spots = (it: Item): Position[] => (several(it) ? it.geometry.coordinates as Position[] : [it.point]);
map.addSource('atlas-points', { type: 'geojson', data: collection([...known.values()].flatMap(({ it, tier }) => spots(it).map((c) => feature({ type: 'Point', coordinates: c }, props(it, tier))))) });
map.addSource('pool', { type: 'geojson', data: collection(pool.map((p) => feature({ type: 'Point', coordinates: p.point }, { name: p.name, kind: 'landmark', cat: p.cat, tier: p.tier, decoy: p.decoy }))) });
map.addSource('day', { type: 'geojson', data: collection([]) });
map.addSource('day-points', { type: 'geojson', data: collection([]) });
map.addSource('peek', { type: 'geojson', data: collection([]) });
map.addSource('noted', { type: 'geojson', data: collection([]) });

const poly = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];
const line = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
const isKind = (...kinds: string[]) => ['in', ['get', 'kind'], ['literal', kinds]];
const isTier = (tier: Tier) => ['==', ['get', 'tier'], tier];
const isCore = isTier('core');
const isDecoy = ['==', ['get', 'decoy'], 1];
const byKind = ['match', ['get', 'kind'], 'area', COLOR.area, 'street', COLOR.street, 'bridge', COLOR.bridge, COLOR.landmark];
const broken = ['==', ['get', 'broken'], true];
const halo = { 'text-halo-color': PAPER, 'text-halo-width': 1.6 };
const label = (font: string, size: number) => ({
  'text-field': ['get', 'name'],
  'text-font': [font],
  'text-size': size,
  'text-anchor': ['case', isKind('area'), 'center', 'top'],
  'text-offset': ['case', isKind('area'), ['literal', [0, 0]], ['literal', [0, 0.6]]],
  'text-max-width': 9,
  'text-optional': true,
});

export const ATLAS: Faded[] = [
  { id: 'atlas-area-fill', type: 'fill', source: 'atlas', base: ['all', isKind('area'), poly], paint: { 'fill-color': COLOR.area }, fade: [['fill-opacity', ['case', isCore, 0.07, 0.03]]] },
  { id: 'atlas-area-core', type: 'line', source: 'atlas', base: ['all', isKind('area'), isCore], paint: { 'line-color': COLOR.area, 'line-width': 1.4 }, fade: [['line-opacity', 0.8]] },
  { id: 'atlas-area-out', type: 'line', source: 'atlas', base: ['all', isKind('area'), isTier('out')], paint: { 'line-color': COLOR.area, 'line-width': 1, 'line-dasharray': [3, 2] }, fade: [['line-opacity', 0.55]] },
  { id: 'atlas-place-fill', type: 'fill', source: 'atlas', base: ['all', isKind('landmark', 'bridge'), poly], paint: { 'fill-color': byKind }, fade: [['fill-opacity', ['case', isCore, 0.22, 0.08]]] },
  { id: 'atlas-place-line', type: 'line', source: 'atlas', base: ['all', isKind('landmark', 'bridge'), poly], paint: { 'line-color': byKind, 'line-width': 1.2 }, fade: [['line-opacity', ['case', isCore, 0.85, 0.4]]] },
  {
    id: 'atlas-line-core', type: 'line', source: 'atlas', base: ['all', isKind('street', 'bridge'), line, isCore],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': byKind, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 15, 5] },
    fade: [['line-opacity', 0.7]],
  },
  {
    id: 'atlas-line-out', type: 'line', source: 'atlas', base: ['all', isKind('street', 'bridge'), line, isTier('out')],
    paint: { 'line-color': byKind, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 15, 3], 'line-dasharray': [2, 1.5] },
    fade: [['line-opacity', 0.55]],
  },
  {
    id: 'pool-circle', type: 'circle', source: 'pool', base: null,
    paint: { 'circle-radius': ['case', isDecoy, 3.5, 2.5], 'circle-color': ['case', isDecoy, POOL_COLOR.decoy, POOL_COLOR.long], 'circle-stroke-color': WHITE, 'circle-stroke-width': 0.8 },
    fade: [['circle-opacity', 0.9], ['circle-stroke-opacity', 0.9]],
  },
  {
    id: 'atlas-point', type: 'circle', source: 'atlas-points', base: isKind('landmark', 'bridge'),
    paint: { 'circle-radius': ['case', isCore, 4.5, 3.5], 'circle-color': ['case', isCore, byKind, WHITE], 'circle-stroke-color': ['case', isCore, WHITE, byKind], 'circle-stroke-width': 1.5 },
    fade: [['circle-opacity', 1], ['circle-stroke-opacity', 1]],
  },
  {
    id: 'atlas-label-street', type: 'symbol', source: 'atlas', base: ['all', isKind('street'), line],
    layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['case', isCore, ['literal', ['Roboto Medium']], ['literal', ['Roboto Regular']]], 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 11, 15, 13], 'text-offset': [0, 0.15], 'text-optional': true },
    paint: { 'text-color': ['case', isCore, COLOR.street, FAINT.place], ...halo }, fade: [['text-opacity', 1]],
  },
  { id: 'pool-label', type: 'symbol', source: 'pool', base: null, minzoom: 15, layout: label('Roboto Regular', 11), paint: { 'text-color': POOL_COLOR.decoy, ...halo }, fade: [['text-opacity', 1]] },
  { id: 'atlas-label-area', type: 'symbol', source: 'atlas-points', base: isKind('area'), layout: label('Roboto Condensed Italic', 13), paint: { 'text-color': ['case', isCore, COLOR.area, FAINT.area], ...halo }, fade: [['text-opacity', 1]] },
  { id: 'atlas-label-out', type: 'symbol', source: 'atlas-points', base: ['all', ['!', isKind('area', 'street')], isTier('out')], layout: label('Roboto Regular', 11.5), paint: { 'text-color': FAINT.place, ...halo }, fade: [['text-opacity', 1]] },
  { id: 'atlas-label-core', type: 'symbol', source: 'atlas-points', base: ['all', ['!', isKind('area', 'street')], isCore], layout: label('Roboto Medium', 12), paint: { 'text-color': byKind, ...halo }, fade: [['text-opacity', 1]] },
];

export const DAY_LAYERS: Layer[] = [
  { id: 'day-line', type: 'line', source: 'day', filter: ['any', poly, line], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', broken, BROKEN, byKind], 'line-width': ['case', poly, 2.5, 6], 'line-opacity': 0.9 } },
];

export const TOP_LAYERS: Layer[] = [
  { id: 'noted-ring', type: 'circle', source: 'noted', paint: { 'circle-radius': 12, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': POINTED, 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.8 } },
  { id: 'peek-fill', type: 'fill', source: 'peek', filter: poly, paint: { 'fill-color': POINTED, 'fill-opacity': 0.12 } },
  { id: 'peek-line', type: 'line', source: 'peek', filter: ['any', poly, line], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': POINTED, 'line-width': 4, 'line-opacity': 0.85 } },
  { id: 'peek-circle', type: 'circle', source: 'peek', filter: ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]], paint: { 'circle-radius': 9, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': POINTED, 'circle-stroke-width': 3 } },
  {
    id: 'day-badge', type: 'circle', source: 'day-points',
    paint: {
      'circle-radius': 11,
      'circle-translate': [13, -13],
      'circle-color': ['case', broken, BROKEN, byKind],
      'circle-stroke-color': ['case', ['==', ['get', 'selected'], true], INK, WHITE],
      'circle-stroke-width': ['case', ['==', ['get', 'selected'], true], 3, 2],
    },
  },
  {
    id: 'day-num', type: 'symbol', source: 'day-points',
    layout: { 'text-field': ['to-string', ['get', 'n']], 'text-font': ['Roboto Medium'], 'text-size': 12, 'text-allow-overlap': true, 'text-ignore-placement': true },
    paint: { 'text-color': WHITE, 'text-translate': [13, -13] },
  },
];

const bare = ({ base, fade, ...layer }: Layer) => layer;
for (const layer of [...ATLAS, ...DAY_LAYERS]) {
  const paint = { ...layer.paint, ...Object.fromEntries(layer.fade ?? []) };
  map.addLayer({ ...bare(layer), paint }, 'focus-fill');
}
for (const layer of TOP_LAYERS) map.addLayer(layer);

export const visible = (id: string, on: boolean): void => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
export const on = (flags: Flags): string[] => Object.keys(flags).filter((k) => flags[k]);

export function peek(name?: string | null, point?: Position | null): void {
  const geometry = point ? { type: 'Point', coordinates: point } : name ? known.get(name)?.it.geometry ?? decoyItems.get(name)?.geometry : null;
  map.getSource('peek').setData(collection(geometry ? [feature(geometry, {})] : []));
}

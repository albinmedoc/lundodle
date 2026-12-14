import type { Decoy, Geometry, Item, Made, MadeDay, Position } from './game.ts';
import type { RuntimeCityConfig } from './city.ts';

export type Quiz = { city: RuntimeCityConfig, items: Item[], decoys?: Decoy[], made?: Made };

export type Text = { text?: string, description?: string | null, source?: string | null, verified?: boolean };
type Named = Text & { name: string };
export type Spot = { lat: number, lon: number };
type PlaceChange = {
  asked?: string | null,
  osm?: string[] | null,
  lat?: number | null,
  lon?: number | null,
  branches?: Spot[] | null,
  district?: string | null,
  description?: string | null,
  source?: string | null,
};
export type PlaceEntry = Named & Partial<Spot> & {
  category: string,
  osm?: string[],
  apart?: string,
  asked?: string,
  district?: string,
  branches?: Spot[],
  outlineOnly?: boolean,
  changes?: Record<string, PlaceChange>,
};
export type StreetEntry = Named & { near?: Position };
type BridgeEntry = Named & Spot;

export type Core = { core: Record<string, string[]>, since?: Record<string, string[]> };
export type Pending = { areas?: string[], streets?: string[], bridges?: string[], landmarks?: PlaceEntry[] };
export type Places = { places: PlaceEntry[] };
export type Days = { days: Record<string, MadeDay & { sent?: unknown }> };
export type Played = Record<string, string>;

export type Docs = {
  about: { areas: Record<string, Text> },
  streets: { streets: StreetEntry[] },
  bridges: { bridges: BridgeEntry[] },
  pending: Pending,
};

export type Polygonal = Extract<Geometry, { type: 'Polygon' | 'MultiPolygon' }>;
export type District = { properties: { name: string }, geometry: Polygonal };
export type Shape = Polygonal | Extract<Geometry, { type: 'Point' | 'MultiLineString' }>;
export type Shapes = { shapes: Record<string, Shape>, streets?: Record<string, string> };
export type IndexedStreet = { name: string, point: Position, rank: number };
export type Sources = { sources?: Record<string, string>, unlinked?: string[] };
export type Candidate = Partial<Spot> & { name: string, kind: string, osm?: string, inGame?: string };
export type Bounds = { west: number, south: number, east: number, north: number };

export type Inputs = Docs & {
  districts: { features: District[] },
  places: Places,
  streetIndex: IndexedStreet[],
  core: Core,
  sources: Sources,
  shapes: Shapes,
  longlist: { categories: Record<string, { places: Candidate[] }> },
  bbox: { name: string, description: string, bbox: Bounds },
  regions: { regions: Record<string, string[]> },
  days: Days,
};

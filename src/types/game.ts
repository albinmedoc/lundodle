export type Position = [number, number];
export type Box = [Position, Position];

export type Geometry =
  | { type: 'Point', coordinates: Position }
  | { type: 'MultiPoint', coordinates: Position[] }
  | { type: 'LineString', coordinates: Position[] }
  | { type: 'MultiLineString', coordinates: Position[][] }
  | { type: 'Polygon', coordinates: Position[][] }
  | { type: 'MultiPolygon', coordinates: Position[][][] };

export type Kind = 'area' | 'street' | 'landmark' | 'bridge';
export type Side = 'norr' | 'söder' | 'öster' | 'väster';

export type Region = { name: string, point: Position, geometry: Geometry };

type Change = { on: string } & Partial<Omit<Item, 'changes'>>;

export type Item = {
  name: string,
  kind: Kind,
  label: string,
  point: Position,
  geometry: Geometry,
  about?: string | null,
  source?: string | null,
  streetview?: Position,
  neighbours?: string[],
  beside?: Partial<Record<Side, string>>,
  since?: string,
  category?: string,
  osm?: string[],
  apart?: string,
  asked?: string,
  regions?: Region[],
  changes?: Change[],
};

export type Option = Pick<Item, 'name' | 'kind' | 'point' | 'geometry' | 'category'> & { label?: string };

export type Decoy = { name: string, category: string, point: Position, since?: string, until?: string };

export type TypeName = 'point' | 'identify' | 'neighbour' | 'route';

export type Slot = { target: string, type: TypeName, seed: number };
export type MadeDay = { by?: string | null, title?: string, slots: Slot[] };
export type Made = Record<string, MadeDay>;


export type Rng = () => number;
export type Own = (name: string) => Rng;

export type Built = {
  target: Item,
  region?: Region,
  options?: string[],
  decoys?: Option[],
  mixed?: true,
  from?: Item,
  to?: Item,
  side?: Side,
};

export type Question = Built & { type: TypeName };

export type Result = {
  score: number,
  tap?: Position,
  near?: Position,
  distance?: number,
  hit?: Option | null,
  outside?: true,
  choice?: string,
  answer?: string,
};

export type Prompt = { title: string, detail?: string };
export type Showing = { item: Item | Region, named: boolean, role?: 'ask' };
export type View = 'home' | { items: (Item | Region)[], context: number };

export type BuildInput = {
  target: Item,
  items: Item[],
  rng: Rng,
  avoid: Set<string>,
  decoys?: Decoy[],
  own?: Own,
};

export interface QuestionType {
  input: 'map' | 'choice';
  build(input: BuildInput): Built | null;
  prompt(q: Built): Prompt;
  showing(q: Built): Showing[];
  view(q: Built): View;
  grade(q: Built, answer: Position | string, items?: Item[], street?: Option | null): Result;
}

export type Counts = Record<string, number>;
export type DayNumbers = { players: number, totals: Counts, questions: Counts[], finished: number[] | null };
export type You = { total: number, scores: number[], at?: number, streak?: number };
export type Crowd = {
  players: number,
  you: { total: number, scores: number[], above: number, below: number },
  histogram: number[],
  totals: number[] | null,
  atLeast: number[],
  better: number[],
};

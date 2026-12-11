import type { Item, Position } from './game.ts';
import type { Entry, HandSlot, Note } from '../day-builder/handmade.mts';

export type Tier = 'core' | 'out' | 'long';
export type Ref = { target: string, at?: Position | null };
export type Hit = { it: Item & { pool?: true }, tier: Tier };
export type Found = Hit & { at: Position | null, n: number, disabled: boolean, why: string | null };
export type Mark = { item: Pick<Item, 'name' | 'point' | 'geometry'>, role: string, named: boolean };
export type Flags = Record<string, boolean>;
export type View = { tiers: Flags, kinds: Flags, cats: Flags, catsOpen: boolean };

type Outcome = { draft: string, state: string } | null;
type Preview = { index: number, scores: number[], done: number | null };

export type Builder = {
  view: View,
  slots: HandSlot[],
  notes: Note[],
  credit: string,
  dayTitle: string,
  remark: string,
  outcome: Outcome,
  entries: Entry[],
  flagged: [string, string][][],
  aboutOpen: boolean,
  selected: number,
  swapping: boolean,
  searchKind: string,
  active: number,
  found: Found[],
  previewing: Preview | null,
  dragFrom: number,
};

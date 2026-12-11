import { dateKey, inPlay, onDay } from './daily.mts';
import { TYPES } from './questions.mts';
import { arrive, remember } from './saved.mts';
import { readJson, readText, storageKeys, writeJson, writeText } from './storage.mts';
import type { Decoy, Item, Made, MadeDay, Question, QuestionType, Result } from '../types/game.ts';
import type { RuntimeCityConfig } from '../types/city.ts';

export type Played = { q: Question, result: Result };
export type Practice = { id: string, label: string };
type Phase = 'loading' | 'greeting' | 'asking' | 'grading' | 'answered' | 'end';

export const round = {
  city: undefined as RuntimeCityConfig | undefined,
  items: [] as Item[],
  today: [] as Item[],
  decoys: [] as Decoy[],
  made: undefined as Made | undefined,
  byName: new Map<string, Item>(),
  key: '',
  set: [] as Question[],
  index: 0,
  results: [] as Played[],
  phase: 'loading' as Phase,
  practicing: null as Practice | null,
};

export const current = (): Question => round.set[round.index];
export const typeOf = (q: Question): QuestionType => TYPES[q.type] as QuestionType;
export const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0);
export const scores = (): number[] => round.results.map((r) => r.result.score);

export function setKey(): void {
  round.key = dateKey();
  round.today = onDay(inPlay(round.items, round.key), round.key);
  round.byName = new Map(round.today.map((it) => [it.name, it]));
}

export function arrived(questions: Question[]): unknown {
  const { save } = storageKeys(round.city!);
  const saved = readJson(save);
  const code = new URLSearchParams(location.hash.slice(1)).get('runda');
  if (!code) return saved;
  history.replaceState(null, '', location.pathname + location.search);
  const carried = arrive(saved, code, round.key, questions);
  if (carried !== saved) writeJson(save, carried);
  return carried;
}

export function save(finished: boolean): void {
  if (round.practicing) return;
  const { key, set, results } = round;
  const { save } = storageKeys(round.city!);
  try { writeJson(save, remember(readJson(save), { key, set, results, finished })); } catch {}
}

export const maker = (): MadeDay | null => (!round.practicing && round.made?.[round.key]) || null;
export const makerName = (): string => maker()!.by ?? 'en spelare';
export const greeted = (): boolean => readText(storageKeys(round.city!).greeted, true) === round.key;
export const greetedNow = (): boolean => writeText(storageKeys(round.city!).greeted, round.key, true);

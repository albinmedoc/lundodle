import { SET_SIZE, setId, targetsOf } from './daily.mts';
import { MAX_SCORE, TYPES } from './questions.mts';
import type { Question, Result } from '../types/game.ts';

type Answer = { score: number, distance?: number, choice?: string };
type Round = { key: string, set: Question[], results: { q: Question, result: Result }[] };

const SAVE_VERSION = 1;

const isScore = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= MAX_SCORE;
const isTotal = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= SET_SIZE * MAX_SCORE;
const totalOf = (answers: Answer[]): number => answers.reduce((sum, a) => sum + a.score, 0);

function parseAnswer(raw: any, q: Question): Answer | null {
  if (!isScore(raw?.score)) return null;
  if (TYPES[q.type].input === 'map') {
    return Number.isFinite(raw.distance) && raw.distance >= 0 ? { score: raw.score, distance: raw.distance } : null;
  }
  return typeof raw.choice === 'string' ? { score: raw.score, choice: raw.choice } : null;
}

function parseAnswers(raw: any, set: Question[]): Answer[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > set.length) return undefined;
  const answers = raw.map((a, i) => parseAnswer(a, set[i]));
  return answers.every(Boolean) ? answers as Answer[] : undefined;
}

function parseSaved(raw: any, key: string, set: Question[]): { done?: Answer[], playing?: Answer[], rounds: number[] } | null {
  if (raw?.version !== SAVE_VERSION || raw.key !== key) return null;
  const targets = targetsOf(set);
  if (!Array.isArray(raw.targets) || raw.targets.length !== targets.length) return null;
  if (raw.targets.some((t: unknown, i: number) => t !== targets[i])) return null;
  const done = parseAnswers(raw.done, set);
  const playing = parseAnswers(raw.playing, set);
  const finished = done?.length === set.length ? done : undefined;
  const rounds = Array.isArray(raw.rounds) && raw.rounds.every(isTotal) ? raw.rounds : finished ? [totalOf(finished)] : [];
  return finished || playing ? { done: finished, playing, rounds } : null;
}

export function remember(raw: any, { key, set, results, finished }: Round & { finished?: boolean }) {
  const answers = results.map(({ q, result }) => parseAnswer(result, q)) as Answer[];
  const before = parseSaved(raw, key, set);
  const saved = { version: SAVE_VERSION, key, targets: targetsOf(set) };
  if (finished) {
    const rounds = before?.playing || !before?.rounds.length ? [...(before?.rounds ?? []), totalOf(answers)] : before.rounds;
    return { ...saved, done: answers, rounds };
  }
  return { ...saved, done: before?.done, playing: answers, rounds: before?.rounds ?? [] };
}

export const played = (raw: any, key: string, set: Question[]): number[] => parseSaved(raw, key, set)?.rounds ?? [];

export function recall(raw: any, key: string, set: Question[]) {
  const saved = parseSaved(raw, key, set);
  const answers = saved?.playing ?? saved?.done ?? [];
  return answers.map((result, i) => ({ q: set[i], result }));
}

const toCode = (text: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromCode = (code: string): string => new TextDecoder().decode(Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

export function carry({ key, set, results }: Round): string {
  const packed = results.map(({ q, result }) => [result.score, TYPES[q.type].input === 'map' ? Math.round(result.distance!) : result.choice]);
  return toCode(JSON.stringify([key, setId(set), packed]));
}

export function arrive(raw: any, code: string, key: string, set: Question[]) {
  let day: unknown, id: unknown, packed: unknown;
  try { [day, id, packed] = JSON.parse(fromCode(code)); } catch { return raw; }
  if (day !== key || id !== setId(set) || parseSaved(raw, key, set)?.done || !Array.isArray(packed)) return raw;
  const done = packed.map((a, i) => Array.isArray(a) && set[i] && (TYPES[set[i].type].input === 'map' ? { score: a[0], distance: a[1] } : { score: a[0], choice: a[1] }));
  const answers = parseAnswers(done, set);
  return answers?.length === set.length ? { version: SAVE_VERSION, key, targets: targetsOf(set), done: answers } : raw;
}

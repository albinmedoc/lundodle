import { MAX_SCORE } from './questions.mts';
import { SET_SIZE } from './daily.mts';
import { sv } from './text/sv.mts';
import type { Counts, Crowd, DayNumbers, You } from '../types/game.ts';

type Why = 'perfect' | 'streak' | 'top';
type Standing = { head: string, dek: string };
type Highlight = { i: number, score: number, count: number, better: number, share: number };

export const MAX_TOTAL = SET_SIZE * MAX_SCORE;
const BIN = 10;
export const BINS = MAX_TOTAL / BIN;
export const EXACT_BELOW = 50;

export const FEWEST_TO_RANK = 10;
const FEWEST_TO_PEEK = 2;
const PLACES_NAMED = 10;
const TOP_PART = 1 / 4;
const TOP_ALWAYS = 0.005;
const LOW_SHARE = 0.03;

const FEWEST_TO_COMPARE = 10;
const FEW_HITS = 10;
const LOWEST_SCORE = 40;
const RAREST = 0.3;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const RECENT = 15 * MINUTE;
const POLL: [number, number][] = [[5 * MINUTE, 20 * SECOND], [10 * MINUTE, MINUTE], [20 * MINUTE, 2 * MINUTE], [30 * MINUTE, 5 * MINUTE]];
export const RETRY = 3 * SECOND;

export const UNLOCK = { streak: 15, again: 10, total: MAX_TOTAL, top: 0.01, players: 100 };

const NBSP = '\u00a0';


const count = (n: number): string => n.toLocaleString('sv-SE');
const say = (n: number): string => sv.crowd.numberWords[n] ?? count(n);
const cap = (text: string): string => text[0]!.toUpperCase() + text.slice(1);
const percent = (share: number): string => `${Math.round(100 * share)}${NBSP}%`;
const others = (n: number): string => (n === 1 ? sv.crowd.others.one : sv.crowd.others.many)(say(n));

const binOf = (total: number): number => Math.min(BINS - 1, Math.floor(total / BIN));

export function tally(rows: { total: number, scores: number[] }[]): DayNumbers {
  const totals: Counts = {};
  const questions = Array.from({ length: SET_SIZE }, (): Counts => ({}));
  for (const row of rows) {
    totals[row.total] = (totals[row.total] ?? 0) + 1;
    row.scores.forEach((score, i) => { questions[i][score] = (questions[i][score] ?? 0) + 1; });
  }
  return { players: rows.length, totals, questions, finished: null };
}

export function summarize(day: DayNumbers, you: You): Crowd {
  const histogram: number[] = Array(BINS).fill(0);
  const list: number[] = [];
  let above = 0;
  let below = 0;
  for (const [key, n] of Object.entries(day.totals)) {
    const total = Number(key);
    histogram[binOf(total)] += n;
    if (total > you.total) above += n;
    if (total < you.total) below += n;
    if (day.players < EXACT_BELOW) for (let k = 0; k < n; k++) list.push(total);
  }
  const atLeast = you.scores.map(() => 0);
  const better = you.scores.map(() => 0);
  you.scores.forEach((mine, i) => {
    for (const [key, n] of Object.entries(day.questions[i] ?? {})) {
      if (Number(key) >= mine) atLeast[i] += n;
      if (Number(key) > mine) better[i] += n;
    }
  });
  return {
    players: day.players,
    you: { total: you.total, scores: you.scores, above, below },
    histogram,
    totals: day.players < EXACT_BELOW ? list.sort((a, b) => a - b) : null,
    atLeast,
    better,
  };
}

export function recentOthers(day: DayNumbers, you: You, now: number): number {
  if (!day.finished) return 0;
  const recent = day.finished.filter((at) => now - at <= RECENT);
  const mine = recent.indexOf(you.at!);
  return recent.length - (mine >= 0 ? 1 : 0);
}

const isScore = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= MAX_SCORE;

export function posted(raw: any, day: string, set: string): { you: You, poll: string, players: number } | null {
  if (raw?.day !== day || raw.set !== set || typeof raw.poll !== 'string' || !raw.poll) return null;
  if (!Number.isInteger(raw.players) || raw.players < 1) return null;
  const { total, scores, at } = raw.you ?? {};
  if (!Array.isArray(scores) || scores.length !== SET_SIZE || !scores.every(isScore)) return null;
  if (total !== scores.reduce((a, b) => a + b, 0) || !Number.isFinite(at)) return null;
  const streak = Number.isInteger(raw.you.streak) && raw.you.streak >= 0 ? { streak: raw.you.streak } : {};
  return { you: { total, scores, at, ...streak }, poll: raw.poll, players: raw.players };
}

export function unlocks({ total, streak = 0, crowd = null }: { total: number, streak?: number, crowd?: Crowd | null }): Why | null {
  if (total >= UNLOCK.total) return 'perfect';
  if (streak >= UNLOCK.streak && (streak - UNLOCK.streak) % UNLOCK.again === 0) return 'streak';
  if (crowd && crowd.players >= UNLOCK.players && (crowd.you.above + 1) / crowd.players <= UNLOCK.top) return 'top';
  return null;
}

export const unlockedText = (why: Why, streak = UNLOCK.streak): string => sv.crowd.unlocked.wrap({
  perfect: sv.crowd.unlocked.perfect(count(UNLOCK.total)),
  streak: sv.crowd.unlocked.streak(say(streak)),
  top: sv.crowd.unlocked.top,
}[why]);

export const counted = (saved: { players: number }, file: any): boolean => Number.isInteger(file?.players) && file.players >= saved.players;

export function pollDelay(elapsed: number): number | null {
  const step = POLL.find(([until]) => elapsed < until);
  return step ? step[1] : null;
}

export function columns({ histogram, you }: Crowd, width: number, everyone = false): number[] {
  const merge = width / BIN;
  const counts = histogram.slice();
  if (!everyone) counts[binOf(you.total)] -= 1;
  const grouped = Array.from({ length: BINS / merge }, (_, c) => counts.slice(c * merge, (c + 1) * merge).reduce((a, b) => a + b, 0));
  const peak = Math.max(1, ...grouped);
  return grouped.map((n) => n / peak);
}

export function countBelow({ histogram, totals }: Crowd, score: number): number {
  if (totals) return totals.filter((t) => t < score).length;
  const f = score / BIN;
  const whole = Math.min(BINS, Math.floor(f));
  const part = whole < BINS ? histogram[whole] * (f - whole) : 0;
  return Math.round(histogram.slice(0, whole).reduce((a, b) => a + b, 0) + part);
}

const tiedWith = ({ players, you }: Crowd): number => players - you.above - you.below - 1;
const beaten = ({ players, you }: Crowd): number => you.below / (players - 1);

export const shown = (players: number, early = false): boolean => players >= FEWEST_TO_RANK || (early && players >= FEWEST_TO_PEEK);

export function waiting(players: number, { recent = 0, paused = false }: { recent?: number, paused?: boolean } = {}, productName: string) {
  const left = Math.max(1, FEWEST_TO_RANK - players);
  const when = left === 1 ? sv.crowd.waiting.whenOne : sv.crowd.waiting.whenMany(say(left));
  const invite = sv.crowd.waiting.invite(productName);
  if (paused) return { text: sv.crowd.waiting.paused(when), invite, early: null };
  const peek = players >= FEWEST_TO_PEEK;
  const lately = recent
    ? (peek ? sv.crowd.waiting.recent.peek : sv.crowd.waiting.recent.wait)(cap(others(recent)))
    : peek ? sv.crowd.waiting.later.peek : sv.crowd.waiting.later.wait;
  const early = recent ? sv.crowd.waiting.earlyRecent : sv.crowd.waiting.earlyLater;
  return {
    text: sv.crowd.waiting.automatic(when, lately),
    invite,
    early: peek ? { ...early } : null,
  };
}

export const pausedText = (time: Date) => sv.crowd.paused(time.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' }));

export function place(crowd: Crowd): Standing | null {
  const { players, you } = crowd;
  const rank = you.above + 1;
  const named = rank <= PLACES_NAMED && rank <= Math.ceil(players * TOP_PART);
  if (!named && rank / players > TOP_ALWAYS) return null;
  const tied = tiedWith(crowd);
  const of = sv.crowd.place.of(say(players));
  if (!tied) return { head: sv.crowd.rank.best[you.above] ?? sv.crowd.place.namedFallback(count(rank)), dek: cap(of) };
  const ordinal = sv.crowd.rank.ordinal[you.above];
  const shared = ordinal ? sv.crowd.place.sharedNamed(ordinal) : sv.crowd.place.sharedFallback(count(rank));
  return { head: shared, dek: sv.crowd.place.withTies(others(tied), of) };
}

type Band = keyof typeof sv.crowd.field.bands;
const BANDS: [number, Band][] = [
  [0.95, 'veryBest'],
  [0.9, 'best'],
  [0.75, 'topQuarter'],
  [2 / 3, 'topThird'],
  [0.5, 'upperHalf'],
  [1 / 3, 'lowerHalf'],
  [0.25, 'bottomThird'],
  [0, 'bottomQuarter'],
];

export function field(crowd: Crowd): Standing {
  const share = beaten(crowd);
  return { head: sv.crowd.field.bands[BANDS.find(([from]) => share >= from)![1]], dek: sv.crowd.field.total(say(crowd.players)) };
}

export const standing = (crowd: Crowd): Standing => place(crowd) ?? field(crowd);


export function rankLabel(crowd: Crowd): string {
  const rank = count(crowd.you.above + 1);
  return (tiedWith(crowd) ? sv.crowd.rank.label.tied : sv.crowd.rank.label.untied)(rank);
}

export function beatenText(crowd: Crowd): string {
  const p = 100 * beaten(crowd);
  const shown = p >= 99 && p < 100 ? Math.floor(p * 10) / 10 : Math.floor(p);
  return `${shown.toLocaleString('sv-SE')}${NBSP}%`;
}

export const belowText = (below: number, of: number): string => `${Math.floor((100 * below) / of)}${NBSP}%`;

export function aside(crowd: Crowd): string | null {
  const share = beaten(crowd);
  if (share === 1) return sv.crowd.aside.best;
  return share <= LOW_SHARE ? sv.crowd.aside.low : null;
}

export function highlight({ players, you, atLeast, better }: Crowd): Highlight | null {
  if (players < FEWEST_TO_COMPARE) return null;
  return you.scores
    .map((score, i) => ({ i, score, count: atLeast[i], better: better[i], share: atLeast[i] / players }))
    .filter((q) => q.score >= LOWEST_SCORE && q.share <= RAREST)
    .reduce<Highlight | null>((a, b) => (!a || b.share < a.share ? b : a), null);
}

export function strongest({ players, you, atLeast }: Crowd): { i: number, beaten: number } | null {
  if (players < FEWEST_TO_COMPARE) return null;
  const best = you.scores
    .map((score, i) => ({ i, beaten: (players - atLeast[i]) / (players - 1) }))
    .reduce((a, b) => (b.beaten > a.beaten ? b : a));
  return best.beaten > 0 ? best : null;
}

export const strongestText = (name: string, { beaten }: { beaten: number }) => ({
  ...sv.crowd.strongest(name, percent(beaten)),
});

export const practiceTip = (productName: string) => sv.crowd.practice(productName);

export function highlightText(name: string, { score, count: n, better, share }: Highlight, players: number) {
  if (score >= MAX_SCORE) {
    const kicker = sv.crowd.highlight.kicker.exact;
    if (n === 1) return { kicker, text: sv.crowd.highlight.exactFirst(name) };
    if (n < FEW_HITS) return { kicker, text: sv.crowd.highlight.exactFew(say(n), name) };
    return { kicker, text: sv.crowd.highlight.exactShare(percent(share), name), detail: sv.crowd.highlight.exactDetail(say(n)) };
  }
  const kicker = sv.crowd.highlight.kicker.near;
  const tied = n - 1 - better;
  const closer = better === 1 ? sv.crowd.highlight.onePlayer : say(better);
  const alike = tied ? sv.crowd.highlight.alike(cap(others(tied))) : null;
  if (better === 0) return { kicker, text: tied ? sv.crowd.highlight.noneCloser(name) : sv.crowd.highlight.nearest(name), detail: alike };
  if (better < FEW_HITS) return { kicker, text: sv.crowd.highlight.fewCloser(closer, name), detail: alike };
  return { kicker, text: sv.crowd.highlight.nearShare(percent((players - n) / (players - 1)), name), detail: sv.crowd.highlight.closerDetail(closer) };
}

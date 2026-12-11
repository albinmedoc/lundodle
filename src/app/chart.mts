import { MAX_TOTAL, aside, beatenText, belowText, columns, countBelow, pausedText, rankLabel, shown, waiting } from './crowd.mts';
import { make } from './dom.mts';
import { sv } from './text/sv.mts';
import type { Crowd } from '../types/game.ts';

const W = 300;
const H = 80;
const WIDTH = 20;
const SNAP = 8;
const STEP = 10;
const NS = 'http://www.w3.org/2000/svg';

const KEYS: Record<string, number> = { ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP, PageDown: -100, PageUp: 100 };

type XY = [number, number];
type Curve = (t: number) => number;
type Point = { score: number, mine?: boolean, someone?: boolean, attempt?: number };
type Hooks = { productName: string, onRefresh?: () => void, onEarly?: () => void };
type Live = { recent?: number, tries?: number[], ready?: boolean, settled?: () => void };
type Parts = ReturnType<typeof build>;
type State = {
  crowd: Crowd | null,
  paused: Date | null,
  waitingFor: { players: number, recent: number } | null,
  tries: number[],
  focus: number | null,
  mine: HTMLElement | null,
  ranked: boolean,
};

const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease: Curve = (t) => 1 - (1 - t) ** 3;
const glide: Curve = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const edgeOf = (t: number): string => (t < 0.15 ? 'left' : t > 0.85 ? 'right' : '');

function svg(tag: string, attrs: Record<string, string | number> = {}): SVGElement {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v as string);
  return node;
}

function monotone(pts: XY[]): string {
  const d = pts.slice(1).map(([x, y], i) => (y - pts[i][1]) / (x - pts[i][0]));
  const m = pts.map((_, i) => {
    if (i === 0) return d[0];
    if (i === pts.length - 1) return d[d.length - 1];
    const [a, b] = [d[i - 1], d[i]];
    return (Math.sign(a) + Math.sign(b)) * Math.min(Math.abs(a), Math.abs(b), Math.abs(a + b) / 4);
  });
  return pts.slice(1).map(([x, y], i) => {
    const [x0, y0] = pts[i];
    const h = (x - x0) / 3;
    return `C${(x0 + h).toFixed(2)},${(y0 + m[i] * h).toFixed(2)} ${(x - h).toFixed(2)},${(y - m[i + 1] * h).toFixed(2)} ${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
}

function outline(ys: number[]): string {
  const step = W / ys.length;
  const pts: XY[] = [[0, H], ...ys.map((v, c): XY => [c * step + step / 2, H - v * (H - 2)]), [W, H]];
  return `M${pts[0].join(',')} ${monotone(pts)}`;
}

export async function invite(link: HTMLElement, productName: string): Promise<void> {
  const url = new URL('/', location.href).href;
  try {
    if (navigator.share) await navigator.share({ title: sv.chart.shareTitle(productName), url });
    else {
      await navigator.clipboard.writeText(url);
      link.textContent = sv.chart.copiedLink;
      link.dataset.done = '';
    }
  } catch {}
}

export const scorePrefix = ({ mine, attempt }: Pick<Point, 'mine' | 'attempt'>): string => mine
  ? sv.chart.scorePrefix.mine
  : attempt ? sv.chart.scorePrefix.attempt(attempt) : sv.chart.scorePrefix.plain;

export const chartDescription = (crowd: Crowd, tries: number[]): string => {
  const replay = tries.length ? sv.chart.replayDescription(tries.join(', ')) : undefined;
  return sv.chart.description(crowd.players, crowd.you.total, beatenText(crowd), rankLabel(crowd), replay);
};

function others(crowd: Crowd): number[] | null {
  if (!crowd.totals) return null;
  const rest = crowd.totals.slice();
  rest.splice(rest.indexOf(crowd.you.total), 1);
  return rest;
}

let ids = 0;

function build({ productName, onRefresh, onEarly }: Hooks) {
  const id = `crowd${ids++}`;
  const drawing = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const defs = svg('defs');
  const clip: Record<string, SVGElement> = {};
  for (const side of ['behind', 'ahead']) {
    const path = svg('clipPath', { id: `${id}${side}` });
    clip[side] = svg('rect', { y: -10, height: H + 10 });
    path.append(clip[side]);
    defs.append(path);
  }
  const behind = svg('path', { class: 'behind', 'clip-path': `url(#${id}behind)` });
  const ahead = svg('path', { class: 'ahead', 'clip-path': `url(#${id}ahead)` });
  const stroke = svg('path', { class: 'stroke', 'vector-effect': 'non-scaling-stroke' });
  const line = svg('line', { class: 'line', y1: -4, y2: H, 'vector-effect': 'non-scaling-stroke' });
  const tryLines = svg('g', { class: 'tries' });
  drawing.append(defs, behind, ahead, stroke, tryLines, line);

  const plot = make('div', 'plot');
  const you = make('span', 'you');
  const rank = make('span', 'rank');
  const tryTags = make('span', 'tries');
  plot.append(drawing, tryTags, you, rank);
  const bar = make('div', 'split');
  const ticks = make('span', 'ticks');
  bar.append(make('span', 'behind'), make('span', 'ahead'), ticks, make('span', 'mark'));
  const numbers = make('p', 'numbers');
  const wait = make('div', 'wait');
  const waitText = make('p');
  const link = make('button', 'invite');
  link.type = 'button';
  link.addEventListener('click', () => invite(link, productName));
  const refresh = make('button', 'invite refresh');
  refresh.type = 'button';
  refresh.hidden = true;
  refresh.addEventListener('click', () => onRefresh?.());
  const early = make('button', 'inline');
  early.type = 'button';
  early.addEventListener('click', () => onEarly?.());
  const peeking = make('span', 'peek');
  wait.append(waitText, refresh, link);
  const cursor = make('span', 'cursor');
  const cursorScore = make('span', 'cursor-score');
  const cursorShare = make('span', 'cursor-share');
  const spoken = make('span', 'spoken');
  spoken.setAttribute('aria-live', 'polite');

  const graph = make('div', 'graph');
  graph.dataset.waiting = '';
  graph.append(plot, bar, numbers, wait, cursor, cursorScore, cursorShare, spoken);
  return {
    graph, plot, clip, behind, ahead, stroke, line, tryLines, you, rank, tryTags, bar, ticks, numbers,
    waitText, link, refresh, early, peeking, cursor, cursorScore, cursorShare, spoken,
  };
}

function drawer(p: Parts, s: State) {
  let ys: number[] = Array(MAX_TOTAL / WIDTH).fill(0);
  let at = 0.5;
  let frame = 0;
  let settling: (() => void)[] = [];

  const draw = () => {
    const top = outline(ys);
    p.behind.setAttribute('d', `${top} Z`);
    p.ahead.setAttribute('d', `${top} Z`);
    p.stroke.setAttribute('d', top);
    const t = Math.min(1, Math.max(0, at));
    const x = String(t * W);
    p.clip.behind.setAttribute('x', '0');
    p.clip.behind.setAttribute('width', x);
    p.clip.ahead.setAttribute('x', x);
    p.clip.ahead.setAttribute('width', String(W - t * W));
    p.line.setAttribute('x1', x);
    p.line.setAttribute('x2', x);
    p.you.style.left = `${100 * t}%`;
    p.you.style.transform = `translateX(${-100 * (t < 0.15 ? t / 0.3 : t > 0.85 ? 1 - (1 - t) / 0.3 : 0.5)}%)`;
    p.you.dataset.edge = edgeOf(t);
    if (s.mine) s.mine.textContent = String(Math.round(t * MAX_TOTAL));
    p.rank.style.left = `${100 * t}%`;
    p.rank.dataset.edge = edgeOf(t);
    p.bar.style.setProperty('--at', `${100 * t}%`);
  };

  const settle = () => {
    const calls = settling;
    settling = [];
    for (const call of calls) call();
  };

  const morph = (toYs: number[], toAt: number, duration = 700, curve = ease, done?: () => void) => {
    cancelAnimationFrame(frame);
    if (done) settling.push(done);
    if (still()) {
      ys = toYs;
      at = toAt;
      draw();
      settle();
      return;
    }
    const fromYs = ys.slice();
    const fromAt = at;
    const start = performance.now();
    const tick = (now: number) => {
      const t = curve(Math.min(1, Math.max(0, (now - start) / duration)));
      ys = fromYs.map((v, i) => v + (toYs[i] - v) * t);
      at = fromAt + (toAt - fromAt) * t;
      draw();
      if (t < 1) frame = requestAnimationFrame(tick);
      else settle();
    };
    frame = requestAnimationFrame(tick);
  };

  return { draw, morph, rewind: () => { at = 0; } };
}

function reader(p: Parts, s: State) {
  const { graph, cursor, cursorScore, cursorShare, spoken } = p;

  const readAt = (score: number, exact?: boolean): Point => {
    const crowd = s.crowd!;
    const mine = crowd.you.total;
    const near = (a: number, b: number) => Math.abs(a - b) / MAX_TOTAL * graph.clientWidth < SNAP;
    if (near(score, mine)) return { score: mine, mine: true };
    const attempt = s.tries.findIndex((t) => near(score, t));
    if (attempt >= 0) return { score: s.tries[attempt], attempt: attempt + 2 };
    const rest = others(crowd);
    if (rest?.length && !exact) {
      const closest = rest.reduce((a, b) => (Math.abs(b - score) < Math.abs(a - score) ? b : a));
      if (near(score, closest)) return { score: closest, someone: true };
    }
    return { score };
  };

  const show = ({ score, mine, someone, attempt }: Point): string => {
    const crowd = s.crowd!;
    const t = score / MAX_TOTAL;
    const share = mine
      ? beatenText(crowd)
      : belowText(countBelow(crowd, score), crowd.players - (someone || attempt ? 1 : 0));
    const who = scorePrefix({ mine, attempt });
    graph.dataset.hover = mine ? 'you' : '';
    for (const node of [cursor, cursorScore, cursorShare]) {
      node.style.left = `${100 * t}%`;
      node.dataset.edge = edgeOf(t);
    }
    cursorScore.textContent = `${who}${score}`;
    cursorShare.textContent = share;
    const covered = (node: Element) => {
      const a = node.getBoundingClientRect();
      return [cursorScore, cursorShare].some((tag) => {
        const b = tag.getBoundingClientRect();
        return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      });
    };
    for (const node of [p.you, ...p.numbers.children, ...p.tryTags.children]) node.classList.toggle('faded', covered(node));
    return sv.chart.spokenScore(who, score, share);
  };

  const hide = () => {
    delete graph.dataset.hover;
    for (const node of graph.querySelectorAll('.faded')) node.classList.remove('faded');
  };

  const pointer = (event: PointerEvent) => {
    if (!s.crowd || s.paused) return;
    const rect = p.plot.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    show(readAt(Math.round(t * MAX_TOTAL)));
  };
  graph.addEventListener('pointermove', pointer);
  graph.addEventListener('pointerdown', pointer);
  graph.addEventListener('pointerleave', () => { if (s.focus === null) hide(); });

  graph.addEventListener('keydown', (event) => {
    if (!s.crowd || s.paused) return;
    if (event.key === 'Escape') { s.focus = null; hide(); return; }
    if (event.key === 'Home') s.focus = 0;
    else if (event.key === 'End') s.focus = MAX_TOTAL;
    else if (KEYS[event.key]) s.focus = Math.min(MAX_TOTAL, Math.max(0, (s.focus ?? s.crowd.you.total) + KEYS[event.key]));
    else return;
    event.preventDefault();
    spoken.textContent = show(readAt(s.focus, true));
  });
  graph.addEventListener('focus', () => {
    if (!s.crowd || s.paused) return;
    s.focus = s.crowd.you.total;
    spoken.textContent = show({ score: s.focus, mine: true });
  });
  graph.addEventListener('blur', () => { s.focus = null; hide(); });

  return hide;
}

function placeTries(p: Parts, tries: number[], mine: number): void {
  const x = (t: number) => (t / MAX_TOTAL) * W;
  const apart = (t: number) => (Math.abs(t - mine) / MAX_TOTAL) * p.graph.clientWidth > 48;
  p.tryLines.replaceChildren(...tries.map((t) => svg('line', { class: 'try', x1: x(t), x2: x(t), y1: 0, y2: H, 'vector-effect': 'non-scaling-stroke' })));
  p.tryTags.replaceChildren(...tries.map((t, i) => {
    const tag = make('span', 'try', sv.chart.tryLabel(i + 2));
    tag.style.left = `${(100 * t) / MAX_TOTAL}%`;
    tag.dataset.edge = edgeOf(t / MAX_TOTAL);
    tag.hidden = !apart(t);
    return tag;
  }));
}

export function chart({ productName, onRefresh, onEarly }: Hooks) {
  const p = build({ productName, onRefresh, onEarly });
  const s: State = { crowd: null, paused: null, waitingFor: null, tries: [], focus: null, mine: null, ranked: false };
  const { draw, morph, rewind } = drawer(p, s);
  const hide = reader(p, s);
  const { graph } = p;

  const describe = (c: Crowd): string => chartDescription(c, s.tries);

  const say = () => {
    const stop = s.paused ? pausedText(s.paused) : null;
    const words = s.waitingFor ? waiting(s.waitingFor.players, { recent: s.waitingFor.recent, paused: Boolean(s.paused) }, productName) : null;
    const peek = words?.early && onEarly ? words.early : null;
    if (peek) {
      p.early.textContent = peek.link;
      p.peeking.replaceChildren(p.early, peek.after);
    }
    p.waitText.replaceChildren(
      words?.text ?? '',
      ...(peek ? [p.peeking] : []),
      stop ? `${words ? '\n' : ''}${stop.text}` : '',
    );
    p.refresh.hidden = !stop;
    if (stop) p.refresh.textContent = stop.button;
    p.link.hidden = !words;
    if (words && !('done' in p.link.dataset)) p.link.textContent = sv.chart.invite(words.invite);
    if (s.paused) graph.dataset.paused = '';
    else delete graph.dataset.paused;
    if (s.crowd) graph.setAttribute('aria-label', s.paused ? p.waitText.textContent! : describe(s.crowd));
  };

  const update = (next: Crowd, { recent = 0, tries = [], ready = shown(next.players), settled }: Live = {}) => {
    s.tries = tries;
    s.crowd = ready ? next : null;
    s.waitingFor = ready ? null : { players: next.players, recent };
    say();
    if (!ready) {
      graph.dataset.waiting = '';
      graph.removeAttribute('tabindex');
      graph.removeAttribute('role');
      graph.removeAttribute('aria-label');
      hide();
      morph(columns(next, WIDTH, true), next.you.total / MAX_TOTAL);
      return;
    }
    delete graph.dataset.waiting;
    graph.tabIndex = 0;
    graph.setAttribute('role', 'group');
    graph.setAttribute('aria-label', describe(next));
    s.mine = make('span', 'mine', String(next.you.total));
    p.you.replaceChildren(make('span', 'who', sv.chart.you), make('span', 'sep', ', '), s.mine);
    placeTries(p, s.tries, next.you.total);
    p.rank.textContent = rankLabel(next);
    p.ticks.replaceChildren(...(others(next) ?? []).map((t) => {
      const tick = make('span', 'tick');
      tick.style.left = `${(100 * t) / MAX_TOTAL}%`;
      return tick;
    }));
    const extra = aside(next);
    p.numbers.replaceChildren(make('span', 'beaten', sv.chart.betterThan(beatenText(next))));
    if (extra) p.numbers.append(make('span', 'sep', '·'), make('span', 'aside', extra));
    const first = !s.ranked;
    s.ranked = true;
    if (first) rewind();
    morph(columns(next, WIDTH), next.you.total / MAX_TOTAL, first ? 1600 : undefined, first ? glide : undefined, settled);
  };

  const pause = (time: Date | null) => {
    s.paused = time;
    if (s.paused) hide();
    say();
  };

  draw();
  return { node: graph, update, pause, ready: () => s.crowd !== null };
}

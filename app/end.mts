import { booted } from './boot.mts';
import { recentOthers, summarize, unlockedText, unlocks } from './crowd.mts';
import { crowdCard } from './crowd-view.ts';
import { BAND_COLORS, PRACTICE, SET_SIZE, band, issue, setId, verdict } from './daily.mts';
import { el, hide, reveal } from './dom.mts';
import { offerInstall } from './install.mts';
import { clear, frameItems, glowScored, pickScored, showScored } from './map.ts';
import { MAX_SCORE } from './questions.mts';
import { showInfo } from './reveal.mts';
import { maker, makerName, round, save, scores, sum } from './round.mts';
import type { Played, Practice } from './round.mts';
import { carry, played } from './saved.mts';
import { follow, ownResult } from './sent.mts';
import type { Following } from './sent.mts';
import { reportLink } from './share.mts';
import { readJson, storageKeys, writeJson } from './storage.mts';
import { sv } from './text/sv.mts';
import type { DayNumbers } from '../types/game.ts';


const FULL = SET_SIZE * MAX_SCORE;
const PATIENCE = 1500;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wide = matchMedia('(min-width: 760px)');
const counting = new WeakMap<HTMLElement, number>();
let cheering = false;
let scoreCounted = false;
let chartSettled = false;
let stopConfetti = (): void => {};
let card: ReturnType<typeof crowdCard> | null = null;
let following: Following | null = null;
let comparing = 0;

export const full = (): boolean => sum(scores()) === FULL;

export function leave(): void {
  following?.stop();
  following = null;
  comparing += 1;
  cancelAnimationFrame(counting.get(el('endscore'))!);
  cheering = false;
  scoreCounted = false;
  chartSettled = false;
  stopConfetti();
}

function countUp(node: HTMLElement, total: number, done?: () => void): void {
  cancelAnimationFrame(counting.get(node)!);
  if (reducedMotion) { node.textContent = String(total); done?.(); return; }
  const startAt = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - startAt) / 900);
    node.textContent = String(Math.round(total * (1 - (1 - t) ** 3)));
    if (t < 1) counting.set(node, requestAnimationFrame(step));
    else done?.();
  };
  counting.set(node, requestAnimationFrame(step));
}

function cheer(): void {
  const crowd = el('end').dataset.crowd;
  const chart = crowd === 'shown' && card?.ready();
  const shown = chart ? chartSettled : scoreCounted && crowd !== 'asking';
  if (!cheering || !shown || round.phase !== 'end' || 'mapview' in document.body.dataset) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  cheering = false;
  const turn = comparing;
  try {
    const css = getComputedStyle(document.documentElement);
    const colors = [...Object.values(BAND_COLORS), ...['--accent', '--ink'].map((name) => css.getPropertyValue(name).trim())].filter(Boolean);
    import('./confetti.ts')
      .then(({ confetti }) => {
        if (turn !== comparing || round.phase !== 'end') return;
        if ('mapview' in document.body.dataset) cheering = true;
        else stopConfetti = confetti(colors);
      })
      .catch((err) => console.error('Konfetti', err));
  } catch (err) {
    console.error('Konfetti', err);
  }
}

function countScore(total: number): void {
  scoreCounted = false;
  countUp(el('endscore'), total, () => {
    scoreCounted = true;
    cheer();
  });
}

function unlock(why: ReturnType<typeof unlocks>, streak?: number): void {
  const { builder } = storageKeys(round.city!);
  if (!why || readJson(builder)?.day === round.key) return;
  writeJson(builder, { why, day: round.key, ...(why === 'streak' && { streak }) });
  renderBuilder();
}

function renderBuilder(): void {
  const got = readJson(storageKeys(round.city!).builder);
  const today = !round.practicing && got?.day === round.key;
  el('builder').hidden = !today;
  el('builderwhy').textContent = today ? unlockedText(got.why, got.streak) : '';
}

async function compare(): Promise<void> {
  hide('crowd');
  following?.stop();
  following = null;
  chartSettled = false;
  const turn = ++comparing;
  const end = el('end');
  delete end.dataset.crowd;
  if (round.practicing) return;
  const { key, set } = round;
  const mine = scores();
  end.dataset.crowd = 'asking';
  const slow = setTimeout(() => {
    if (end.dataset.crowd !== 'asking' || turn !== comparing) return;
    end.dataset.crowd = 'slow';
    countScore(sum(mine));
  }, PATIENCE);
  try {
    const reply = await ownResult(round.city!, key, setId(set), mine);
    await booted;
    if (!reply || turn !== comparing || round.phase !== 'end' || round.practicing) return;
    const { you, day, poll } = reply;
    card ??= crowdCard({
      productName: round.city!.productName,
      onPractise: () => { if (el('kinds').hidden) toggleKinds(); el('kinds').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); },
      onRefresh: () => following?.restart(),
    });
    const shownCard = card;
    el('crowd').replaceChildren(shownCard.node);
    const names = set.map((q) => q.target.name);
    const tries = played(readJson(storageKeys(round.city!).save), key, set).slice(1);
    const settled = () => {
      if (turn !== comparing) return;
      chartSettled = true;
      cheer();
    };
    const show = (d: DayNumbers) => {
      const crowd = summarize(d, you);
      unlock(unlocks({ total: you.total, streak: you.streak, crowd }), you.streak);
      shownCard.update(crowd, names, { recent: recentOthers(d, you, Date.now()), tries, settled });
    };
    reveal('crowd');
    show(day);
    end.dataset.crowd = 'shown';
    cheer();
    if (poll) following = follow(poll, day, show, shownCard);
  } catch {} finally {
    clearTimeout(slow);
    if (turn === comparing && end.dataset.crowd === 'asking') countScore(sum(mine));
    if (turn === comparing && ['asking', 'slow'].includes(end.dataset.crowd!)) delete end.dataset.crowd;
  }
}

export function renderKinds(practise: (kind: Practice) => void): void {
  const list = el('kinds');
  for (const kind of PRACTICE) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = kind.label;
    b.addEventListener('click', () => practise(kind));
    list.append(b);
  }
}

function toggleKinds(): void {
  const open = el('kinds').hidden;
  el('kinds').hidden = !open;
  el('practise').setAttribute('aria-expanded', String(open));
}

const targets = (): Played['q']['target'][] => round.results.map((r) => r.q.target);

function spreadOut(): void {
  showScored(round.results.map(({ q, result }) => ({ item: q.target, color: BAND_COLORS[band(result.score)] })));
  requestAnimationFrame(() => frameItems(targets(), 300));
}

function markSquare(r: Played | null): void {
  glowScored(r?.q.target.name);
  [...el('endsquares').children].forEach((b, i) => b.toggleAttribute('aria-current', round.results[i] === r));
}

function pickSquare(r: Played): void {
  showInfo(r.q.target, r);
  markSquare(r);
  requestAnimationFrame(() => frameItems([r.q.target], 400));
}

function renderSquares(): void {
  el('endsquares').replaceChildren(...round.results.map((r) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sq';
    b.dataset.band = band(r.result.score);
    b.setAttribute('aria-label', sv.resultScreen.squareLabel(r.q.target.name, r.result.score));
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') pickSquare(r); });
    b.addEventListener('click', () => {
      if (!wide.matches && !('mapview' in document.body.dataset)) toggleMapView();
      pickSquare(r);
    });
    return b;
  }));
}

export function closePlace(): void {
  hide('info');
  markSquare(null);
}

export function pickAt(point: { x: number, y: number }): void {
  const name = pickScored(point);
  const r = round.results.find((x) => x.q.target.name === name);
  if (!r) { closePlace(); return; }
  showInfo(r.q.target, r);
  markSquare(r);
  requestAnimationFrame(() => frameItems(targets(), 300));
}

function toggleMapView(): void {
  const on = !('mapview' in document.body.dataset);
  if (on) document.body.dataset.mapview = '';
  else delete document.body.dataset.mapview;
  if (on) stopConfetti();
  else cheer();
  el('endmap').textContent = sv.resultScreen.mapToggle(on);
  closePlace();
  requestAnimationFrame(() => frameItems(targets(), 300));
}

export function finish(cheers = false): void {
  const { key, set, results, practicing } = round;
  cheering = cheers;
  round.phase = 'end';
  save(true);
  clear();
  hide('question', 'result', 'info', 'choices');
  delete document.body.dataset.answered;
  document.body.dataset.ended = '';
  const total = sum(scores());
  const max = set.length * MAX_SCORE;
  el('enddate').textContent = practicing
    ? sv.resultScreen.practiceHeader(practicing.label)
    : sv.resultScreen.dailyHeader(new Date(), issue(round.city!, key));
  el('sharecard').hidden = Boolean(practicing);
  el('practise').setAttribute('aria-expanded', String(Boolean(practicing)));
  el('kinds').hidden = !practicing;
  el('endmax').textContent = sv.resultScreen.maximumScore(max);
  el('endverdict').textContent = verdict(total, max, !practicing);
  el('endby').hidden = !maker();
  if (maker()) el('endby').textContent = sv.resultScreen.makerAttribution(maker()!.title, makerName());
  if (!practicing) unlock(unlocks({ total }));
  renderBuilder();
  renderSquares();
  const city = round.city!;
  el('elsewhere').hidden = Boolean(practicing) || location.hostname === city.domain;
  el<HTMLAnchorElement>('elsewherelink').href = `https://${city.domain}/#runda=${carry({ key, set, results })}`;
  el('sharenative').hidden = !navigator.share;
  el<HTMLAnchorElement>('report').href = reportLink(city.repository, key, navigator.userAgent);
  el('again').textContent = sv.resultScreen.replayButton(Boolean(practicing));
  offerInstall(city.productName);
  compare();
  countScore(total);

  reveal('end');
  el('end').scrollTop = 0;
  spreadOut();
  el(practicing ? 'again' : 'share').focus({ preventScroll: true });
}

el('practise').addEventListener('click', toggleKinds);
el('infoclose').addEventListener('click', closePlace);
el('endmap').addEventListener('click', toggleMapView);

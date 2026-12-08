import { answered, archive, fail, header, loaded, map, progress, started } from './boot.mts';
import { band, dailySet, guestDay, practiceSet } from './daily.mts';
import { el, hide, reveal } from './dom.mts';
import { closePlace, finish, full, leave, pickAt, renderKinds } from './end.mts';
import { applyPalette, clear, clearPin, frameHome, frameItems, hideLabels, pickScored, pinAt, placePin, setupLayers, show, showScored } from './map.ts';
import { MAX_SCORE } from './questions.mts';
import { revealChoice, revealPoint, showInfo } from './reveal.mts';
import { arrived, current, greeted, greetedNow, maker, makerName, round, save, setKey, typeOf } from './round.mts';
import type { Played, Practice } from './round.mts';
import { recall } from './saved.mts';
import { forget, storageKeys } from './storage.mts';
import { sv } from './text/sv.mts';
import { namedLines, streetNear, tileAt } from './tiles.mts';
import { bootstrapCityIdentity, validateRuntimeCity } from './city.mts';
import type { Item, Option, Position, Question } from '../types/game.ts';

const HOLD = 400;
const HOLD_QUIET = 200;
const HOLD_SLOP = 8;
const PIN_HINT = sv.gameFlow.pinHint(matchMedia('(pointer: coarse)').matches);
const PIN_HEIGHT = 42;
const PIN_ROOM = 12;
let aimed = false;
let holding: { ring: SVGElement, start: [number, number], timer: ReturnType<typeof setTimeout> } | null = null;

const pointing = (): boolean => round.phase === 'asking' && typeOf(current()).input === 'map';

function renderDots(): void {
  const dots = el('dots');
  dots.replaceChildren();
  round.set.forEach((_, i) => {
    const li = document.createElement('li');
    if (round.results[i]) li.dataset.band = band(round.results[i].result.score);
    if (i === round.index && round.phase !== 'end') li.dataset.current = '';
    dots.append(li);
  });
  dots.setAttribute('aria-label', sv.gameFlow.questionProgress(round.index + 1, round.set.length));
}

function start(): void {
  setKey();
  round.practicing = null;
  play(dailySet(round.city!, round.items, round.key, round.decoys, round.made));
}

function resume(): void {
  setKey();
  round.practicing = null;
  const questions = dailySet(round.city!, round.items, round.key, round.decoys, round.made);
  const before = recall(arrived(questions), round.key, questions);
  if (!before.length) forget(storageKeys(round.city!).save);
  try {
    play(questions, before);
  } catch (err) {
    console.error(err);
    forget(storageKeys(round.city!).save);
    play(questions);
  }
}

function practise(kind: Practice): void {
  setKey();
  round.practicing = kind;
  const { city, items, key, decoys, made } = round;
  play(practiceSet(city!, items, { key, category: kind.id, seed: Math.floor(Math.random() * 2 ** 32), decoys, made }));
}

function play(questions: Question[], before: Played[] = []): void {
  leave();
  round.set = questions;
  round.results = before;
  round.index = before.length;
  hide('end', 'result', 'info', 'guest', 'start');
  delete document.body.dataset.ended;
  delete document.body.dataset.mapview;
  el('endmap').textContent = sv.gameFlow.showOnMap;
  hideLabels();
  showScored([]);
  if (round.index === round.set.length) finish();
  else if (!round.index && maker() && !greeted()) greet();
  else ask();
}

function greet(): void {
  round.phase = 'greeting';
  clear();
  hide('question', 'choices', 'guess');
  delete document.body.dataset.answered;
  delete document.body.dataset.pointing;
  hint(false);
  el('guestday').textContent = guestDay(round.key);
  el('guestby').textContent = makerName();
  el('guestwhat').textContent = sv.gameFlow.guestDescription(maker()!.title);
  reveal('guest', 'start');
  el('begin').focus({ preventScroll: true });
  requestAnimationFrame(() => frameHome(round.today));
}

function begin(): void {
  hide('guest', 'start');
  ask();
}

function ask(): void {
  const q = current();
  const type = typeOf(q);
  const { title, detail } = type.prompt(q);
  round.phase = 'asking';
  if (maker()) greetedNow();
  clear();
  renderDots();
  el('detail').textContent = detail ?? '';
  el('prompt').textContent = title;
  hide('result', 'info', 'guess');
  delete document.body.dataset.answered;
  reveal('question');
  if (type.input === 'map') document.body.dataset.pointing = '';
  else delete document.body.dataset.pointing;
  stopHold();
  delete el('result').dataset.still;
  hint(type.input === 'map' && round.index === 0);
  if (type.input === 'map' && aimed) map.getCanvas().focus({ preventScroll: true });

  const choices = el('choices');
  choices.replaceChildren();
  if (type.input === 'choice') {
    q.options!.forEach((option, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = option[0].toUpperCase() + option.slice(1);
      b.setAttribute('aria-keyshortcuts', String(i + 1));
      b.addEventListener('click', (e) => answer(option, e.detail === 0));
      choices.append(b);
    });
    choices.dataset.count = String(q.options!.length);
    reveal('choices');
  } else {
    hide('choices');
  }

  show(type.showing(q).map(({ item, named, role = 'context' }) => ({ item, named, role })));
  const view = type.view(q);
  requestAnimationFrame(() => {
    if (pinAt()) return;
    if (view === 'home') frameHome(round.today);
    else frameItems(view.items, view.context);
  });
}

async function clickedStreet(tap: Position): Promise<Item | Option | null> {
  const cos = Math.cos((tap[1] * Math.PI) / 180);
  const reach = (12 * 40075016.686 * cos) / (512 * 2 ** map.getZoom());
  const tiles = new Map<string, ReturnType<typeof tileAt>>();
  for (const [dx, dy] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    const tile = tileAt([tap[0] + (dx * reach) / (111320 * cos), tap[1] + (dy * reach) / 111320], header.maxZoom);
    tiles.set(`${tile.x}/${tile.y}`, tile);
  }
  const lines = [];
  for (const tile of tiles.values()) {
    const found = await archive.getZxy(tile.z, tile.x, tile.y).catch(() => null);
    if (found) lines.push(...namedLines(new Uint8Array(found.data), tile, 'transportation_name'));
  }
  const street = streetNear(lines, tap, reach);
  const known = street && round.byName.get(street.name);
  return street && (known?.kind === 'street' ? known : street);
}

function hint(on: boolean): void {
  el('pinhint').textContent = PIN_HINT;
  if (on) document.body.dataset.hinting = '';
  else delete document.body.dataset.hinting;
}

function keepClear(): void {
  const spot = pinAt();
  if (!spot) return;
  const { y } = map.project(spot);
  const question = el('question');
  const top = question.offsetTop + question.offsetHeight + PIN_HEIGHT + PIN_ROOM;
  const bottom = el('guess').offsetTop - PIN_ROOM;
  const shift = y > bottom ? y - bottom : y < top ? y - top : 0;
  if (shift) map.panBy([0, shift], { duration: 250 });
}

function place(at: Position): void {
  map.stop();
  placePin(at, keepClear);
  hint(false);
  reveal('guess');
  keepClear();
}

function unplace(): void {
  clearPin();
  hint(round.phase === 'asking' && round.index === 0);
  hide('guess');
}

function stopHold(): void {
  if (!holding) return;
  clearTimeout(holding.timer);
  holding.ring.remove();
  holding = null;
}

function startHold(e: PointerEvent): void {
  stopHold();
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ring.setAttribute('class', 'hold');
  ring.setAttribute('viewBox', '0 0 64 64');
  ring.setAttribute('aria-hidden', 'true');
  ring.style.cssText = `left: ${e.clientX}px; top: ${e.clientY}px; --quiet: ${HOLD_QUIET}ms; --fill: ${HOLD - HOLD_QUIET}ms`;
  ring.innerHTML = '<circle cx="32" cy="32" r="22" pathLength="100"/>';
  document.body.append(ring);
  const box = map.getContainer().getBoundingClientRect();
  const point = [e.clientX - box.left, e.clientY - box.top];
  holding = {
    ring,
    start: [e.clientX, e.clientY],
    timer: setTimeout(() => {
      const { lng, lat } = map.unproject(point);
      stopHold();
      answer([lng, lat]);
    }, HOLD),
  };
}

async function answer(value: Position | string, keyed = false): Promise<void> {
  if (round.phase !== 'asking') return;
  round.phase = 'grading';
  stopHold();
  if (!el('guess').hidden) el('result').dataset.still = '';
  clearPin();
  hint(false);
  hide('guess');
  answered();
  aimed = keyed;
  delete document.body.dataset.pointing;
  const q = current();
  const type = typeOf(q);
  const street = type.input === 'map' && q.target.kind === 'street' ? await clickedStreet(value as Position).catch(() => undefined) : undefined;
  const result = type.grade(q, value, round.today, street);
  round.results.push({ q, result });
  save(false);
  round.phase = 'answered';
  navigator.vibrate?.(result.score === MAX_SCORE ? 15 : [10, 60, 10]);

  el('points').textContent = `${result.score}`;
  el('points').dataset.band = band(result.score);

  if (type.input === 'map') revealPoint(q, result);
  else revealChoice(q, result);

  renderDots();
  hide('choices');
  showInfo(q.target);
  reveal('result');
  el('next').textContent = sv.gameFlow.nextButton(round.index + 1 < round.set.length, Boolean(round.practicing));
  el('next').focus({ preventScroll: true });
}

function next(): void {
  if (round.phase !== 'answered') return;
  round.index += 1;
  if (round.index < round.set.length) ask();
  else finish(full());
}

map.on('click', (e: any) => {
  if (pointing()) place([e.lngLat.lng, e.lngLat.lat]);
  else if (round.phase === 'end') pickAt(e.point);
});

const surface: HTMLElement = map.getCanvasContainer();
surface.addEventListener('pointerdown', (e) => {
  if (!pointing() || !e.isPrimary || (e.target as Element).closest('.pin')) return;
  startHold(e);
});
surface.addEventListener('pointermove', (e) => {
  if (holding && Math.hypot(e.clientX - holding.start[0], e.clientY - holding.start[1]) > HOLD_SLOP) stopHold();
});
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, stopHold);
surface.addEventListener('touchstart', (e) => { if (e.touches.length > 1) stopHold(); }, { passive: true });
map.on('movestart', (e: any) => { if (e.originalEvent) stopHold(); });

map.on('mousemove', (e: any) => {
  if (round.phase !== 'end') return;
  map.getCanvas().style.cursor = pickScored(e.point) ? 'pointer' : '';
});

el('next').addEventListener('click', next);
el('begin').addEventListener('click', begin);
el('guessbutton').addEventListener('click', () => answer(pinAt()!));
el('unpin').addEventListener('click', unplace);
el('again').addEventListener('click', start);
el('maptipbutton').addEventListener('click', (e) => {
  const button = e.currentTarget as HTMLElement;
  const open = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(open));
});

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const { phase } = round;
  if (phase === 'asking' && 'pointing' in document.body.dataset && document.activeElement === map.getCanvas() && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    const canvas = map.getCanvas();
    const { lng, lat } = map.unproject([canvas.clientWidth / 2, canvas.clientHeight / 2]);
    answer(pinAt() ?? [lng, lat], true);
  } else if (phase === 'asking' && /^[1-9]$/.test(e.key)) {
    const button = el('choices').children[Number(e.key) - 1] as HTMLElement | undefined;
    if (button && !el('choices').hidden) { e.preventDefault(); button.click(); }
  } else if (phase === 'answered' && e.key === 'Enter' && document.activeElement !== el('next')) {
    e.preventDefault();
    next();
  } else if (phase === 'end' && e.key === 'Escape') {
    closePlace();
  }
});

loaded.then(async () => {
  try {
    applyPalette(map);
    const quiz = await fetch('/data/quiz.json').then((r) => r.json());
    const city = validateRuntimeCity(quiz.city);
    const bootstrap = bootstrapCityIdentity();
    if (bootstrap.id !== city.id || bootstrap.storageNamespace !== city.storageNamespace) throw new Error('Sidans stadsidentitet stämmer inte med frågorna');
    round.city = city;
    round.items = quiz.items;
    round.decoys = quiz.decoys ?? [];
    round.made = quiz.made;
    setupLayers(map);
    progress(1);
    renderKinds(practise);
    resume();
    started();
  } catch (err) {
    round.city = undefined;
    fail(sv.gameFlow.questionsLoadFailed, err);
  }
});

import { band } from './daily.mts';
import { el, reveal } from './dom.mts';
import { frameReveal, show, showTap } from './map.ts';
import { MAX_SCORE, answerOf, formatDistance, readMore, several } from './questions.mts';
import { round, typeOf } from './round.mts';
import { sv } from './text/sv.mts';
import type { Played } from './round.mts';
import type { Geometry, Item, Option, Question, Region, Result } from '../types/game.ts';

type Mark = { item: Item | Option | Region, role: string, named: boolean };

function outcome({ q, result }: Played): string {
  const input = typeOf(q).input;
  const right = result.score === MAX_SCORE;
  const answer = input === 'map' ? right ? '' : formatDistance(result.distance!) : result.choice!;
  return sv.mapReveal.infoOutcome(input, right, answer);
}

export function showInfo(item: Item & { photos?: { src: string, source: string, author: string, licence: string }[] }, played?: Played): void {
  el('infolabel').textContent = item.label;
  el('infoname').textContent = item.name;
  el('infoabout').textContent = item.about ?? '';
  el('infoscore').hidden = !played;
  if (played) {
    const pill = el('infopoints');
    pill.textContent = String(played.result.score);
    pill.dataset.band = band(played.result.score);
    el('infooutcome').textContent = outcome(played);
  }
  const more = readMore(item, round.city!.cityName);
  el('infosource').hidden = !more;
  if (more) {
    el('infosource').textContent = more.text;
    el<HTMLAnchorElement>('infosource').href = more.href;
  }
  const [lng, lat] = item.streetview ?? item.point;
  el<HTMLAnchorElement>('infostreet').href = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`;

  const figure = el('infophoto');
  figure.replaceChildren();
  const photo = item.photos?.[0];
  if (photo) {
    const img = document.createElement('img');
    img.src = photo.src;
    img.alt = item.name;
    img.loading = 'lazy';
    const credit = document.createElement('figcaption');
    const link = document.createElement('a');
    link.href = photo.source;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = sv.mapReveal.photoCredit(photo.author, photo.licence);
    credit.append(link);
    figure.append(img, credit);
  }
  figure.hidden = !photo;
  document.body.dataset.answered = '';
  reveal('info');
}

export function revealPoint(q: Question, result: Result): void {
  const marks: Mark[] = q.region ? [{ item: q.region, role: 'context', named: true }] : [];
  marks.push({ item: { ...q.target, geometry: answerOf(q) }, role: 'answer', named: true });
  if (result.hit) marks.push({ item: result.hit, role: 'hit', named: true });
  show(marks);
  showTap(result.tap!, result.near);
  const right = result.score === MAX_SCORE;
  el('verdict').textContent = sv.mapReveal.pointVerdict(right, right ? '' : formatDistance(result.distance!));
  el('explain').textContent = result.hit
    ? sv.mapReveal.hitExplanation(result.hit.name)
    : several(q.target)
      ? sv.mapReveal.branchSummary(q.target.name, answerOf(q).coordinates.length, q.region?.name ?? round.city!.cityName, result.outside ? q.region!.name : undefined)
      : '';
  const shown: Geometry[] = q.region ? [q.region.geometry] : several(q.target) ? [] : [q.target.geometry];
  requestAnimationFrame(() => frameReveal(shown, several(q.target) ? [result.tap!, result.near!] : [result.tap!]));
}

export function revealChoice(q: Question, result: Result): void {
  const right = result.score === MAX_SCORE;
  el('verdict').textContent = sv.choiceReveal.verdict(right, result.score);
  const marks: Mark[] = [];
  const add = (item: Mark['item'] | undefined, role: string) => { if (item) marks.push({ item, role, named: true }); };
  const { byName } = round;

  if (q.type === 'identify') {
    add(q.target, 'answer');
    if (!right) add(byName.get(result.choice!) ?? q.decoys?.find((it) => it.name === result.choice), 'hit');
    el('explain').textContent = sv.choiceReveal.identifyExplanation(right, q.target.name, result.choice!);
  } else if (q.type === 'route') {
    add(q.from, 'context');
    add(q.to, 'context');
    add(q.target, 'answer');
    if (!right) add(byName.get(result.choice!), 'hit');
    if (right) {
      el('explain').textContent = sv.choiceReveal.routeExplanation(q.target.name, q.from!.name, q.to!.name);
    } else {
      el('explain').textContent = sv.choiceReveal.identifyExplanation(false, q.target.name, result.choice!);
    }
  } else if (q.type === 'neighbour') {
    add(q.from, 'context');
    add(q.target, 'answer');
    let side;
    if (!right) {
      add(byName.get(result.choice!), 'hit');
      side = Object.entries(q.from!.beside ?? {}).find(([, n]) => n === result.choice)?.[0];
    }
    el('explain').textContent = sv.choiceReveal.neighbourExplanation(q.target.name, q.from!.name, q.side!, result.choice, side);
  }

  show(marks);
  requestAnimationFrame(() => frameReveal(marks.map((m) => m.item.geometry), []));
}

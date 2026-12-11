import { SET_SIZE, isQuestionType } from '../../../src/app/game-contract.mts';
import { DATE, curatedOf } from './places.mts';
import type { Item, Kind, Made, Slot } from '../../../src/types/game.ts';
import type { Core, Days, Pending, PlaceEntry, Places } from '../../../src/types/data.ts';
import type { Fail } from './inputs.mts';

type ByName = Map<string, Item>;
type Credit = { by: string | null, title: string | null, sent: unknown };

const CORE_KIND: Record<string, Kind> = { areas: 'area', streets: 'street', bridges: 'bridge', landmarks: 'landmark' };
const BY_MOST = 80;
const TITLE_MOST = 60;
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

export function coreNames(coreDoc: Core, byName: ByName, fail: Fail): Set<string> {
  const core = new Set<string>();
  for (const [section, names] of Object.entries(coreDoc.core)) {
    const kind = CORE_KIND[section];
    if (!kind) { fail(`core.json: unknown section ${section}`); continue; }
    for (const name of names) {
      const it = byName.get(name);
      if (!it) { fail(`core.json: ${name} is not in the data`); continue; }
      if (it.kind !== kind) fail(`core.json: ${name} is listed under ${section} but is a ${it.kind}`);
      if (core.has(name)) fail(`core.json: ${name} is listed twice`);
      core.add(name);
    }
  }
  if ((coreDoc as { pending?: unknown }).pending) fail('core.json: pending belongs in learn/pending.json');
  return core;
}

export function checkPending(pendingDoc: Pending, placesDoc: Places, byName: ByName, core: Set<string>, fail: Fail): void {
  const curated = curatedOf(placesDoc);
  const pending = new Set<string>();
  for (const [section, entries] of Object.entries(pendingDoc) as [string, (string | PlaceEntry)[]][]) {
    const kind = CORE_KIND[section];
    if (!kind) { fail(`pending.json: unknown section ${section}`); continue; }
    for (const entry of entries) {
      const name = (section === 'landmarks' ? (entry as PlaceEntry).name : entry) as string;
      if (pending.has(name)) fail(`pending.json: ${name} is listed twice`);
      pending.add(name);
      if (section === 'landmarks' && curated.has(name)) fail(`pending.json: ${name} is already in places.json`);
      const it = byName.get(name);
      if (!it) { fail(`pending.json: ${name} is not in the data`); continue; }
      if (it.kind !== kind) fail(`pending.json: ${name} is listed under ${section} but is a ${it.kind}`);
      if (core.has(name)) fail(`pending.json: ${name} is both in core and pending`);
    }
  }
}

export function joinDates(coreDoc: Core, byName: ByName, core: Set<string>, fail: Fail): void {
  for (const [day, names] of Object.entries(coreDoc.since ?? {})) {
    if (!DATE.test(day)) fail(`core.json: since ${day} is not a date`);
    for (const name of names) {
      if (!core.has(name)) { fail(`core.json: ${name} has a since date but is not in core`); continue; }
      if (byName.get(name)!.since) fail(`core.json: ${name} has two since dates`);
      byName.get(name)!.since = day;
    }
  }
}

function checkCredit(where: string, { by, title, sent }: Credit, sentOn: Map<unknown, string>, fail: Fail): void {
  if (by !== null && (typeof by !== 'string' || !by.trim() || by.length > BY_MOST || UNSEEN.test(by))) fail(`${where} has no usable name to credit`);
  if (title !== null && (typeof title !== 'string' || !title.trim() || title.length > TITLE_MOST || UNSEEN.test(title))) fail(`${where} has no usable title`);
  if (sent !== null && !(Number.isSafeInteger(sent) && (sent as number) > 0)) fail(`${where} has no usable number for the day sent in`);
  else if (sent !== null && sentOn.has(sent)) fail(`${where} is day ${sent} sent in, which is also played on ${sentOn.get(sent)}`);
}

function checkSlots(where: string, day: string, slots: Slot[], byName: ByName, core: Set<string>, fail: Fail): void {
  const seen = new Set<string>();
  for (const { target, type, seed } of slots) {
    const it = byName.get(target);
    if (!core.has(target)) fail(`${where}: ${target} is not in core.json`);
    else if (it!.since && it!.since > day) fail(`${where}: ${target} joins only on ${it!.since}`);
    if (seen.has(target)) fail(`${where}: ${target} is asked twice`);
    seen.add(target);
    if (!isQuestionType(type)) fail(`${where}: ${type} is not a question type`);
    if (!Number.isSafeInteger(seed)) fail(`${where}: ${target} has no seed`);
  }
}

export function madeDays(daysDoc: Days, byName: ByName, core: Set<string>, fail: Fail): Made {
  const made: Made = {};
  const sentOn = new Map<unknown, string>();
  for (const [day, { by = null, title = null, sent = null, slots, ...rest }] of Object.entries(daysDoc.days)) {
    const where = `days.json: ${day}`;
    if (!DATE.test(day)) fail(`${where} is not a date`);
    for (const field of Object.keys(rest)) fail(`${where} has an unknown field ${field}`);
    checkCredit(where, { by, title, sent }, sentOn, fail);
    if (sent !== null) sentOn.set(sent, day);
    if (!Array.isArray(slots) || slots.length !== SET_SIZE) { fail(`${where} needs ${SET_SIZE} questions`); continue; }
    checkSlots(where, day, slots, byName, core, fail);
    made[day] = { by, ...(title && { title }), slots: slots.map(({ target, type, seed }) => ({ target, type, seed })) };
  }
  const askedOn = new Map<string, string>();
  for (const [day, { slots }] of Object.entries(made)) {
    const asked = slots.map((s) => s.target).sort().join('\n');
    if (askedOn.has(asked)) fail(`days.json: ${day} asks what ${askedOn.get(asked)} asks`);
    else askedOn.set(asked, day);
  }
  return made;
}

export function checkWhere(items: Item[], fail: Fail): void {
  for (const it of items) {
    if (!it.point || !Number.isFinite(it.point[0])) fail(`${it.name}: no point`);
    if (!it.geometry) fail(`${it.name}: no geometry`);
  }
}

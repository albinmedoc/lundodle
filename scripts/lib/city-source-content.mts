import { SET_SIZE, isQuestionType } from '../../src/app/game-contract.mts';
import { PLACE_LABEL } from './place-categories.mts';
import { isOsmId } from './osm-id.mts';

type SourceContext = { id: string, read: (relative: string) => unknown };
const DAY_FIELDS = new Set(['by', 'title', 'sent', 'slots']);
const BY_MOST = 80;
const TITLE_MOST = 60;
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

function sourceError(context: SourceContext, relative: string, problem: string): never {
  throw new Error(`prepare: city ${context.id} ${relative} ${problem}`);
}

function sourceDocument(context: SourceContext, relative: string): unknown {
  try {
    return context.read(relative);
  } catch {
    sourceError(context, relative, 'must be readable JSON');
  }
}

function sourceObject(context: SourceContext, relative: string): Record<string, unknown> {
  const value = sourceDocument(context, relative);
  if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, relative, 'must be an object');
  return value as Record<string, unknown>;
}

function sourceMap(context: SourceContext, relative: string, document: Record<string, unknown>, field: string): Record<string, unknown> {
  const value = document[field];
  if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, relative, `${field} must be an object`);
  return value as Record<string, unknown>;
}

function sourceArray(context: SourceContext, relative: string, document: Record<string, unknown>, field: string): unknown[] {
  const value = document[field];
  if (!Array.isArray(value)) sourceError(context, relative, `${field} must be an array`);
  return value;
}

function usableSourceString(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function validSourceDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function sourceStrings(context: SourceContext, relative: string, field: string, values: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (!usableSourceString(value)) sourceError(context, relative, `${field}[${index}] must be a non-empty string`);
    if (seen.has(value)) sourceError(context, relative, `${field} has duplicate name ${value}`);
    seen.add(value);
    out.push(value);
  }
  return out;
}

function sourceNamed(context: SourceContext, relative: string, field: string, values: unknown[], unique = true): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, relative, `${field}[${index}] must be an object`);
    const entry = value as Record<string, unknown>;
    if (!usableSourceString(entry.name)) sourceError(context, relative, `${field}[${index}].name must be a non-empty string`);
    if (unique && seen.has(entry.name)) sourceError(context, relative, `${field} has duplicate name ${entry.name}`);
    seen.add(entry.name);
    out.push(entry);
  }
  return out;
}

function sourceCategories(context: SourceContext, relative: string, field: string, entries: Record<string, unknown>[]): void {
  for (let index = 0; index < entries.length; index++) {
    const category = entries[index].category;
    if (typeof category !== 'string' || !Object.hasOwn(PLACE_LABEL, category)) {
      sourceError(context, relative, `${field}[${index}] category ${typeof category === 'string' ? category : 'must be a supported string'} is not supported`);
    }
  }
}

function sourceCoordinates(context: SourceContext, relative: string, field: string, entry: Record<string, unknown>): void {
  if ((Object.hasOwn(entry, 'lat') || Object.hasOwn(entry, 'lon')) && (!Number.isFinite(entry.lat) || !Number.isFinite(entry.lon))) {
    sourceError(context, relative, `${field} must have finite lat and lon together`);
  }
  if (entry.branches === undefined) return;
  if (!Array.isArray(entry.branches)) sourceError(context, relative, `${field}.branches must be an array`);
  if (entry.branches.length < 2) sourceError(context, relative, `${field}.branches must contain at least 2 entries`);
  for (let index = 0; index < entry.branches.length; index++) {
    const branch = entry.branches[index];
    if (!branch || typeof branch !== 'object' || Array.isArray(branch)
      || !Number.isFinite((branch as Record<string, unknown>).lat) || !Number.isFinite((branch as Record<string, unknown>).lon)) {
      sourceError(context, relative, `${field}.branches[${index}] must have finite lat and lon`);
    }
  }
}

function sourceOsm(context: SourceContext, relative: string, field: string, entry: Record<string, unknown>, required: boolean): void {
  if (entry.osm === undefined && !required) return;
  if (!Array.isArray(entry.osm)) sourceError(context, relative, `${field}.osm must be an array`);
  for (let index = 0; index < entry.osm.length; index++) {
    if (!isOsmId(entry.osm[index])) sourceError(context, relative, `${field}.osm[${index}] must be an OpenStreetMap id`);
  }
}

function sourcePlaces(context: SourceContext, relative: string, field: string, entries: Record<string, unknown>[], osmRequired: boolean): void {
  sourceCategories(context, relative, field, entries);
  for (let index = 0; index < entries.length; index++) {
    const path = `${field}[${index}]`;
    sourceCoordinates(context, relative, path, entries[index]);
    sourceOsm(context, relative, path, entries[index], osmRequired);
  }
}

function sourceObjectValues(context: SourceContext, relative: string, field: string, values: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(values)) {
    if (!name.trim()) sourceError(context, relative, `${field} has a blank name`);
    if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, relative, `${field}.${name} must be an object`);
  }
}

function sourceStringValues(context: SourceContext, relative: string, field: string, values: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(values)) {
    if (!name.trim()) sourceError(context, relative, `${field} has a blank name`);
    if (typeof value !== 'string') sourceError(context, relative, `${field}.${name} must be a string`);
    if (!value.trim()) sourceError(context, relative, `${field}.${name} must be a non-empty string`);
  }
}

function sourceArrayValues(context: SourceContext, relative: string, field: string, values: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(values)) {
    if (!Array.isArray(value)) sourceError(context, relative, `${field}.${name} must be an array`);
    sourceStrings(context, relative, `${field}.${name}`, value);
  }
}

function sourceRegions(context: SourceContext, values: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(values)) {
    if (!name.trim()) sourceError(context, 'learn/regions.json', 'regions has a blank name');
    if (!Array.isArray(value)) sourceError(context, 'learn/regions.json', `regions.${name} must be an array`);
    if (!value.length) sourceError(context, 'learn/regions.json', `regions.${name} must contain at least one member`);
    sourceStrings(context, 'learn/regions.json', `regions.${name}`, value);
  }
}

function sourceDays(context: SourceContext, values: Record<string, unknown>, core: Set<string>, sinceByName: Map<string, string>): void {
  sourceObjectValues(context, 'learn/days.json', 'days', values);
  const sentOn = new Map<number, string>();
  const askedOn = new Map<string, string>();
  for (const [day, value] of Object.entries(values)) {
    if (!validSourceDate(day)) sourceError(context, 'learn/days.json', `days.${day} must be a valid YYYY-MM-DD date`);
    const entry = value as Record<string, unknown>;
    for (const field of Object.keys(entry)) if (!DAY_FIELDS.has(field)) sourceError(context, 'learn/days.json', `days.${day} has an unknown field ${field}`);
    const by = entry.by ?? null;
    const title = entry.title ?? null;
    const sent = entry.sent ?? null;
    if (by !== null && (typeof by !== 'string' || !by.trim() || by.length > BY_MOST || UNSEEN.test(by))) {
      sourceError(context, 'learn/days.json', `days.${day} has no usable name to credit`);
    }
    if (title !== null && (typeof title !== 'string' || !title.trim() || title.length > TITLE_MOST || UNSEEN.test(title))) {
      sourceError(context, 'learn/days.json', `days.${day} has no usable title`);
    }
    if (sent !== null && (!Number.isSafeInteger(sent) || (sent as number) <= 0)) {
      sourceError(context, 'learn/days.json', `days.${day} has no usable number for the day sent in`);
    }
    if (sent !== null && sentOn.has(sent as number)) {
      sourceError(context, 'learn/days.json', `days.${day} is day ${sent} sent in, which is also played on ${sentOn.get(sent as number)}`);
    }
    if (sent !== null) sentOn.set(sent as number, day);
    const slots = entry.slots;
    if (!Array.isArray(slots)) sourceError(context, 'learn/days.json', `days.${day}.slots must be an array`);
    if (slots.length !== SET_SIZE) sourceError(context, 'learn/days.json', `days.${day}.slots must contain ${SET_SIZE} entries`);
    const targets = new Set<string>();
    for (let index = 0; index < slots.length; index++) {
      const slot = slots[index];
      if (!slot || typeof slot !== 'object' || Array.isArray(slot)) sourceError(context, 'learn/days.json', `days.${day}.slots[${index}] must be an object`);
      const item = slot as Record<string, unknown>;
      for (const field of ['target', 'type']) if (!usableSourceString(item[field])) sourceError(context, 'learn/days.json', `days.${day}.slots[${index}].${field} must be a non-empty string`);
      const target = item.target as string;
      if (!core.has(target)) sourceError(context, 'learn/days.json', `days.${day} target ${target} is not in core.json`);
      const since = sinceByName.get(target);
      if (since && since > day) sourceError(context, 'learn/days.json', `days.${day} target ${target} joins only on ${since}`);
      if (targets.has(target)) sourceError(context, 'learn/days.json', `days.${day} target ${target} is asked twice`);
      targets.add(target);
      if (!isQuestionType(item.type)) sourceError(context, 'learn/days.json', `days.${day} type ${item.type} is not a question type`);
      if (!Number.isSafeInteger(item.seed)) sourceError(context, 'learn/days.json', `days.${day}.slots[${index}].seed must be a safe integer`);
    }
    const asked = [...targets].sort().join('\n');
    if (askedOn.has(asked)) sourceError(context, 'learn/days.json', `days.${day} asks what ${askedOn.get(asked)} asks`);
    askedOn.set(asked, day);
  }
}

function sourcePlayed(context: SourceContext, values: Record<string, unknown>): void {
  for (const day of Object.keys(values)) {
    if (!validSourceDate(day)) sourceError(context, 'learn/played.json', `days.${day} must be a valid YYYY-MM-DD date`);
  }
  sourceStringValues(context, 'learn/played.json', 'days', values);
}

function sourceLonglist(context: SourceContext, categories: Record<string, unknown>): void {
  for (const [category, value] of Object.entries(categories)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) sourceError(context, 'places/longlist.json', `categories.${category} must be an object`);
    const entry = value as Record<string, unknown>;
    if (!usableSourceString(entry.label)) sourceError(context, 'places/longlist.json', `categories.${category}.label must be a non-empty string`);
    const places = sourceNamed(context, 'places/longlist.json', `categories.${category}.places`, sourceArray(context, 'places/longlist.json', entry, 'places'), false);
    for (let index = 0; index < places.length; index++) {
      if (!usableSourceString(places[index].kind)) sourceError(context, 'places/longlist.json', `categories.${category}.places[${index}].kind must be a non-empty string`);
      if ((Object.hasOwn(places[index], 'lat') || Object.hasOwn(places[index], 'lon')) && (!Number.isFinite(places[index].lat) || !Number.isFinite(places[index].lon))) {
        sourceError(context, 'places/longlist.json', `categories.${category}.places[${index}] must have finite lat and lon together`);
      }
    }
  }
}

export function assertCitySourceContent(context: SourceContext): void {
  const core = sourceObject(context, 'learn/core.json');
  const coreSections = sourceMap(context, 'learn/core.json', core, 'core');
  const coreNames: Record<string, string[]> = {};
  const allCore = new Set<string>();
  const sinceByName = new Map<string, string>();
  for (const field of ['areas', 'streets', 'bridges', 'landmarks']) {
    coreNames[field] = sourceStrings(context, 'learn/core.json', `core.${field}`, sourceArray(context, 'learn/core.json', coreSections, field));
    for (const name of coreNames[field]) {
      if (allCore.has(name)) sourceError(context, 'learn/core.json', `core has duplicate name ${name} across sections`);
      allCore.add(name);
    }
  }
  if (core.since !== undefined) {
    const since = sourceMap(context, 'learn/core.json', core, 'since');
    sourceArrayValues(context, 'learn/core.json', 'since', since);
    const dated = new Set<string>();
    for (const [day, names] of Object.entries(since) as [string, string[]][]) {
      if (!validSourceDate(day)) sourceError(context, 'learn/core.json', `since.${day} must be a valid YYYY-MM-DD date`);
      for (const name of names) {
        if (!allCore.has(name)) sourceError(context, 'learn/core.json', `since.${day} references ${name}, which is not in core`);
        if (dated.has(name)) sourceError(context, 'learn/core.json', `since lists ${name} more than once`);
        dated.add(name);
        sinceByName.set(name, day);
      }
    }
  }
  const pending = sourceObject(context, 'learn/pending.json');
  const pendingNames: Record<string, string[]> = {};
  for (const field of ['areas', 'streets', 'bridges']) {
    pendingNames[field] = sourceStrings(context, 'learn/pending.json', field, sourceArray(context, 'learn/pending.json', pending, field));
  }
  const pendingLandmarks = sourceNamed(context, 'learn/pending.json', 'landmarks', sourceArray(context, 'learn/pending.json', pending, 'landmarks'));
  pendingNames.landmarks = pendingLandmarks.map((entry) => entry.name as string);
  sourcePlaces(context, 'learn/pending.json', 'landmarks', pendingLandmarks, false);
  const allPending = new Set<string>();
  for (const section of ['areas', 'streets', 'bridges', 'landmarks']) {
    for (const name of pendingNames[section]) {
      if (allPending.has(name)) sourceError(context, 'learn/pending.json', `pending has duplicate name ${name} across sections`);
      allPending.add(name);
      if (allCore.has(name)) sourceError(context, 'learn/pending.json', `${section} includes ${name}, which is already in core`);
    }
  }
  const aboutAreas = sourceMap(context, 'learn/about.json', sourceObject(context, 'learn/about.json'), 'areas');
  sourceObjectValues(context, 'learn/about.json', 'areas', aboutAreas);
  const streets = sourceNamed(context, 'learn/streets.json', 'streets', sourceArray(context, 'learn/streets.json', sourceObject(context, 'learn/streets.json'), 'streets'));
  const bridges = sourceNamed(context, 'learn/bridges.json', 'bridges', sourceArray(context, 'learn/bridges.json', sourceObject(context, 'learn/bridges.json'), 'bridges'));
  for (let index = 0; index < bridges.length; index++) {
    for (const field of ['lat', 'lon']) {
      if (!Number.isFinite(bridges[index][field])) sourceError(context, 'learn/bridges.json', `bridges[${index}].${field} must be a finite number`);
    }
  }
  const regions = sourceMap(context, 'learn/regions.json', sourceObject(context, 'learn/regions.json'), 'regions');
  sourceRegions(context, regions);
  const sources = sourceObject(context, 'learn/sources.json');
  sourceStringValues(context, 'learn/sources.json', 'sources', sourceMap(context, 'learn/sources.json', sources, 'sources'));
  sourceStrings(context, 'learn/sources.json', 'unlinked', sourceArray(context, 'learn/sources.json', sources, 'unlinked'));
  sourceDays(context, sourceMap(context, 'learn/days.json', sourceObject(context, 'learn/days.json'), 'days'), allCore, sinceByName);
  sourcePlayed(context, sourceMap(context, 'learn/played.json', sourceObject(context, 'learn/played.json'), 'days'));
  const declined = sourceArray(context, 'learn/declined.json', sourceObject(context, 'learn/declined.json'), 'declined');
  for (let index = 0; index < declined.length; index++) if (!Number.isSafeInteger(declined[index]) || (declined[index] as number) <= 0) sourceError(context, 'learn/declined.json', `declined[${index}] must be a positive safe integer`);
  const places = sourceNamed(context, 'places/places.json', 'places', sourceArray(context, 'places/places.json', sourceObject(context, 'places/places.json'), 'places'));
  sourcePlaces(context, 'places/places.json', 'places', places, true);
  sourceLonglist(context, sourceMap(context, 'places/longlist.json', sourceObject(context, 'places/longlist.json'), 'categories'));
  sourceNamed(context, 'places/discovery-landmarks.json', 'landmarks', sourceArray(context, 'places/discovery-landmarks.json', sourceObject(context, 'places/discovery-landmarks.json'), 'landmarks'));
  const references: Record<string, Set<string>> = {
    areas: new Set(Object.keys(aboutAreas)),
    streets: new Set(streets.map((entry) => entry.name as string)),
    bridges: new Set(bridges.map((entry) => entry.name as string)),
    landmarks: new Set(places.map((entry) => entry.name as string)),
  };
  const placeNames = new Set(places.map((entry) => entry.name as string));
  for (const section of ['areas', 'streets', 'bridges', 'landmarks']) {
    for (const name of coreNames[section]) {
      if (!references[section].has(name)) sourceError(context, 'learn/core.json', `core.${section} references ${name}, which is not in the corresponding source collection`);
    }
  }
  for (const name of pendingNames.landmarks) {
    if (placeNames.has(name)) sourceError(context, 'learn/pending.json', `landmarks includes ${name}, which is already in places/places.json`);
  }
}

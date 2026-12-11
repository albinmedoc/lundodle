import type { Core, Docs, Pending, Places, PlaceEntry, Text } from '../../src/types/data.ts';

type Section = 'areas' | 'streets' | 'bridges' | 'landmarks';
type Picked = Partial<Record<Section, string[]>>;
type Files = { core: Core, pending: Pending, places: Places };

const SECTIONS: Section[] = ['areas', 'streets', 'bridges', 'landmarks'];
const WIDTH = 79;

const nameOf = (entry: string | PlaceEntry): string => (typeof entry === 'string' ? entry : entry.name);
const namesIn = (pending: Pending, section: Section): string[] => (pending[section] ?? []).map(nameOf);

export function pick(pending: Pending, sections: string[], names: string[]): Picked {
  const found: string[] = [];
  for (const section of sections) if (!(SECTIONS as string[]).includes(section)) found.push(`${section} is not a section of learn/pending.json`);
  const waiting = new Set(SECTIONS.flatMap((s) => namesIn(pending, s)));
  for (const name of names) if (!waiting.has(name)) found.push(`${name} is not waiting in learn/pending.json`);
  if (!found.length && !sections.length && !names.length) found.push('name the sections to join, or the names with --names');
  if (found.length) throw new Error(found.join('\n'));
  const chosen = new Set([...names, ...(sections as Section[]).flatMap((s) => namesIn(pending, s))]);
  if (!chosen.size) throw new Error(`nothing waits in ${sections.join(', ')}`);
  return Object.fromEntries(SECTIONS.map((s) => [s, namesIn(pending, s).filter((n) => chosen.has(n))]).filter(([, list]) => list.length));
}

const TEXTS: Record<Section, { file: string, of: (docs: Docs, name: string) => Text | undefined, checked: boolean }> = {
  areas: { file: 'learn/about.json', of: (docs, name) => docs.about.areas[name], checked: true },
  streets: { file: 'learn/streets.json', of: (docs, name) => docs.streets.streets.find((s) => s.name === name), checked: true },
  bridges: { file: 'learn/bridges.json', of: (docs, name) => docs.bridges.bridges.find((b) => b.name === name), checked: true },
  landmarks: { file: 'learn/pending.json', of: (docs, name) => docs.pending.landmarks!.find((p) => p.name === name), checked: false },
};

export function undescribed(picked: Picked, docs: Docs): string[] {
  const found: string[] = [];
  for (const [section, names] of Object.entries(picked) as [Section, string[]][]) {
    const { file, of, checked } = TEXTS[section];
    for (const name of names) {
      const entry = of(docs, name);
      if (!(entry?.text ?? entry?.description)) found.push(`${name} has no description in ${file}`);
      else if (checked && entry.verified !== true) found.push(`${name}'s description in ${file} is not verified`);
    }
  }
  return found;
}

export function move({ core, pending, places }: Files, picked: Picked, day: string): Files {
  const joining = Object.values(picked).flat();
  const leaving = new Set(joining);
  const since = { ...core.since, [day]: [...(core.since?.[day] ?? []), ...joining] };
  const coming = (pending.landmarks ?? []).filter((p) => leaving.has(p.name));
  return {
    core: {
      ...core,
      core: { ...core.core, ...Object.fromEntries(Object.entries(picked).map(([s, names]) => [s, [...(core.core[s] ?? []), ...names]])) },
      since: Object.fromEntries(Object.entries(since).sort(([a], [b]) => (a < b ? -1 : 1))),
    },
    pending: Object.fromEntries(Object.entries(pending).map(([s, list]: [string, (string | PlaceEntry)[]]) => [s, list.filter((e) => !leaving.has(nameOf(e)))])),
    places: coming.length ? { ...places, places: [...places.places, ...coming] } : places,
  };
}

function wrapped(names: string[], indent: string): string {
  const lines: string[] = [];
  names.forEach((name, i) => {
    const token = `${JSON.stringify(name)}${i < names.length - 1 ? ',' : ''}`;
    const line = lines.length ? `${lines.at(-1)} ${token}` : null;
    if (line && line.length <= WIDTH) lines[lines.length - 1] = line;
    else lines.push(`${indent}${token}`);
  });
  return lines.join('\n');
}

export function coreWritten(doc: Core): string {
  const list = ([key, names]: [string, string[]]) => `    ${JSON.stringify(key)}: ${names.length ? `[\n${wrapped(names, '      ')}\n    ]` : '[]'}`;
  const block = ([key, lists]: [string, Record<string, string[]>]) => `  ${JSON.stringify(key)}: ${Object.keys(lists).length ? `{\n${Object.entries(lists).map(list).join(',\n')}\n  }` : '{}'}`;
  return `{\n${Object.entries(doc).map(block).join(',\n')}\n}\n`;
}

export const pendingWritten = (doc: Pending): string => `${JSON.stringify(doc, null, 2)}\n`;

export const placesWritten = (doc: Places): string => `${JSON.stringify(doc, null, 1)}\n`;

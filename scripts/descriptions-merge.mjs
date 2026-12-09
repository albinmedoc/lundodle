import { arg, cityArg } from './lib/args.mts';
import { cityContext, cityFileExists, readCityDir, readCityJson, readCityText, writeCityFiles } from './lib/city.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const DIR = 'places/descriptions';
const STREETS = 'learn/streets.json';

const indentOf = (text) => /\n( +)/.exec(text)?.[1].length ?? 2;

function rewritten(relative, update) {
  const text = readCityText(context, relative);
  const doc = JSON.parse(text);
  const before = JSON.stringify(doc);
  update(doc);
  if (JSON.stringify(doc) === before) return null;
  if (relative === STREETS) {
    const line = (e) => `{ ${Object.entries(e).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;
    const byName = new Map(doc.streets.map((e) => [e.name, e]));
    return text.replace(/^( *)(\{ "name": ("[^"]*").*\})(,?)$/gm, (m, pad, _, name, comma) => `${pad}${line(byName.get(JSON.parse(name)))}${comma}`);
  }
  return `${JSON.stringify(doc, null, indentOf(text))}\n`;
}

function main() {
  const passed = new Map();
  const tried = new Set();
  for (const f of readCityDir(context, DIR).filter((f) => /^[\w-]+\.json$/.test(f) && !/\.(check|verdict)\.json$/.test(f))) {
    const base = f.replace(/\.json$/, '');
    const entries = readCityJson(context, `${DIR}/${f}`);
    const check = `${DIR}/${base}.check.json`;
    const verdict = `${DIR}/${base}.verdict.json`;
    const checks = new Map((cityFileExists(context, check) ? readCityJson(context, check) : []).map((c) => [c.name, c]));
    const verdicts = new Map((cityFileExists(context, verdict) ? readCityJson(context, verdict) : []).map((v) => [v.name, v]));
    for (const e of entries) {
      tried.add(e.name);
      if (checks.get(e.name)?.ok && verdicts.get(e.name)?.verdict === 'supported') passed.set(e.name, e);
    }
  }

  const coreDoc = readCityJson(context, 'learn/core.json');
  const pendingDoc = readCityJson(context, 'learn/pending.json');
  const counts = {};
  const tally = (kind, ok) => { counts[kind] ??= [0, 0]; counts[kind][ok ? 0 : 1]++; };
  const apply = (entry, name, field, verifiedField) => {
    if (!tried.has(name)) return;
    const e = passed.get(name);
    if (!e && entry[field] == null) return false;
    entry[field] = e?.text ?? null;
    entry.source = e?.source ?? null;
    if (verifiedField) entry.verified = Boolean(e);
    return Boolean(e);
  };

  const updates = [
    ['places/places.json', (doc) => { for (const p of doc.places) if (tried.has(p.name)) tally('places', apply(p, p.name, 'description')); }],
    ['learn/pending.json', (doc) => { for (const p of doc.landmarks) if (tried.has(p.name)) tally('places', apply(p, p.name, 'description')); }],
    [STREETS, (doc) => { for (const s of doc.streets) if (tried.has(s.name)) tally('streets', apply(s, s.name, 'description', 'verified' in s)); }],
    ['learn/bridges.json', (doc) => { for (const b of doc.bridges) if (tried.has(b.name)) tally('bridges', apply(b, b.name, 'description', 'verified' in b)); }],
    ['learn/about.json', (doc) => {
      const core = new Set([...coreDoc.core.areas, ...pendingDoc.areas]);
      for (const name of tried) {
        if (!core.has(name)) continue;
        const e = passed.get(name);
        if (!e && doc.areas[name]?.text == null) { tally('areas', false); continue; }
        doc.areas[name] = { text: e?.text ?? null, source: e?.source ?? null, verified: Boolean(e) };
        tally('areas', Boolean(e));
      }
    }],
  ].map(([relative, update]) => ({ relative, data: rewritten(relative, update) })).filter(({ data }) => data !== null);

  for (const { data } of updates) JSON.parse(data);
  writeCityFiles(context, updates);
  for (const [kind, [ok, no]] of Object.entries(counts)) console.log(`${kind.padEnd(8)} ${ok} with a description, ${no} without`);
}

main();

import { arg, cityArg } from './lib/args.mts';
import { cityContext, readCityDir, readCityJson, readCityText, writeCityFiles } from './lib/city.mts';

const context = cityContext(cityArg(), arg('--city-root', undefined));
const DIR = 'places/factcheck';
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
  const out = JSON.stringify(doc, null, indentOf(text));
  const flat = !/\["[^"\n]*"[,\]]/.test(text) ? out : out.replace(/\[\n\s+("[^"\n]*"(?:,\n\s+"[^"\n]*")*)\n\s+\]/g, (m, items) => `[${items.split(/,\n\s+/).join(', ')}]`);
  return `${flat}\n`;
}

function problems(text) {
  const found = [];
  if (text.length > 220) found.push(`${text.length} tecken`);
  if (/;/.test(text)) found.push('semikolon');
  if (/\s[–—]\s|—/.test(text)) found.push('tankstreck');
  return found;
}

function main() {
  const names = readCityDir(context, DIR);
  const files = names.filter((f) => /^out-\d+\.json$/.test(f));
  const batches = names.filter((f) => /^batch-\d+\.json$/.test(f));
  const kinds = new Map();
  for (const f of batches) for (const e of readCityJson(context, `${DIR}/${f}`)) kinds.set(e.name, e);
  const results = new Map();
  for (const f of files) for (const r of readCityJson(context, `${DIR}/${f}`)) results.set(r.name, r);

  const counts = { ok: 0, fix: 0, remove: 0 };
  const warnings = [];
  const missing = [...kinds.keys()].filter((n) => !results.has(n));
  const result = (name, kind) => {
    const r = results.get(name);
    if (!r || kinds.get(name)?.kind !== kind) return null;
    const old = kinds.get(name);
    const text = r.verdict === 'remove' ? null : r.verdict === 'fix' ? r.text : r.text ?? old?.text ?? null;
    const source = r.verdict === 'remove' ? null : r.source ?? old?.source ?? null;
    if (text) for (const p of problems(text)) warnings.push(`${name}: ${p}`);
    counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;
    return { text, source, verified: r.verdict !== 'remove' };
  };
  const set = (kind, resetVerification = false) => (entry) => {
    const r = result(entry.name, kind);
    if (!r) return;
    entry.description = r.text;
    entry.source = r.source;
    if ('verified' in entry) entry.verified = resetVerification ? false : r.verified;
  };

  const updates = [
    ['places/places.json', (doc) => { doc.places.forEach(set('landmark')); }],
    ['learn/pending.json', (doc) => { doc.landmarks.forEach(set('landmark', true)); }],
    [STREETS, (doc) => { doc.streets.forEach(set('street')); }],
    ['learn/bridges.json', (doc) => { doc.bridges.forEach(set('bridge')); }],
    ['learn/about.json', (doc) => {
      for (const [name, area] of Object.entries(doc.areas)) {
        const r = result(name, 'area');
        if (r) Object.assign(area, r);
      }
    }],
  ].map(([relative, update]) => ({ relative, data: rewritten(relative, update) })).filter(({ data }) => data !== null);

  for (const { data } of updates) JSON.parse(data);
  writeCityFiles(context, updates);
  console.log(`${counts.ok} ok, ${counts.fix} fixed, ${counts.remove} removed`);
  if (missing.length) console.log(`not checked yet (${missing.length}): ${missing.join(', ')}`);
  for (const w of warnings) console.log(`check: ${w}`);
}

main();

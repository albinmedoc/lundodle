import { Map, NavigationControl, addProtocol } from '/vendor/maplibre-gl.mjs';
import { CHECK_LABELS, createDraft, decisionValid, exportReady, makeEvidence, restoreDraft } from './landmark-review-model.js';

const payload = await fetch('/api/review', { cache: 'no-store' }).then((response) => {
  if (!response.ok) throw new Error(`Underlaget kunde inte läsas (${response.status}).`);
  return response.json();
});
const storageKey = `lundodle:landmark-review:draft:${payload.digest}`;
const recordsElement = document.querySelector('#records');
const reviewer = document.querySelector('#reviewer');
const reviewDate = document.querySelector('#review-date');
const exportButton = document.querySelector('#export');
const progress = document.querySelector('#progress');
let draft = restore() ?? createDraft(payload);
let map;

function restore() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    return restoreDraft(payload, value);
  } catch { return null; }
}
function save() {
  localStorage.setItem(storageKey, JSON.stringify(draft));
  refresh();
}
function text(parent, value) { parent.append(document.createTextNode(value)); }
function link(parent, label, href) {
  const anchor = document.createElement('a');
  anchor.textContent = label; anchor.href = href; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
  parent.append(anchor);
}
function row(parent, label, value) {
  const div = document.createElement('div'); const strong = document.createElement('strong');
  strong.textContent = `${label}: `; div.append(strong); text(div, value); parent.append(div);
}
function statusText(decision) {
  if (!decision.status) return 'Välj ett beslut.';
  if (decision.status === 'approved' && !Object.values(decision.checks).every(Boolean)) return 'Godkännande kräver sju bekräftade kontroller.';
  if (decision.status !== 'approved' && Object.values(decision.checks).every(Boolean)) return 'Avslag eller utredning kräver minst en underkänd kontroll.';
  if (decision.status !== 'approved' && !decision.notes.trim()) return 'Anteckning krävs för avslag eller utredning.';
  return decisionValid(decision) ? 'Posten är komplett.' : 'Posten är inte komplett.';
}
function refresh() {
  const completed = draft.decisions.filter(decisionValid).length;
  progress.textContent = `${completed} av ${draft.decisions.length} kompletta`;
  exportButton.disabled = !exportReady(draft);
  for (const [index, decision] of draft.decisions.entries()) {
    const output = document.querySelector(`[data-status-index="${index}"]`);
    if (output) output.textContent = statusText(decision);
  }
}
function focusRecord(record) {
  if (!map?.getSource('selected-geometry') || !map.getSource('representative-point')) return;
  const feature = { type: 'Feature', geometry: record.preview.geometry, properties: { name: record.name } };
  const point = { type: 'Feature', geometry: { type: 'Point', coordinates: record.preview.point }, properties: { name: record.name } };
  map.getSource('selected-geometry').setData({ type: 'FeatureCollection', features: [feature] });
  map.getSource('representative-point').setData({ type: 'FeatureCollection', features: [point] });
  map.easeTo({ center: record.preview.point, zoom: 16, duration: 0 });
}

reviewer.value = draft.reviewer;
reviewDate.value = draft.reviewDate;
reviewer.addEventListener('input', () => { draft.reviewer = reviewer.value; save(); });
reviewDate.addEventListener('input', () => { draft.reviewDate = reviewDate.value; save(); });

payload.records.forEach((record, index) => {
  const decision = draft.decisions[index];
  const article = document.createElement('article');
  article.dataset.recordIndex = String(index); article.tabIndex = 0;
  article.addEventListener('focus', () => focusRecord(record));
  article.addEventListener('pointerenter', () => focusRecord(record));
  const heading = document.createElement('h2'); heading.dataset.recordName = ''; heading.textContent = `${index + 1}. ${record.name}`; article.append(heading);
  const facts = document.createElement('div'); facts.className = 'facts';
  row(facts, 'Kategori', record.pending.category);
  row(facts, 'Koordinat', `${record.pending.lat}, ${record.pending.lon}`);
  row(facts, 'Förhandsvisningspunkt', `${record.preview.point[1]}, ${record.preview.point[0]}`);
  row(facts, 'Beskrivning', record.pending.description);
  row(facts, 'Proveniensdatum', record.provenance.accessDate);
  row(facts, 'Återanvändning', record.provenance.reuseStatus);
  row(facts, 'Återanvändningsgrund', record.provenance.reuseBasis);
  row(facts, 'Attributionstext', record.provenance.attribution.text);
  row(facts, 'Licens', record.provenance.attribution.license);
  row(facts, 'Placering', record.provenance.attribution.placement);
  row(facts, 'Redaktionellt beslut', record.provenance.editorialDecision);
  article.append(facts);
  const links = document.createElement('div'); links.className = 'links';
  link(links, 'Identitetskälla', record.pending.source);
  for (const id of record.pending.osm) link(links, `OSM ${id}`, `https://www.openstreetmap.org/${id}`);
  link(links, 'Attributionslänk', record.provenance.attribution.url);
  article.append(links);
  const checks = document.createElement('fieldset');
  const legend = document.createElement('legend'); legend.textContent = 'Sju kontroller'; checks.append(legend);
  for (const check of payload.checks) {
    const label = document.createElement('label'); label.className = 'check';
    const input = document.createElement('input'); input.type = 'checkbox'; input.checked = decision.checks[check];
    input.addEventListener('change', () => { decision.checks[check] = input.checked; save(); });
    label.append(input); text(label, CHECK_LABELS[check]); checks.append(label);
  }
  article.append(checks);
  const decisions = document.createElement('fieldset'); decisions.className = 'decision';
  const decisionLegend = document.createElement('legend'); decisionLegend.textContent = 'Beslut'; decisions.append(decisionLegend);
  for (const [value, labelText] of [['approved', 'Godkänn'], ['rejected', 'Avslå'], ['needs-investigation', 'Behöver utredas']]) {
    const label = document.createElement('label'); const input = document.createElement('input');
    input.type = 'radio'; input.name = `decision-${index}`; input.value = value; input.checked = decision.status === value;
    input.addEventListener('change', () => { decision.status = value; save(); });
    label.append(input); text(label, labelText); decisions.append(label);
  }
  article.append(decisions);
  const noteLabel = document.createElement('label'); noteLabel.textContent = 'Anteckningar';
  const notes = document.createElement('textarea'); notes.rows = 3; notes.value = decision.notes; notes.placeholder = 'Obligatoriskt vid avslag eller fortsatt utredning.';
  notes.addEventListener('input', () => { decision.notes = notes.value; save(); });
  noteLabel.append(notes); article.append(noteLabel);
  const status = document.createElement('div'); status.className = 'status'; status.dataset.statusIndex = String(index); article.append(status);
  recordsElement.append(article);
});

exportButton.addEventListener('click', () => {
  if (!exportReady(draft)) return;
  const evidence = makeEvidence(payload, draft);
  const blob = new Blob([`${JSON.stringify(evidence, null, 2)}\n`], { type: 'application/json' });
  const anchor = document.createElement('a');
  const last = payload.batch.start + payload.batch.limit - 1;
  anchor.download = `${payload.city.id}-landmark-review-${payload.batch.start}-${last}-${draft.reviewDate}.json`;
  anchor.href = URL.createObjectURL(blob); anchor.click(); URL.revokeObjectURL(anchor.href);
});

try {
  const protocol = new globalThis.pmtiles.Protocol();
  addProtocol('pmtiles', protocol.tile);
  map = new Map({ container: 'map', style: '/style.json', center: payload.records[0].preview.point, zoom: 14, attributionControl: true });
  map.addControl(new NavigationControl(), 'top-right');
  map.on('load', () => {
    map.addSource('selected-geometry', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addSource('representative-point', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'selected-fill', type: 'fill', source: 'selected-geometry', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#ffbd2e', 'fill-opacity': .35 } });
    map.addLayer({ id: 'selected-line', type: 'line', source: 'selected-geometry', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#6f1d2c', 'line-width': 4 } });
    map.addLayer({ id: 'selected-geometry-point', type: 'circle', source: 'selected-geometry', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 10, 'circle-color': '#6f1d2c', 'circle-opacity': .35, 'circle-stroke-color': '#6f1d2c', 'circle-stroke-width': 3 } });
    map.addLayer({ id: 'representative-point', type: 'circle', source: 'representative-point', paint: { 'circle-radius': 5, 'circle-color': '#ffbd2e', 'circle-stroke-color': '#111', 'circle-stroke-width': 2 } });
    focusRecord(payload.records[0]);
  });
} catch (error) {
  const message = document.createElement('p'); message.className = 'map-error'; message.textContent = `Kartan kunde inte starta: ${error.message}`;
  document.querySelector('#map').append(message);
}

refresh();

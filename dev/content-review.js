import { Map, NavigationControl, addProtocol } from '/vendor/maplibre-gl.mjs';
import { createDraft, decisionValid, downloadFilename, exportReady, makeEvidence, restoreDraft } from './content-review-model.js';

const payload = await fetch('/api/review', { cache: 'no-store' }).then((response) => response.ok ? response.json() : Promise.reject(new Error(`Underlaget kunde inte läsas (${response.status}).`)));
const storageKey = `lundodle:${payload.contentType}-review:draft:${payload.digest}`;
const kindLabels = { area: 'område', street: 'gata' };
const pluralLabels = { area: 'områden', street: 'gator' };
const checkLabels = {
  identity_source: 'Identitet och kanonisk källa stämmer', generated_district: 'Genererat område är entydigt', generated_street: 'Genererad gata är entydig', representative_geometry: 'Representativ geometri stämmer', name_and_kind: 'Namn och innehållstyp stämmer', preview_placement: 'Placering i förhandsvisningen stämmer', description_and_provenance: 'Beskrivning och proveniens stämmer', attribution: 'Attribution och licens stämmer',
};
const recordsElement = document.querySelector('#records');
const reviewer = document.querySelector('#reviewer');
const reviewDate = document.querySelector('#review-date');
const exportButton = document.querySelector('#export');
const progress = document.querySelector('#progress');
document.querySelector('#title').textContent = `Manuell granskning av ${payload.city.name}s ${pluralLabels[payload.contentType]}`;
let draft = restore() ?? createDraft(payload);
let map;
const validity = [];
function restore() { try { return restoreDraft(payload, JSON.parse(localStorage.getItem(storageKey))); } catch { return null; } }
function save() { localStorage.setItem(storageKey, JSON.stringify(draft)); refresh(); }
function row(parent, label, value) { const item = document.createElement('p'); const strong = document.createElement('strong'); strong.textContent = `${label}: `; item.append(strong, document.createTextNode(String(value))); parent.append(item); }
function linkRow(parent, label, value) { const item = document.createElement('p'); const strong = document.createElement('strong'); const link = document.createElement('a'); strong.textContent = `${label}: `; link.href = value; link.textContent = value; link.target = '_blank'; link.rel = 'noreferrer noopener'; item.append(strong, link); parent.append(item); }
function coordinates(value) { return value.map((entry) => Number(entry).toFixed(6)).join(', '); }
function geometryBounds(value) {
  const points = [];
  const visit = (entry) => { if (Array.isArray(entry) && entry.length >= 2 && entry.slice(0, 2).every(Number.isFinite)) points.push(entry); else if (Array.isArray(entry)) entry.forEach(visit); };
  visit(value.coordinates);
  return points.reduce((bounds, point) => [[Math.min(bounds[0][0], point[0]), Math.min(bounds[0][1], point[1])], [Math.max(bounds[1][0], point[0]), Math.max(bounds[1][1], point[1])]], [[Infinity, Infinity], [-Infinity, -Infinity]]);
}
function facts(article, record) {
  const section = document.createElement('div'); section.className = 'facts';
  row(section, 'Innehållstyp', kindLabels[payload.contentType]);
  row(section, 'Kanoniskt namn', record.name);
  row(section, payload.contentType === 'area' ? 'Kanonisk beskrivning' : 'Kanonisk gatubeskrivning', record.canonical.text ?? record.canonical.description);
  if (record.canonical.near) row(section, 'Kanonisk närpunkt', coordinates(record.canonical.near));
  linkRow(section, 'Kanonisk källa', record.canonical.source);
  if (payload.contentType === 'area') row(section, 'Genererat distriktsnamn', record.generatedIdentity.name);
  else { row(section, 'Genererad gatupunkt', coordinates(record.generatedIdentity.point)); row(section, 'Genererad gatuklass', record.generatedIdentity.rank); }
  row(section, 'Förhandsvisningstyp', record.preview.label);
  row(section, 'Förhandsvisningspunkt', coordinates(record.preview.point));
  row(section, 'Geometri', record.preview.geometry.type);
  row(section, 'Återanvändningsstatus', record.provenance.reuseStatus);
  row(section, 'Återanvändningsgrund', record.provenance.reuseBasis);
  row(section, 'Proveniensdatum', record.provenance.accessDate);
  row(section, 'Attributionstext', record.provenance.attribution.text);
  row(section, 'Licens', record.provenance.attribution.license);
  linkRow(section, 'Attributionslänk', record.provenance.attribution.url);
  row(section, 'Attributionsplacering', record.provenance.attribution.placement);
  row(section, 'Redaktionellt beslut', record.provenance.editorialDecision);
  article.append(section);
}
function focus(record) {
  if (!map?.getSource('selected-geometry') || !map.getSource('representative-point')) return;
  map.getSource('selected-geometry').setData({ type: 'Feature', geometry: record.preview.geometry, properties: {} });
  map.getSource('representative-point').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: record.preview.point }, properties: {} });
  if (payload.contentType === 'area') map.fitBounds(geometryBounds(record.preview.geometry), { padding: 48, maxZoom: 15, duration: 0 });
  else map.easeTo({ center: record.preview.point, zoom: 15, duration: 0 });
}
function refresh() {
  draft.decisions.forEach((decision, index) => { const complete = decisionValid(payload, decision); validity[index].textContent = complete ? 'Beslutet är komplett.' : 'Beslutet är inte komplett.'; validity[index].dataset.valid = String(complete); });
  progress.textContent = `${draft.decisions.filter((decision) => decisionValid(payload, decision)).length} av ${draft.decisions.length} kompletta`;
  exportButton.disabled = !exportReady(payload, draft);
}
reviewer.value = draft.reviewer; reviewDate.value = draft.reviewDate;
reviewer.addEventListener('input', () => { draft.reviewer = reviewer.value; save(); });
reviewDate.addEventListener('input', () => { draft.reviewDate = reviewDate.value; save(); });
payload.records.forEach((record, index) => {
  const decision = draft.decisions[index]; const article = document.createElement('article'); article.tabIndex = 0; article.dataset.recordIndex = String(index); article.dataset.recordName = record.name; article.addEventListener('focus', () => focus(record)); article.addEventListener('pointerenter', () => focus(record));
  const heading = document.createElement('h2'); heading.textContent = `${index + 1}. ${record.name}`; article.append(heading); facts(article, record);
  const checks = document.createElement('fieldset'); const legend = document.createElement('legend'); legend.textContent = 'Kontroller'; checks.append(legend);
  for (const check of payload.checks) { const label = document.createElement('label'); label.className = 'check'; const input = document.createElement('input'); input.type = 'checkbox'; input.checked = decision.checks[check]; input.addEventListener('change', () => { decision.checks[check] = input.checked; save(); }); label.append(input, document.createTextNode(checkLabels[check])); checks.append(label); }
  article.append(checks); const choices = document.createElement('fieldset'); choices.className = 'decision';
  for (const [value, labelText] of [['approved', 'Godkänn'], ['rejected', 'Avslå'], ['needs-investigation', 'Behöver utredas']]) { const label = document.createElement('label'); const input = document.createElement('input'); input.type = 'radio'; input.name = `decision-${index}`; input.value = value; input.checked = decision.status === value; input.addEventListener('change', () => { decision.status = value; save(); }); label.append(input, document.createTextNode(labelText)); choices.append(label); }
  article.append(choices); const notes = document.createElement('textarea'); notes.value = decision.notes; notes.placeholder = 'Anteckning krävs vid avslag eller utredning.'; notes.addEventListener('input', () => { decision.notes = notes.value; save(); }); const status = document.createElement('p'); status.className = 'validity'; status.setAttribute('role', 'status'); validity.push(status); article.append(notes, status); recordsElement.append(article);
});
exportButton.addEventListener('click', () => {
  if (!exportReady(payload, draft)) return;
  const blob = new Blob([`${JSON.stringify(makeEvidence(payload, draft), null, 2)}\n`], { type: 'application/json' }); const anchor = document.createElement('a');
  anchor.download = downloadFilename(payload, draft.reviewDate); anchor.href = URL.createObjectURL(blob); anchor.click(); URL.revokeObjectURL(anchor.href);
});
try {
  const protocol = new globalThis.pmtiles.Protocol(); addProtocol('pmtiles', protocol.tile); map = new Map({ container: 'map', style: '/style.json', center: payload.records[0].preview.point, zoom: 14, attributionControl: true }); map.addControl(new NavigationControl(), 'top-right');
  map.on('load', () => { map.addSource('selected-geometry', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }); map.addSource('representative-point', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }); map.addLayer({ id: 'selected-fill', type: 'fill', source: 'selected-geometry', paint: { 'fill-color': '#6f1d2c', 'fill-opacity': .2 } }); map.addLayer({ id: 'selected-line', type: 'line', source: 'selected-geometry', paint: { 'line-color': '#6f1d2c', 'line-width': 4 } }); map.addLayer({ id: 'representative-point', type: 'circle', source: 'representative-point', paint: { 'circle-radius': 5, 'circle-color': '#ffbd2e' } }); focus(payload.records[0]); });
} catch (error) { document.querySelector('#map').textContent = `Kartan kunde inte starta: ${error.message}`; }
refresh();

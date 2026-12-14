export const CHECK_LABELS = {
  identity_source: 'Identitetskällan visar fortfarande rätt landmärke',
  osm_object: 'OSM-objektet motsvarar den avsedda platsen',
  representative_location: 'Representativ punkt och geometri ligger rätt',
  name_and_category: 'Namn och kategori är tydliga och inte sammanblandade',
  preview_placement: 'Placeringen är granskad i Lunds lokala förhandsvisning',
  description_and_provenance: 'Beskrivning, källa och proveniens är kompletta',
  attribution: 'Licens, återanvändning och attribution är korrekta',
};

const statuses = new Set(['approved', 'rejected', 'needs-investigation']);
const validDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const object = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
function equal(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => equal(value, right[index]));
  if (!object(left) || !object(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && equal(left[key], right[key]));
}

export function createDraft(payload) {
  return {
    reviewer: '',
    reviewDate: '',
    decisions: payload.records.map((record) => ({
      name: record.name,
      status: '',
      checks: Object.fromEntries(payload.checks.map((check) => [check, false])),
      notes: '',
      evidenceRefs: structuredClone(record.evidenceRefs),
    })),
  };
}

export function decisionValid(decision) {
  if (!object(decision) || !object(decision.checks) || typeof decision.notes !== 'string') return false;
  if (!statuses.has(decision.status)) return false;
  const checkNames = Object.keys(CHECK_LABELS);
  if (!exactKeys(decision.checks, checkNames)) return false;
  const values = checkNames.map((check) => decision.checks[check]);
  if (values.some((value) => typeof value !== 'boolean')) return false;
  if (decision.status === 'approved') return values.every(Boolean);
  return values.some((value) => !value) && Boolean(decision.notes.trim());
}

export function exportReady(draft) {
  return object(draft) && typeof draft.reviewer === 'string' && Array.isArray(draft.decisions) && Boolean(draft.reviewer.trim()) && validDate(draft.reviewDate) && draft.decisions.every(decisionValid);
}

export function restoreDraft(payload, value) {
  if (!exactKeys(value, ['reviewer', 'reviewDate', 'decisions']) || typeof value.reviewer !== 'string' || typeof value.reviewDate !== 'string' || !Array.isArray(value.decisions) || value.decisions.length !== payload.records.length) return null;
  const checks = Object.keys(CHECK_LABELS);
  for (let index = 0; index < value.decisions.length; index++) {
    const decision = value.decisions[index]; const expected = payload.records[index];
    if (!exactKeys(decision, ['name', 'status', 'checks', 'notes', 'evidenceRefs'])) return null;
    if (decision.name !== expected.name || typeof decision.status !== 'string' || typeof decision.notes !== 'string') return null;
    if (!exactKeys(decision.checks, checks) || checks.some((check) => typeof decision.checks[check] !== 'boolean')) return null;
    if (!Array.isArray(decision.evidenceRefs) || !equal(decision.evidenceRefs, expected.evidenceRefs)) return null;
  }
  return structuredClone(value);
}

export function makeEvidence(payload, draft) {
  return {
    version: 1,
    city: structuredClone(payload.city),
    batch: structuredClone(payload.batch),
    reviewer: draft.reviewer,
    reviewDate: draft.reviewDate,
    inputs: structuredClone(payload.inputs),
    preview: structuredClone(payload.preview),
    decisions: structuredClone(draft.decisions),
  };
}

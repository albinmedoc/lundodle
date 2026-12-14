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
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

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
  if (!statuses.has(decision.status)) return false;
  const values = Object.values(decision.checks);
  if (values.length !== Object.keys(CHECK_LABELS).length || values.some((value) => typeof value !== 'boolean')) return false;
  if (decision.status === 'approved') return values.every(Boolean);
  return values.some((value) => !value) && Boolean(decision.notes.trim());
}

export function exportReady(draft) {
  return Boolean(draft.reviewer.trim()) && validDate(draft.reviewDate) && draft.decisions.every(decisionValid);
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

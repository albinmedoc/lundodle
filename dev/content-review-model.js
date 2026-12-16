const statuses = new Set(['approved', 'rejected', 'needs-investigation']);
const object = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const validDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
function equal(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => equal(value, right[index]));
  if (!object(left) || !object(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && equal(left[key], right[key]));
}
export function createDraft(payload) {
  return { reviewer: '', reviewDate: '', decisions: payload.records.map((record) => ({ name: record.name, status: '', checks: Object.fromEntries(payload.checks.map((check) => [check, false])), notes: '', evidenceRefs: structuredClone(record.evidenceRefs) })) };
}
export function decisionValid(payload, decision) {
  if (!object(decision) || !exactKeys(decision.checks, payload.checks) || typeof decision.notes !== 'string' || !statuses.has(decision.status)) return false;
  const values = payload.checks.map((check) => decision.checks[check]);
  if (values.some((value) => typeof value !== 'boolean')) return false;
  return decision.status === 'approved' ? values.every(Boolean) : values.some((value) => !value) && Boolean(decision.notes.trim());
}
export function exportReady(payload, draft) {
  return object(draft) && typeof draft.reviewer === 'string' && Boolean(draft.reviewer.trim()) && validDate(draft.reviewDate) && Array.isArray(draft.decisions) && draft.decisions.every((decision) => decisionValid(payload, decision));
}
export function restoreDraft(payload, value) {
  if (!exactKeys(value, ['reviewer', 'reviewDate', 'decisions']) || typeof value.reviewer !== 'string' || typeof value.reviewDate !== 'string' || !Array.isArray(value.decisions) || value.decisions.length !== payload.records.length) return null;
  for (let index = 0; index < value.decisions.length; index++) {
    const decision = value.decisions[index]; const expected = payload.records[index];
    if (!exactKeys(decision, ['name', 'status', 'checks', 'notes', 'evidenceRefs']) || decision.name !== expected.name || !exactKeys(decision.checks, payload.checks) || !equal(decision.evidenceRefs, expected.evidenceRefs)) return null;
  }
  return structuredClone(value);
}
export function makeEvidence(payload, draft) {
  return { version: 1, contentType: payload.contentType, city: structuredClone(payload.city), batch: structuredClone(payload.batch), reviewer: draft.reviewer, reviewDate: draft.reviewDate, inputs: structuredClone(payload.inputs), preview: structuredClone(payload.preview), decisions: structuredClone(draft.decisions) };
}
export function downloadFilename(payload, reviewDate) {
  const last = payload.batch.start + payload.batch.limit - 1;
  return `${payload.city.id}-${payload.contentType}-review-${payload.batch.start}-${last}-${reviewDate}.json`;
}

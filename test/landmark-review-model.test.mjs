import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_LABELS, createDraft, decisionValid, exportReady, makeEvidence, restoreDraft } from '../dev/landmark-review-model.js';

const checks = ['identity_source', 'osm_object', 'representative_location', 'name_and_category', 'preview_placement', 'description_and_provenance', 'attribution'];
const payload = {
  version: 1,
  digest: 'a'.repeat(64),
  city: { id: 'lund', name: 'Lund', productName: 'Lundodle' },
  batch: { start: 1, limit: 2, total: 50, names: ['A', 'B'] },
  inputs: { bboxSha256: 'a'.repeat(64), pendingSha256: 'b'.repeat(64), provenanceSha256: 'c'.repeat(64) },
  preview: { marker: { version: 1 }, artifacts: { quizSha256: 'd'.repeat(64), styleSha256: 'e'.repeat(64), mapSha256: 'f'.repeat(64) } },
  checks,
  records: [
    { name: 'A', evidenceRefs: [{ type: 'preview-item', name: 'A' }] },
    { name: 'B', evidenceRefs: [{ type: 'preview-item', name: 'B' }] },
  ],
};

function approve(decision) {
  decision.status = 'approved';
  for (const check of checks) decision.checks[check] = true;
}

test('Swedish labels cover the exact seven review checks', () => {
  assert.deepEqual(Object.keys(CHECK_LABELS), checks);
  for (const label of Object.values(CHECK_LABELS)) assert.ok(label.length > 4);
});

test('draft starts incomplete and approval requires all seven checks', () => {
  const draft = createDraft(payload);
  assert.deepEqual(Object.keys(draft), ['reviewer', 'reviewDate', 'decisions']);
  assert.deepEqual(draft.decisions.map(({ name }) => name), ['A', 'B']);
  assert.equal(decisionValid(draft.decisions[0]), false);
  approve(draft.decisions[0]);
  assert.equal(decisionValid(draft.decisions[0]), true);
  draft.decisions[0].checks.attribution = false;
  assert.equal(decisionValid(draft.decisions[0]), false);
});

test('reject and investigation require notes and at least one false check', () => {
  const decision = createDraft(payload).decisions[0];
  for (const check of checks) decision.checks[check] = true;
  for (const status of ['rejected', 'needs-investigation']) {
    decision.status = status;
    decision.notes = '';
    assert.equal(decisionValid(decision), false);
    decision.notes = 'Behöver kontrolleras.';
    assert.equal(decisionValid(decision), false);
    decision.checks.osm_object = false;
    assert.equal(decisionValid(decision), true);
    decision.checks.osm_object = true;
  }
});

test('export stays disabled until reviewer, date, and every record are valid', () => {
  const draft = createDraft(payload);
  assert.equal(exportReady(draft), false);
  draft.reviewer = 'Albin'; draft.reviewDate = '2026-12-14';
  approve(draft.decisions[0]);
  assert.equal(exportReady(draft), false);
  approve(draft.decisions[1]);
  assert.equal(exportReady(draft), true);
  draft.reviewDate = '14/12/2026';
  assert.equal(exportReady(draft), false);
});

test('model creates the exact evidence envelope without a verified key', () => {
  const draft = createDraft(payload);
  draft.reviewer = 'Albin'; draft.reviewDate = '2026-12-14';
  draft.decisions.forEach(approve);
  const evidence = makeEvidence(payload, draft);
  assert.deepEqual(Object.keys(evidence), ['version', 'city', 'batch', 'reviewer', 'reviewDate', 'inputs', 'preview', 'decisions']);
  assert.equal(JSON.stringify(evidence).includes('verified'), false);
  assert.notStrictEqual(evidence.decisions, draft.decisions);
  assert.deepEqual(evidence.decisions[0].evidenceRefs, payload.records[0].evidenceRefs);
});

test('draft restoration accepts only the exact safe model shape', () => {
  const draft = createDraft(payload);
  draft.reviewer = 'Albin';
  draft.reviewDate = '2026-12-14';
  approve(draft.decisions[0]);
  assert.deepEqual(restoreDraft(payload, draft), draft);
  assert.notStrictEqual(restoreDraft(payload, draft), draft);

  const malformed = [
    null,
    [],
    { reviewer: 'Albin', reviewDate: '2026-12-14', decisions: null },
    { ...draft, reviewer: 7 },
    { ...draft, extra: true },
    { ...draft, decisions: draft.decisions.slice(0, 1) },
    { ...draft, decisions: [{ ...draft.decisions[0], name: 'Wrong' }, draft.decisions[1]] },
    { ...draft, decisions: [{ ...draft.decisions[0], checks: null }, draft.decisions[1]] },
    { ...draft, decisions: [{ ...draft.decisions[0], notes: {} }, draft.decisions[1]] },
    { ...draft, decisions: [{ ...draft.decisions[0], evidenceRefs: [] }, draft.decisions[1]] },
  ];
  for (const value of malformed) assert.equal(restoreDraft(payload, value), null);
});

test('model validation is total for malformed same-key storage values', () => {
  for (const value of [null, {}, { status: 'approved' }, { status: 'approved', checks: null, notes: '' }]) {
    assert.doesNotThrow(() => decisionValid(value));
    assert.equal(decisionValid(value), false);
  }
  for (const value of [null, {}, { reviewer: {}, reviewDate: [], decisions: {} }]) {
    assert.doesNotThrow(() => exportReady(value));
    assert.equal(exportReady(value), false);
  }
});

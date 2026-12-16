import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDraft, decisionValid, downloadFilename, exportReady, makeEvidence, restoreDraft } from '../dev/content-review-model.js';

const payload = {
  version: 1,
  contentType: 'area',
  digest: 'a'.repeat(64),
  city: { id: 'lund', name: 'Lund', productName: 'Lundodle' },
  batch: { start: 2, limit: 1, total: 3, names: ['Centrum'] },
  inputs: { bboxSha256: 'a', pendingSha256: 'b', canonicalSha256: 'c', provenanceSha256: 'd', generatedSha256: 'e' },
  preview: { marker: { city: 'lund' }, coverageBounds: [13, 55, 14, 56], artifacts: {} },
  checks: ['identity_source', 'generated_district'],
  records: [{ name: 'Centrum', evidenceRefs: [{ type: 'preview-item', name: 'Centrum', sha256: 'f' }] }],
};

test('kind-aware model creates and validates exact content evidence', () => {
  const draft = createDraft(payload);
  assert.equal(decisionValid(payload, draft.decisions[0]), false);
  draft.reviewer = 'Albin'; draft.reviewDate = '2026-12-14'; draft.decisions[0].status = 'approved';
  for (const check of payload.checks) draft.decisions[0].checks[check] = true;
  assert.equal(decisionValid(payload, draft.decisions[0]), true);
  assert.equal(exportReady(payload, draft), true);
  assert.deepEqual(Object.keys(makeEvidence(payload, draft)), ['version', 'contentType', 'city', 'batch', 'reviewer', 'reviewDate', 'inputs', 'preview', 'decisions']);
  assert.equal(JSON.stringify(makeEvidence(payload, draft)).includes('verified'), false);
  assert.deepEqual(restoreDraft(payload, draft), draft);
});

test('kind-aware download filename is stable and content-specific', () => {
  assert.equal(downloadFilename(payload, '2026-12-14'), 'lund-area-review-2-2-2026-12-14.json');
  assert.equal(downloadFilename({ ...payload, contentType: 'street' }, '2026-12-14'), 'lund-street-review-2-2-2026-12-14.json');
});

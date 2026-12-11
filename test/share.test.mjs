import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sv } from '../src/app/text/sv.mts';

test('report links use the explicit repository and preserve the exact body', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { getElementById: () => ({ addEventListener() {} }) } });
  try {
    const { reportLink } = await import(`../src/app/share.mts?report=${Date.now()}`);
    const malmo = new URL(reportLink('OskarDamkjaer/malmodle', '2026-10-10', 'Test Agent'));
    const lund = new URL(reportLink('owner/lundodle', '2026-10-10', 'Test Agent'));
    assert.equal(malmo.origin + malmo.pathname, 'https://github.com/OskarDamkjaer/malmodle/issues/new');
    assert.equal(lund.origin + lund.pathname, 'https://github.com/owner/lundodle/issues/new');
    assert.equal(malmo.searchParams.get('body'), sv.share.reportBody('2026-10-10', 'Test Agent'));
    assert.equal(lund.searchParams.get('body'), malmo.searchParams.get('body'));
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

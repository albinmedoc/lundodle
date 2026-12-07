import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sv } from '../app/text/sv.mts';

test('share controls keep their exact Swedish states', () => {
  assert.deepEqual(sv.share.state, {
    copied: 'Kopierat ✓',
    failed: 'Kunde inte kopiera',
    idle: 'Kopiera resultat',
  });
});

test('the report body formats the day and browser exactly', () => {
  assert.equal(sv.share.reportBody('2026-10-10', 'Test Browser/1.0'), [
    'Datum: 2026-10-10',
    'Webbläsare: Test Browser/1.0',
    '',
    'Vad blev fel?',
    '',
  ].join('\n'));
});

test('each install prompt keeps its exact wording and interpolates the product name', () => {
  assert.equal(sv.install.prompt.available('Malmödle'), 'Lägg Malmödle på hemskärmen, så är nästa omgång ett tryck bort.');
  assert.equal(sv.install.prompt.ios('Malmödle'), 'Lägg Malmödle på hemskärmen: tryck på Dela och välj Lägg till på hemskärmen.');
  assert.equal(sv.install.prompt.firefox('Malmödle'), 'Lägg Malmödle på hemskärmen: öppna menyn ⋮ och välj Lägg till på startskärmen.');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartDescription, invite, scorePrefix } from '../src/app/chart.mts';

test('score prefixes keep mine precedence and attempt truthiness at the chart call site', () => {
  assert.equal(scorePrefix({ mine: true, attempt: 3 }), 'Du, ');
  assert.equal(scorePrefix({ mine: false, attempt: 3 }), 'Försök 3, ');
  assert.equal(scorePrefix({ attempt: 0 }), '');
  assert.equal(scorePrefix({ attempt: Number.NaN }), '');
  assert.equal(scorePrefix({}), '');
});

test('chart descriptions include replay scores only when the production helper receives them', () => {
  const crowd = { players: 100, you: { total: 640, above: 16, below: 83 } };
  assert.equal(chartDescription(crowd, []), 'Poängen för dagens 100 spelare. Du fick 640 och var bättre än 83\u00a0% av de andra, plats 17. Piltangenterna visar andra poäng.');
  assert.equal(chartDescription(crowd, [500, 550]), 'Poängen för dagens 100 spelare. Du fick 640 och var bättre än 83\u00a0% av de andra, plats 17. Dina omspelningar, som inte räknas: 500, 550. Piltangenterna visar andra poäng.');
});

test('chart sharing sends the exact product title and root URL', async () => {
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const calls = [];
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('https://example.test/result?day=1') });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { share: async (data) => calls.push(data) } });
  try {
    await invite({ textContent: '', dataset: {} }, 'Malmödle');
    assert.deepEqual(calls, [{ title: 'Malmödle', url: 'https://example.test/' }]);
  } finally {
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation);
    else delete globalThis.location;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
  }
});

test('chart sharing clipboard fallback writes the root URL and marks the link done', async () => {
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const written = [];
  const link = { textContent: 'Dela', dataset: {} };
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('https://example.test/result?day=1') });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (text) => written.push(text) } } });
  try {
    await invite(link, 'Lundödle');
    assert.deepEqual(written, ['https://example.test/']);
    assert.equal(link.textContent, 'Länken är kopierad');
    assert.equal(link.dataset.done, '');
  } finally {
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation);
    else delete globalThis.location;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
  }
});
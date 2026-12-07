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

test('the pin hint uses the touch-specific verb for coarse pointers', () => {
  assert.equal(sv.gameFlow.pinHint(true), 'Tryck eller håll inne för att gissa');
});

test('the pin hint uses the click-specific verb for precise pointers', () => {
  assert.equal(sv.gameFlow.pinHint(false), 'Klicka eller håll inne för att gissa');
});

test('question progress formats the current and total question counts', () => {
  assert.equal(sv.gameFlow.questionProgress(2, 5), 'Fråga 2 av 5');
});

test('the map result action keeps its exact label', () => {
  assert.equal(sv.gameFlow.showOnMap, 'Visa på kartan');
});

test('guest descriptions quote the supplied title', () => {
  assert.equal(sv.gameFlow.guestDescription('Mina Malmöminnen'), '”Mina Malmöminnen”');
});

test('guest descriptions fall back when no title is supplied', () => {
  assert.equal(sv.gameFlow.guestDescription(undefined), 'dagens frågor');
});

test('the next button advances while questions remain', () => {
  assert.equal(sv.gameFlow.nextButton(true, false), 'Nästa');
});

test('the next button opens results after the last practice question', () => {
  assert.equal(sv.gameFlow.nextButton(false, true), 'Se resultat');
});

test('the next button opens today’s results after the last daily question', () => {
  assert.equal(sv.gameFlow.nextButton(false, false), 'Se dagens resultat');
});

test('the question loading failure keeps its exact message', () => {
  assert.equal(sv.gameFlow.questionsLoadFailed, 'Frågorna kunde inte laddas');
});

test('result squares announce the target name and score', () => {
  assert.equal(sv.resultScreen.squareLabel('Triangeln', 3), 'Triangeln, 3 poäng');
});

test('the map toggle offers the result while the map is shown', () => {
  assert.equal(sv.resultScreen.mapToggle(true), 'Visa resultatet');
});

test('the map toggle offers the map while results are shown', () => {
  assert.equal(sv.resultScreen.mapToggle(false), 'Visa på kartan');
});

test('practice headers include the selected practice label', () => {
  assert.equal(sv.resultScreen.practiceHeader('Svårt'), 'Övning · Svårt');
});

test('daily headers use the exact Swedish weekday, day, month, and issue format', () => {
  const date = new Date('2026-10-10T12:00:00Z');
  assert.equal(sv.resultScreen.dailyHeader(date, 42), 'lördag 10 oktober · Nr 42');
});

test('maximum score labels include the maximum', () => {
  assert.equal(sv.resultScreen.maximumScore(15), 'av 15');
});

test('maker attribution preserves Swedish quotes and punctuation for titled rounds', () => {
  assert.equal(sv.resultScreen.makerAttribution('Mina Malmöminnen', 'Ada'), '”Mina Malmöminnen”, inskickat av Ada.');
});

test('maker attribution falls back to the untitled wording', () => {
  assert.equal(sv.resultScreen.makerAttribution(undefined, 'Ada'), 'Inskickat av Ada.');
});

test('the replay button returns practice rounds to today’s round', () => {
  assert.equal(sv.resultScreen.replayButton(true), 'Dagens omgång');
});

test('the replay button repeats completed daily rounds', () => {
  assert.equal(sv.resultScreen.replayButton(false), 'Spela igen');
});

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
  const date = new Date(2026, 9, 10, 12);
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

test('map outcomes celebrate an exact hit in the info panel', () => {
  assert.equal(sv.mapReveal.infoOutcome('map', true, 'unused'), 'Mitt i prick.');
});

test('map outcomes report the formatted miss distance in the info panel', () => {
  assert.equal(sv.mapReveal.infoOutcome('map', false, '250 m'), '250 m bort.');
});

test('choice outcomes confirm a right answer in the info panel', () => {
  assert.equal(sv.mapReveal.infoOutcome('choice', true, 'unused'), 'Rätt.');
});

test('choice outcomes report the selected wrong answer in the info panel', () => {
  assert.equal(sv.mapReveal.infoOutcome('choice', false, 'Möllevångstorget'), 'Du svarade Möllevångstorget.');
});

test('photo credits include the author and licence', () => {
  assert.equal(sv.mapReveal.photoCredit('Ada', 'CC BY 4.0'), 'Foto: Ada, CC BY 4.0');
});

test('single-location summaries use the singular wording and supplied location label', () => {
  assert.equal(sv.mapReveal.branchSummary('Stortorget', 1, 'Malmö'), 'Stortorget finns på ett ställe i Malmö.');
});

test('multi-location summaries use the count and plural wording', () => {
  assert.equal(sv.mapReveal.branchSummary('Kungsgatan', 3, 'Lund'), 'Kungsgatan finns på 3 ställen i Lund.');
});

test('outside-region summaries append the selected branch warning', () => {
  assert.equal(sv.mapReveal.branchSummary('Kungsgatan', 3, 'Malmö', 'Malmö'), 'Kungsgatan finns på 3 ställen i Malmö. Den du pekade ut ligger utanför Malmö.');
});

test('point verdicts celebrate an exact hit without a period', () => {
  assert.equal(sv.mapReveal.pointVerdict(true, 'unused'), 'Mitt i prick');
});

test('point verdicts report the formatted miss distance without a period', () => {
  assert.equal(sv.mapReveal.pointVerdict(false, '1,2 km'), '1,2 km bort');
});

test('map hit explanations identify the selected location', () => {
  assert.equal(sv.mapReveal.hitExplanation('Ribersborg'), 'Det där var Ribersborg.');
});

test('choice verdicts prefer the right label over a positive score', () => {
  assert.equal(sv.choiceReveal.verdict(true, 1), 'Rätt');
});

test('choice verdicts use the near label for a positive partial score', () => {
  assert.equal(sv.choiceReveal.verdict(false, 1), 'Nära');
});

test('choice verdicts use the wrong label for a zero score', () => {
  assert.equal(sv.choiceReveal.verdict(false, 0), 'Fel');
});

test('right identify explanations name the target', () => {
  assert.equal(sv.choiceReveal.identifyExplanation(true, 'Triangeln', 'unused'), 'Det är Triangeln.');
});

test('wrong identify explanations contrast the target and choice', () => {
  assert.equal(sv.choiceReveal.identifyExplanation(false, 'Triangeln', 'Möllevångstorget'), 'Det är Triangeln, inte Möllevångstorget.');
});

test('route explanations name both endpoints', () => {
  assert.equal(sv.choiceReveal.routeExplanation('Linje 1', 'Centralen', 'Värnhem'), 'Linje 1 går från Centralen till Värnhem.');
});

test('wrong route explanations use the shared wrong-choice wording', () => {
  assert.equal(sv.choiceReveal.identifyExplanation(false, 'Linje 1', 'Linje 2'), 'Det är Linje 1, inte Linje 2.');
});

test('right neighbour explanations name the target side and origin', () => {
  assert.equal(sv.choiceReveal.neighbourExplanation('Rådmansvången', 'Triangeln', 'norr'), 'Direkt norr om Triangeln ligger Rådmansvången.');
});

test('wrong neighbour explanations append the chosen location side when known', () => {
  assert.equal(sv.choiceReveal.neighbourExplanation('Rådmansvången', 'Triangeln', 'norr', 'Möllevången', 'söder'), 'Direkt norr om Triangeln ligger Rådmansvången. Möllevången ligger söder om Triangeln.');
});

test('wrong neighbour explanations omit chosen location detail when its side is unknown', () => {
  assert.equal(sv.choiceReveal.neighbourExplanation('Rådmansvången', 'Triangeln', 'norr', 'Möllevången', undefined), 'Direkt norr om Triangeln ligger Rådmansvången.');
});

test('point prompts ask for the supplied name without a region', () => {
  assert.equal(sv.questions.pointPrompt('Triangeln'), 'Var ligger Triangeln?');
});

test('point prompts include the supplied region', () => {
  assert.equal(sv.questions.pointPrompt('Triangeln', 'Innerstaden'), 'Var ligger Triangeln i Innerstaden?');
});

test('point prompts preserve a present region with an empty name', () => {
  assert.equal(sv.questions.pointPrompt('Triangeln', ''), 'Var ligger Triangeln i ?');
});

test('identify prompts keep their exact wording', () => {
  assert.equal(sv.questions.identifyPrompt, 'Vad ligger här?');
});

test('neighbour prompts interpolate side and origin', () => {
  assert.equal(sv.questions.neighbourPrompt('norr', 'Triangeln'), 'Vilket område ligger direkt norr om Triangeln?');
});

test('route prompts interpolate both endpoints', () => {
  assert.equal(sv.questions.routePrompt('Centralen', 'Värnhem'), 'Vilken gata går från Centralen till Värnhem?');
});

test('read-more labels keep their exact wording', () => {
  assert.deepEqual(sv.questions.readMore, {
    source: 'Läs mer',
    maps: 'Google Maps',
  });
});

test('daily share results include product, day, score, squares and URL', () => {
  assert.equal(sv.daily.shareResult('Malmödle', '2026-10-10', 150, 300, '🟩🟧🟥', 'https://example.org'), [
    'Malmödle 2026-10-10',
    '150/300',
    '🟩🟧🟥',
    'https://example.org',
  ].join('\n'));
});

test('daily share results omit an absent URL', () => {
  assert.equal(sv.daily.shareResult('Malmödle', '2026-10-10', 150, 300, '🟩🟧🟥'), [
    'Malmödle 2026-10-10',
    '150/300',
    '🟩🟧🟥',
  ].join('\n'));
});

test('daily verdict entries keep all praise and tomorrow copy', () => {
  assert.deepEqual(sv.daily.verdict.copy, {
    excellent: { praise: 'Snyggt!', tomorrow: 'Välkommen tillbaka imorgon.' },
    great: { praise: 'Riktigt bra!', tomorrow: 'Ses imorgon.' },
    good: { praise: 'Bra jobbat!', tomorrow: 'Ny omgång imorgon.' },
    progress: { praise: 'På god väg.', tomorrow: 'Försök igen imorgon.' },
    practice: { praise: 'Öva en gång till.', tomorrow: 'Försök igen imorgon.' },
  });
});

test('non-daily verdicts use praise for every copy entry', () => {
  for (const copy of Object.values(sv.daily.verdict.copy)) {
    assert.equal(sv.daily.verdict.format(copy, false, false), copy.praise);
  }
});

test('daily verdicts combine praise and tomorrow copy when enabled', () => {
  for (const copy of Object.values(sv.daily.verdict.copy)) {
    assert.equal(sv.daily.verdict.format(copy, true, true), `${copy.praise} ${copy.tomorrow}`);
  }
});

test('the lowest daily verdict uses only the tomorrow sentence', () => {
  const copy = sv.daily.verdict.copy.practice;
  assert.equal(sv.daily.verdict.format(copy, true, false), copy.tomorrow);
});

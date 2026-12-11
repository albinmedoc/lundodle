import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sv } from '../src/app/text/sv.mts';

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

test('crowd rank and number-word tables keep their exact Swedish entries', () => {
  assert.deepEqual(sv.crowd.rank.best, ['Bäst', 'Näst bäst', 'Tredje bäst', 'Fjärde bäst', 'Femte bäst', 'Sjätte bäst', 'Sjunde bäst', 'Åttonde bäst', 'Nionde bäst', 'Tionde bäst']);
  assert.deepEqual(sv.crowd.rank.ordinal, ['första', 'andra', 'tredje', 'fjärde', 'femte', 'sjätte', 'sjunde', 'åttonde', 'nionde', 'tionde']);
  assert.deepEqual(sv.crowd.numberWords, ['noll', 'en', 'två', 'tre', 'fyra', 'fem', 'sex', 'sju', 'åtta', 'nio', 'tio', 'elva', 'tolv']);
});

test('crowd copy formats other players in singular and plural', () => {
  assert.equal(sv.crowd.others.one('en'), 'en annan');
  assert.equal(sv.crowd.others.many('fyra'), 'fyra andra');
});

test('crowd unlock reasons keep every exact variant', () => {
  assert.equal(sv.crowd.unlocked.wrap(sv.crowd.unlocked.perfect('1 000')), 'Upplåst idag, eftersom du fick 1 000 poäng.');
  assert.equal(sv.crowd.unlocked.wrap(sv.crowd.unlocked.streak('25')), 'Upplåst idag, eftersom du har spelat 25 dagar i rad.');
  assert.equal(sv.crowd.unlocked.wrap(sv.crowd.unlocked.top), 'Upplåst idag, eftersom du är bland den bästa procenten.');
});

test('crowd waiting copy preserves paused, recent and peek spacing', () => {
  const when = sv.crowd.waiting.whenMany('sju');
  assert.equal(when, 'när sju till har spelat.');
  assert.equal(sv.crowd.waiting.paused(when), 'Statistiken visas när sju till har spelat.');
  assert.equal(sv.crowd.waiting.automatic(when, sv.crowd.waiting.recent.peek('Fyra andra')), 'Statistiken visas automatiskt när sju till har spelat.\nFyra andra spelade klart senaste kvarten. ');
  assert.equal(sv.crowd.waiting.automatic(when, sv.crowd.waiting.recent.wait('Fyra andra')), 'Statistiken visas automatiskt när sju till har spelat.\nFyra andra spelade klart senaste kvarten.');
  assert.equal(sv.crowd.waiting.automatic(when, sv.crowd.waiting.later.peek), 'Statistiken visas automatiskt när sju till har spelat.\nKika in igen om en stund, eller ');
  assert.equal(sv.crowd.waiting.automatic(when, sv.crowd.waiting.later.wait), 'Statistiken visas automatiskt när sju till har spelat.\nKika in igen om en stund.');
  assert.equal(sv.crowd.waiting.invite('Malmödle'), 'Dela Malmödle med en vän');
  assert.deepEqual(sv.crowd.waiting.earlyRecent, { link: 'Visa ändå', after: '?' });
  assert.deepEqual(sv.crowd.waiting.earlyLater, { link: 'visa ändå', after: '?' });
});

test('crowd paused, place, rank and field copy keeps exact wording', () => {
  assert.deepEqual(sv.crowd.paused('14:32'), { text: 'Automatisk uppdatering pausad 14:32', button: 'Uppdatera' });
  assert.equal(sv.crowd.place.namedFallback('23'), 'Plats 23');
  assert.equal(sv.crowd.place.sharedNamed('första'), 'Delad förstaplats');
  assert.equal(sv.crowd.place.sharedFallback('12'), 'Delad 12:e plats');
  assert.equal(sv.crowd.place.of('tolv'), 'av tolv spelare idag.');
  assert.equal(sv.crowd.place.withTies('två andra', 'av 250 spelare idag.'), 'Med två andra, av 250 spelare idag.');
  assert.equal(sv.crowd.rank.label.untied('2'), 'plats 2');
  assert.equal(sv.crowd.rank.label.tied('3'), 'delad plats 3');
  assert.deepEqual(sv.crowd.field.bands, {
    veryBest: 'Bland de allra bästa', best: 'Bland de bästa', topQuarter: 'Översta fjärdedelen', topThird: 'Översta tredjedelen', upperHalf: 'Övre halvan', lowerHalf: 'Undre halvan', bottomThird: 'Understa tredjedelen', bottomQuarter: 'Understa fjärdedelen',
  });
  assert.equal(sv.crowd.field.total('200'), 'Totalt 200 spelare idag.');
});

test('crowd aside, strongest and practice copy stays generic over names', () => {
  assert.deepEqual(sv.crowd.aside, { best: 'snyggt jobbat', low: 'men du är säkert bra på annat' });
  assert.deepEqual(sv.crowd.strongest('Möllan', '67 %'), { kicker: 'Din starkaste fråga', text: 'Möllan gick bättre för dig än för 67 % av spelarna.' });
  assert.deepEqual(sv.crowd.practice('Malmödle'), { kicker: 'Tips', before: 'Prova Malmödles ', link: 'övningsläge', after: '.' });
});

test('crowd highlight copy covers exact and near variants', () => {
  assert.deepEqual(sv.crowd.highlight.kicker, { exact: 'Mitt i prick', near: 'Nära nog' });
  assert.equal(sv.crowd.highlight.exactFirst('Möllan'), 'Du är först med att pricka Möllan idag.');
  assert.equal(sv.crowd.highlight.exactFew('fyra', 'Möllan'), 'Du är en av fyra som prickat Möllan idag.');
  assert.equal(sv.crowd.highlight.exactShare('20 %', 'Möllan'), 'Du hör till de 20 % som prickat Möllan idag.');
  assert.equal(sv.crowd.highlight.exactDetail('61'), 'Ni är 61 stycken.');
  assert.equal(sv.crowd.highlight.nearest('Möllan'), 'Du var närmast Möllan av alla idag.');
  assert.equal(sv.crowd.highlight.noneCloser('Möllan'), 'Ingen var närmare Möllan än du.');
  assert.equal(sv.crowd.highlight.fewCloser('en spelare', 'Möllan'), 'Bara en spelare var närmare Möllan än du.');
  assert.equal(sv.crowd.highlight.nearShare('93 %', 'Möllan'), 'Du var närmare Möllan än 93 % av spelarna idag.');
  assert.equal(sv.crowd.highlight.alike('Tre andra'), 'Tre andra var lika nära.');
  assert.equal(sv.crowd.highlight.closerDetail('107'), 'Bara 107 var närmare.');
});

test('chart sharing and score labels preserve exact visible copy', () => {
  assert.equal(sv.chart.shareTitle('Malmödle'), 'Malmödle');
  assert.equal(sv.chart.copiedLink, 'Länken är kopierad');
  assert.equal(sv.chart.scorePrefix.mine, 'Du, ');
  assert.equal(sv.chart.scorePrefix.attempt(3), 'Försök 3, ');
  assert.equal(sv.chart.scorePrefix.plain, '');
  assert.equal(sv.chart.spokenScore('Försök 3, ', 450, '72 %'), 'Försök 3, 450 poäng: bättre än 72 %');
  assert.equal(sv.chart.tryLabel(2), 'försök 2');
});

test('chart descriptions include replay scores only when present', () => {
  assert.equal(sv.chart.description(100, 640, '83 %', 'plats 17'), 'Poängen för dagens 100 spelare. Du fick 640 och var bättre än 83 % av de andra, plats 17. Piltangenterna visar andra poäng.');
  const replay = sv.chart.replayDescription('500, 550');
  assert.equal(sv.chart.description(100, 640, '83 %', 'plats 17', replay), 'Poängen för dagens 100 spelare. Du fick 640 och var bättre än 83 % av de andra, plats 17. Dina omspelningar, som inte räknas: 500, 550. Piltangenterna visar andra poäng.');
});

test('chart markers, comparison and invite arrow keep their exact copy', () => {
  assert.equal(sv.chart.you, 'Du');
  assert.equal(sv.chart.betterThan('83 %'), 'Bättre än 83 %');
  assert.equal(sv.chart.invite('Dela Malmödle med en vän'), 'Dela Malmödle med en vän →');
});

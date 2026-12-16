import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cityContext } from '../scripts/lib/city.mts';

const expectedAreas = {
  Brunnshög: ['Brunnshög ligger vid forskningsanläggningarna MAX IV och ESS, där stadsutveckling möter jordbrukslandskap. I området finns Brunnshögs gård från 1800-talet.', 'https://lund.se/stadsutveckling-och-trafik/stadsutvecklingsomraden/brunnshog'],
  Gastelyckan: ['Gastelyckan ligger i Lunds sydöstra utkant mellan E22, Dalbyvägen och Råbyvägen. Företagsområdet började byggas ut 1975 och präglas av låg bebyggelse, breda gator och stora parkeringsytor.', 'https://bevaringsprogram.lund.se/wiki/Gastelyckan_-_Industrimilj%C3%B6er_i_Lunds_kommun'],
  Gunnesbo: ['Gunnesbo ligger väster om Västkustbanan med företagsområdet i söder och jordbrukslandskap i norr. Bostadsområdet började byggas kring 1980 och grupperades i trafikseparerade enklaver kring grönytor.', 'https://bevaringsprogram.lund.se/wiki/Gunnesbo_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  'Ideon Pålsjö': ['Ideon och Pålsjö sträcker sig mellan E22 i öster och Tekniska högskolan i väster. Forskarbyn Ideon började växa fram 1983.', 'https://bevaringsprogram.lund.se/wiki/Ideon_-_P%C3%A5lsj%C3%B6_-_Industrimilj%C3%B6er_i_Lunds_kommun'],
  Klostergården: ['Klostergården ligger söder om centrum, mellan Södra stambanan och Stattenavägen. Området byggdes 1962–68 med skivhus och lägre lamellhus kring stora bilfria gårdar och parkstråk.', 'https://bevaringsprogram.lund.se/wiki/Klosterg%C3%A5rden_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  Kobjer: ['Kobjer byggdes huvudsakligen 1954–58 på en höjd i västra Lund. Gula trevåningshus längs gatorna möter villor och radhus, med Kobjersparken och ett litet stadsdelstorg i området.', 'https://bevaringsprogram.lund.se/wiki/Kobjer_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  Linero: ['Linero ligger mellan Sandbyvägen, Dalbyvägen och jordbrukslandskapet i öster. Den kuperade och gröna stadsdelen byggdes främst kring 1970–73 med lamellhus, radhus, kedjehus och villor.', 'https://bevaringsprogram.lund.se/wiki/Linero_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  'Mårtens fälad': ['Mårtens fälad byggdes 1962–68 på tidigare jordbruksmark i dåtidens östra stadsutkant. Trädgårdsstaden består främst av småhus och grupphus med bilfria grönytor mellan bostäderna.', 'https://bevaringsprogram.lund.se/wiki/M%C3%A5rtens_F%C3%A4lad_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  Möllevången: ['Möllevången ligger norr om Norra kyrkogården och växte ut från 1950-talet. Här möts Drottningstadens flerbostadshus, 1960-talets lamellhus och radhus samt sammanbindande grönstråk.', 'https://bevaringsprogram.lund.se/wiki/M%C3%B6llev%C3%A5ngen_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  Nilstorp: ['Nilstorp ligger söder om innerstaden och blandar villor, radhus, studentbostäder och flerbostadshus. Här finns också det stora koloniområdet Täppan, anlagt på 1910-talet.', 'https://bevaringsprogram.lund.se/wiki/Nilstorp_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  'Norra Fäladen': ['Norra Fäladen planerades på 1960-talet som en ny och komplett stadsdel. Låg bebyggelse, många radhus och villor samt parkstråk mot Sankt Hans backar präglar området.', 'https://bevaringsprogram.lund.se/wiki/Norra_F%C3%A4laden_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  'Norra innerstaden': ['Norra innerstaden kallas ibland stenstaden och präglas av flervåningshus i sten. Husen direkt norr om Clemenstorget är särskilt karaktäristiska.', 'https://lundanamn.lund.se/wiki/Kategori:Norra_innerstaden'],
  'Norra universitetsområdet': ['Norra universitetsområdet har fått sitt namn för att skilja området från universitetets äldre miljöer inne i staden.', 'https://lundanamn.lund.se/wiki/Kategori%3ANorra_universitetsomr%C3%A5det'],
  Nöbbelöv: ['Nöbbelöv avgränsas av Västkustbanan i väster och Kävlingevägen i öster, med åkermark norrut. Stadsdelens utbyggnad startade 1972 på tidigare jordbruksmark.', 'https://bevaringsprogram.lund.se/wiki/N%C3%B6bbel%C3%B6v_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  Papegojelyckan: ['Mellan Fjelievägen och Trollebergsvägen blandar Papegojelyckan småhus, villor och punkthus. Här ligger också Folkparken och studentområdet Vildanden.', 'https://lundanamn.lund.se/wiki/Papegojelyckan'],
  Pilsåker: ['Pilsåker är ett handelspräglat område kring Nova Lund, där vägar och stora parkeringsytor dominerar. Nyare byggnader används främst för handel.', 'https://bevaringsprogram.lund.se/wiki/Pils%C3%A5ker_-_Industrimilj%C3%B6er_i_Lunds_kommun'],
  Professorsstaden: ['Professorsstaden präglas av villor och stora enfamiljshus som växte fram när universitetet expanderade i början av 1900-talet. Botaniska trädgården ligger i stadsdelen.', 'https://lundanamn.lund.se/wiki/Professorsstaden'],
  Råbyholm: ['Råbyholm är ett industriområde mellan E22 och Malmövägen, starkt präglat av Tetra Pak. I norr finns rester av Carl Otto Borgs gård, som gav området dess namn.', 'https://bevaringsprogram.lund.se/wiki/R%C3%A5byholm_-_Norrakn%C3%A4storpsv%C3%A4gen_-_Industrimilj%C3%B6er_i_Lunds_kommun'],
  Råbylund: ['Råbylund har fått namn efter Råbylunds gård. Bland stadsdelens gröna och vattennära platser finns Råbysjön, Råby sjöpark och Mariaparken.', 'https://lundanamn.lund.se/wiki/R%C3%A5bylund'],
  Rådmansvången: ['Rådmansvången ligger söder om Trollebergsvägen med Rådmansgatan i öster. Järnvägarna och Ringvägen har förändrat det äldre landskapet så starkt att de gamla gränserna är svåra att följa.', 'https://bevaringsprogram.lund.se/wiki/R%C3%A5dmansv%C3%A5ngen_och_Pilelyckan'],
  'Sankt Lars': ['Sankt Lars är ett tidigare sjukhusområde i södra Lund, planerat med vårdpaviljonger i en stor park. Bebyggelsen speglar flera skeden i den svenska institutionsvårdens utveckling.', 'https://bevaringsprogram.lund.se/wiki/Sankt_Lars_sjukhus'],
  Stadskärnan: ['Stadskärnan omfattar området innanför de gamla vallarna och hålls samman av sitt medeltida gatunät. Slutna kvarter och hus från flera århundraden skiljer den från yngre stadsdelar.', 'https://bevaringsprogram.lund.se/wiki/Inledning_%28innanf%C3%B6r_vallarna%29'],
  Stampelyckan: ['Stampelyckan ligger söder om Dalbyvägen mellan Ulrikedal och motorvägen. Den äldre odlingsmarken började bebyggas med gårdar på 1860-talet och fick senare egnahem, funkishus och villor.', 'https://bevaringsprogram.lund.se/wiki/Stampelyckan'],
  Stångby: ['Stångby växte fram som stationssamhälle sedan stationen öppnade 1901. Orten fick först en tydlig radbykaraktär väster om järnvägen och utvecklades sedan till handels- och hantverksort.', 'https://bevaringsprogram.lund.se/wiki/St%C3%A5ngby_stationssamh%C3%A4lle'],
  'Södra innerstaden': ['Direkt söder om stadskärnan ligger en stadsdel som växte med industrialiseringen. Här finns Stadsparken, äldre flervåningskvarter och ny tät bebyggelse på tidigare industri- och järnvägsmark.', 'https://lundanamn.lund.se/wiki/S%C3%B6dra_innerstaden'],
  Tuna: ['Tuna ligger högt i nordöstra Lund och byggdes främst ut kring 1960 på tidigare jordbruksmark. Här möts tiovånings skivhus, studentbostäder och gröna småhusområden.', 'https://bevaringsprogram.lund.se/wiki/Tuna_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
  Vallkärra: ['Vallkärra består av två sammanvuxna medeltida byar, Vallkärra och Vallkärratorn, strax sydväst om Stångby. Kyrkan ligger i den äldre bykärnan, medan skiftena flyttade ut många gårdar.', 'https://bevaringsprogram.lund.se/wiki/Vallk%C3%A4rra_%26_Vallk%C3%A4rratorn'],
  'Västra innerstaden': ['Västra innerstaden ligger direkt väster om Södra stambanan. Området började tidigt bebyggas längs gator och i kvarter och har länge varit mest känt som Väster.', 'https://lundanamn.lund.se/wiki/V%C3%A4stra_innerstaden'],
  'Östra Torn': ['Östra Torn växte från en medeltida bondby till stadsdel från slutet av 1960-talet. Den gamla byn sparades och låg bebyggelse grupperades kring den, medan motorvägen blev en barriär mot resten av Lund.', 'https://bevaringsprogram.lund.se/wiki/%C3%96stra_Torn_-_H%C3%A4r_bor_man_-_Bostadsomr%C3%A5den_i_Lunds_kommun_1945-2005'],
};

const areaNames = Object.keys(expectedAreas);
const reviewFields = ['access_date', 'attribution', 'editorial_decision', 'geometry_source', 'license_reuse_basis', 'license_reuse_status', 'name', 'source_urls'];
const currentAreaStatusSource = 'https://lundanamn.lund.se/wiki/Omr%C3%A5desindelning';

test('Lund has researched pending areas with exact canonical descriptions and no obsolete Norränga record', () => {
  const context = cityContext('lund');
  const pending = JSON.parse(readFileSync(context.cityPath('learn/pending.json'), 'utf8'));
  const about = JSON.parse(readFileSync(context.cityPath('learn/about.json'), 'utf8'));
  assert.deepEqual(pending.areas, areaNames);
  assert.equal(pending.areas.includes('Norränga'), false);
  assert.deepEqual(Object.keys(about), ['areas']);
  assert.deepEqual(Object.keys(about.areas), areaNames);
  for (const [name, [text, source]] of Object.entries(expectedAreas)) {
    assert.deepEqual(about.areas[name], { text, source, verified: false }, name);
  }
});

test('every pending Lund area has strict city-owned provenance and remains separate from core and release', () => {
  const context = cityContext('lund');
  const pending = JSON.parse(readFileSync(context.cityPath('learn/pending.json'), 'utf8'));
  const review = JSON.parse(readFileSync(context.cityPath('editorial/area-review.json'), 'utf8'));
  const core = JSON.parse(readFileSync(context.cityPath('learn/core.json'), 'utf8'));
  assert.deepEqual(Object.keys(review), ['version', 'areas']);
  assert.equal(review.version, 1);
  assert.deepEqual(review.areas.map(({ name }) => name), pending.areas);
  assert.deepEqual(core.core.areas, []);
  assert.deepEqual(JSON.parse(readFileSync('cities/released.json', 'utf8')), ['malmo']);
  for (const record of review.areas) {
    const source = expectedAreas[record.name]?.[1];
    assert.ok(source, record.name);
    assert.deepEqual(Object.keys(record).sort(), reviewFields, record.name);
    assert.ok(record.source_urls.includes(source), record.name);
    assert.ok(record.source_urls.includes(currentAreaStatusSource), record.name);
    assert.ok(record.source_urls.includes('https://www.openstreetmap.org/copyright'), record.name);
    assert.equal(record.access_date, '2026-12-16', record.name);
    assert.deepEqual(record.geometry_source, { kind: 'generated-district', name: record.name }, record.name);
    assert.equal(record.license_reuse_status, 'confirmed', record.name);
    assert.match(record.license_reuse_basis, /no source prose or media is redistributed.*district geometry is OSM-derived.*ODbL attribution/i, record.name);
    assert.deepEqual(record.attribution, {
      text: '© OpenStreetMap contributors',
      license: 'ODbL 1.0',
      url: 'https://www.openstreetmap.org/copyright',
      placement: 'Per-record provenance; retain visible OpenStreetMap contributor attribution wherever OSM-derived district geometry is redistributed.',
    }, record.name);
    assert.equal(record.editorial_decision, 'current-area status checked against Lund municipality classification; Norränga excluded as withdrawn; original Swedish description independently researched; pending fresh preview and manual evidence review', record.name);
  }
});

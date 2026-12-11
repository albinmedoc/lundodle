import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sourceFor } from './strip.mts';
import type { Item, Position, Question, QuestionType } from '../../src/types/game.ts';
import type { Quiz } from '../../src/types/data.ts';
import type { GameCityConfig, RuntimeCityConfig } from '../../src/types/city.ts';
import { assertQuizCity } from './quiz.mts';
import { cityContext, readGeneratedText } from './city.mts';
import type { CityContext } from './city.mts';

type Game = { dailySet: (city: GameCityConfig, items: Item[], key: string, decoys?: Quiz['decoys'], made?: Quiz['made']) => Question[], TYPES: Record<string, QuestionType> };
type Proof = { quiz: string, all: string, quizPath: string, allPath: string, days: Record<string, string> };
type ProofOptions = { allowLegacyMissingCityName?: boolean };
type ProofSources = { daily: string, questions: string };

const AHEAD = 365;
const TAPS: Position[] = [[0, 0], [0.002, 0.001], [0.01, -0.006], [-0.04, 0.02]];
const LEGACY_RUNTIME_CITY_FIELDS = ['id', 'productName', 'seedNamespace', 'dates', 'domain', 'repository', 'storageNamespace'];

const sha = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

function plain(value: any): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((k) => [k, plain(value[k])]));
}

function day({ dailySet, TYPES }: Game, quiz: Quiz, key: string) {
  const items = quiz.items.filter((it) => !it.since || it.since <= key);
  return dailySet(quiz.city, quiz.items, key, quiz.decoys ?? [], quiz.made).map((q) => {
    const type = TYPES[q.type];
    const answers = type.input === 'map'
      ? TAPS.map(([x, y]): Position => [q.target.point[0] + x, q.target.point[1] + y])
      : q.options!.map((o: any) => o.name ?? o);
    return plain({
      q,
      prompt: type.prompt(q),
      view: type.view(q),
      showing: type.showing(q),
      grades: answers.map((a: Position | string) => type.grade(q, a, items)),
    });
  });
}

export function dataPaths(context: CityContext): string[] {
  return ['city.json', 'bbox.json', 'learn', 'places'].map((file) => context.cityPath(file).slice(context.root.length + 1));
}

function normalizedQuiz(parsed: any, selected: RuntimeCityConfig, { allowLegacyMissingCityName = false }: ProofOptions): Quiz {
  const city = parsed?.city;
  const legacy = allowLegacyMissingCityName
    && city && typeof city === 'object' && !Array.isArray(city)
    && !Object.hasOwn(city, 'cityName')
    && Object.keys(city).length === LEGACY_RUNTIME_CITY_FIELDS.length
    && LEGACY_RUNTIME_CITY_FIELDS.every((field) => Object.hasOwn(city, field));
  const candidate = legacy ? { ...parsed, city: { ...city, cityName: selected.cityName } } : parsed;
  return { ...candidate, city: assertQuizCity(candidate, selected) };
}

async function proofWithSources(root: string, today: string, selected: RuntimeCityConfig, sources: ProofSources, options: ProofOptions): Promise<Proof> {
  const context = cityContext(selected.id, root);
  const quizPath = `build/${selected.id}/data/quiz.json`;
  const allPath = `build/${selected.id}/data/quiz-all.json`;
  const quizText = readGeneratedText(context, quizPath);
  const allText = readGeneratedText(context, allPath);
  const parsed = JSON.parse(quizText);
  const parsedAll = JSON.parse(allText);
  const quiz = normalizedQuiz(parsed, selected, options);
  const all = normalizedQuiz(parsedAll, selected, options);
  const load = (file: string) => import(pathToFileURL(sourceFor(resolve(root, file))!).href);
  const { dailySet, laterKey } = await load(sources.daily);
  const { TYPES } = await load(sources.questions);
  const months: Record<string, ReturnType<typeof createHash>> = {};
  for (let key = quiz.city.dates.launch; key <= laterKey(today, AHEAD); key = laterKey(key, 1)) {
    const month = key.slice(0, 7);
    months[month] ??= createHash('sha256');
    months[month].update(JSON.stringify(day({ dailySet, TYPES }, quiz, key)));
  }
  return {
    quiz: sha(JSON.stringify(quiz)),
    all: sha(JSON.stringify(all)),
    quizPath,
    allPath,
    days: Object.fromEntries(Object.entries(months).map(([m, h]) => [m, h.digest('hex').slice(0, 16)])),
  };
}

export function proofOf(root: string, today: string, selected: RuntimeCityConfig, options: ProofOptions = {}): Promise<Proof> {
  return proofWithSources(root, today, selected, { daily: 'src/app/daily.mjs', questions: 'src/app/questions.mjs' }, options);
}

export function proofOfHistoricalAppLayout(root: string, today: string, selected: RuntimeCityConfig, options: ProofOptions = {}): Promise<Proof> {
  return proofWithSources(root, today, selected, { daily: 'app/daily.mjs', questions: 'app/questions.mjs' }, options);
}

export function differs(before: Proof, after: Proof): string[] {
  const out: string[] = [];
  if (before.quiz !== after.quiz) out.push(after.quizPath);
  if (before.all !== after.all) out.push(after.allPath);
  for (const month of new Set([...Object.keys(before.days), ...Object.keys(after.days)])) {
    if (before.days[month] !== after.days[month]) out.push(`what is asked, shown or scored in ${month}`);
  }
  return out;
}

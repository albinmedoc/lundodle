import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dailySet, laterKey, setId } from '../../src/app/daily.mts';
import type { Played, Quiz } from '../../src/types/data.ts';
import { readJson } from './args.mts';
import type { CityContext } from './city.mts';
import { runtimeCityConfig } from './city.mts';
import { assertQuizCity, quizCity } from './quiz.mts';

const SCRIPT_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const BUILD_QUIZ = resolve(SCRIPT_ROOT, 'scripts/build-quiz.mjs');

export function buildQuiz(context: CityContext, out: string, ...extra: string[]): Quiz {
  try {
    execFileSync(process.execPath, [BUILD_QUIZ, '--city', context.config.id, '--city-root', context.root, '--out', out, ...extra], { cwd: SCRIPT_ROOT, stdio: 'pipe' });
  } catch (err) {
    throw new Error(`the quiz does not build:\n${String((err as { stderr: unknown }).stderr).trim()}`);
  }
  const quiz = readJson(out) as Quiz;
  return { ...quiz, city: assertQuizCity(quiz, runtimeCityConfig(context.config)) };
}

const asked = (quiz: Quiz, day: string): string => JSON.stringify(dailySet(quiz.city, quiz.items, day, quiz.decoys, quiz.made)
  .map((q) => [q.type, q.target.name, q.side, q.from?.name, q.to?.name, q.region?.name, q.options?.map((o: any) => o.name ?? o)]));

export function untouched(before: Quiz, after: Quiz, played: Played, today: string, first: string): void {
  before = { ...before, city: quizCity(before) };
  after = { ...after, city: quizCity(after) };
  const changed = Object.entries(played).filter(([day, id]) => setId(dailySet(after.city, after.items, day, after.decoys, after.made)) !== id).map(([day]) => day);
  if (changed.length) throw new Error(`these days already played would change: ${changed.join(', ')}`);
  const sooner: string[] = [];
  for (let day = today; day < first; day = laterKey(day, 1)) if (asked(before, day) !== asked(after, day)) sooner.push(day);
  if (sooner.length) throw new Error(`these days before ${first} would ask something else: ${sooner.join(', ')}`);
}

import { dailySet, laterKey, setId } from '../../src/app/daily.mts';
import type { Played, Quiz } from '../../src/types/data.ts';
import { quizCity } from './quiz.mts';

export const PLAYED = 'learn/played.json';

export function pin(quiz: Quiz, days: Played, today: string): Played {
  const city = quizCity(quiz);
  const out = { ...days };
  for (let day = city.dates.launch; day <= today; day = laterKey(day, 1)) out[day] ??= setId(dailySet(city, quiz.items, day, quiz.decoys, quiz.made));
  return out;
}

export const pinned = (days: Played): string => `${JSON.stringify({ days }, null, 2)}\n`;

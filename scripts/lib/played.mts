import { dailySet, laterKey, setId } from '../../app/daily.mts';
import type { Played, Quiz } from '../../types/data.ts';

export const PLAYED = 'learn/played.json';

export function pin(quiz: Quiz, days: Played, today: string): Played {
  const out = { ...days };
  for (let day = quiz.city.dates.launch; day <= today; day = laterKey(day, 1)) out[day] ??= setId(dailySet(quiz.city, quiz.items, day, quiz.decoys, quiz.made));
  return out;
}

export const pinned = (days: Played): string => `${JSON.stringify({ days }, null, 2)}\n`;

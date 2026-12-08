import { dailySet, laterKey, setId } from '../../app/daily.mts';
import type { Quiz } from '../../types/data.ts';

export const AHEAD = 60;

const idOn = (quiz: Quiz, day: string): string => {
  try { return setId(dailySet(quiz.city, quiz.items, day, quiz.decoys ?? [], quiz.made)); } catch (err) { return `error: ${(err as Error).message}`; }
};

export function behind(live: Quiz, main: Quiz, today: string, days = AHEAD): string[] {
  const out: string[] = [];
  for (let i = 0; i <= days; i++) {
    const day = laterKey(today, i);
    if (idOn(live, day) !== idOn(main, day)) out.push(day);
  }
  return out;
}

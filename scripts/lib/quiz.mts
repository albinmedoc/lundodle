import { validateRuntimeCity } from '../../app/city.mts';
import type { Quiz } from '../../types/data.ts';

export function quizCity(quiz: Pick<Quiz, 'city'>) {
  try {
    return validateRuntimeCity(quiz?.city);
  } catch (err) {
    throw new Error(`invalid quiz city: ${(err as Error).message}`);
  }
}
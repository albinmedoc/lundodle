import { validateRuntimeCity } from '../../src/app/city.mts';
import type { Quiz } from '../../src/types/data.ts';
import type { RuntimeCityConfig } from '../../src/types/city.ts';

export function quizCity(quiz: Pick<Quiz, 'city'>) {
  try {
    return validateRuntimeCity(quiz?.city);
  } catch (err) {
    throw new Error(`invalid quiz city: ${(err as Error).message}`);
  }
}

export function assertQuizCity(quiz: Pick<Quiz, 'city'>, selected: RuntimeCityConfig): Readonly<RuntimeCityConfig> {
  const actual = quizCity(quiz);
  const expected = validateRuntimeCity(selected);
  const fields: [string, unknown, unknown][] = [
    ['id', expected.id, actual.id],
    ['productName', expected.productName, actual.productName],
    ['cityName', expected.cityName, actual.cityName],
    ['seedNamespace', expected.seedNamespace, actual.seedNamespace],
    ['dates.epoch', expected.dates.epoch, actual.dates.epoch],
    ['dates.launch', expected.dates.launch, actual.dates.launch],
    ['dates.spaced', expected.dates.spaced, actual.dates.spaced],
    ['domain', expected.domain, actual.domain],
    ['repository', expected.repository, actual.repository],
    ['storageNamespace', expected.storageNamespace, actual.storageNamespace],
  ];
  for (const [field, want, got] of fields) {
    if (want !== got) throw new Error(`quiz city ${field}: expected ${want}, got ${got}`);
  }
  return actual;
}
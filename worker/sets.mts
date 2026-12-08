import { dailySet, setId } from '../app/daily.mts';
import { validateRuntimeCity } from '../app/city.mts';
import type { Decoy, Item, Made } from '../types/game.ts';
import type { GameCityConfig } from '../types/city.ts';
import type { Assets, Env } from '../types/worker.ts';

type Loaded = { city: GameCityConfig, items: Item[], decoys: Decoy[], made: Made, sets: Map<string, string> };

const QUIZ = '/data/quiz.json';
const loaded = new WeakMap<Assets, Promise<Loaded>>();

async function items(env: Env, url: string): Promise<Loaded | null> {
  if (!env.ASSETS) return null;
  if (!loaded.has(env.ASSETS)) {
    const loading = env.ASSETS.fetch(new Request(new URL(QUIZ, url)))
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${QUIZ}: ${res.status}`))))
      .then((quiz): Loaded => {
        const city = validateRuntimeCity(quiz.city);
        return { city, items: quiz.items, decoys: quiz.decoys ?? [], made: quiz.made, sets: new Map() };
      });
    loaded.set(env.ASSETS, loading);
    loading.catch(() => loaded.delete(env.ASSETS!));
  }
  return loaded.get(env.ASSETS)!;
}

export async function daySet(env: Env, url: string, day: string): Promise<string | null> {
  try {
    const quiz = await items(env, url);
    if (!quiz) return null;
    if (!quiz.sets.has(day)) quiz.sets.set(day, setId(dailySet(quiz.city, quiz.items, day, quiz.decoys, quiz.made)));
    return quiz.sets.get(day)!;
  } catch (err) {
    console.error('sets:', err);
    return null;
  }
}

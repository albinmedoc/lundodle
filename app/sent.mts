import { RETRY, counted, pollDelay, posted } from './crowd.mts';
import { playerId, readJson, storageKeys, writeJson } from './storage.mts';
import type { DayNumbers, You } from '../types/game.ts';
import type { StorageIdentity } from '../types/city.ts';

type Reply = { you: You, poll: string, day: DayNumbers };
type Pausing = { pause(at: Date | null): void };
export type Following = { stop(): void, restart(): Promise<void> };

async function fetchDay(url: string): Promise<DayNumbers | null> {
  try {
    const res = await fetch(url);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function postResult(body: string): Promise<Reply | null> {
  for (let tries = 0; ; tries++) {
    try {
      const res = await fetch('/api/result', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      if (res.ok) return await res.json();
      if (res.status < 500 || tries) return null;
    } catch {
      if (tries) return null;
    }
    await new Promise((r) => setTimeout(r, RETRY));
  }
}

export async function ownResult(identity: StorageIdentity, day: string, id: string, scores: number[]): Promise<Reply | null> {
  const { posted: postedKey } = storageKeys(identity);
  const saved = posted(readJson(postedKey), day, id);
  if (saved) {
    const file = await fetchDay(saved.poll);
    if (counted(saved, file)) return { you: saved.you, poll: saved.poll, day: file! };
  }
  const reply = await postResult(JSON.stringify({ day, set: id, player: playerId(identity), scores }));
  if (reply?.poll) writeJson(postedKey, { day, set: id, you: reply.you, poll: reply.poll, players: reply.day.players });
  return reply;
}

export function follow(url: string, first: DayNumbers, show: (day: DayNumbers) => void, card: Pausing): Following {
  let latest = first;
  let started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const ask = async () => {
    const day = await fetchDay(url);
    if (!day || stopped || day.players < latest.players) return;
    latest = day;
    show(day);
  };

  const schedule = () => {
    clearTimeout(timer);
    if (stopped || document.hidden) return;
    const delay = pollDelay(Date.now() - started);
    if (delay === null) { card.pause(new Date()); return; }
    timer = setTimeout(async () => { await ask(); schedule(); }, delay);
  };

  const visible = async () => {
    if (document.hidden) { clearTimeout(timer); return; }
    await ask();
    schedule();
  };

  document.addEventListener('visibilitychange', visible);
  card.pause(null);
  schedule();

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    },
    async restart() {
      started = Date.now();
      card.pause(null);
      await ask();
      schedule();
    },
  };
}

import { MAX_SCORE } from '../app/questions.mts';
import { SET_SIZE } from '../app/daily.mts';
import { claimingFor, dayFile, fileUrl, write } from './live.mts';
import { daySet } from './sets.mts';
import type { Context, Env } from '../types/worker.ts';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const PLAYER = /^[0-9a-f]{32}$/;
const SET = /^[0-9a-f]{1,8}$/;
const STREAK_MOST = 1000;

const isScore = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= MAX_SCORE;

function nearToday(day: string, now: number): boolean {
  const t = Date.parse(`${day}T00:00:00Z`);
  const today = Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) && Math.abs(t - today) <= 86400000;
}

export function parseResult(raw: any, now = Date.now()): { day: string, set: string, player: string, scores: number[] } | null {
  const { day, set, player, scores } = raw ?? {};
  if (typeof day !== 'string' || !DAY.test(day) || !nearToday(day, now)) return null;
  if (typeof set !== 'string' || !SET.test(set)) return null;
  if (typeof player !== 'string' || !PLAYER.test(player)) return null;
  if (!Array.isArray(scores) || scores.length !== SET_SIZE || !scores.every(isScore)) return null;
  return { day, set, player, scores };
}

export async function playerKey(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export async function postResult(request: Request, env: Env, ctx?: Context, now = Date.now()): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const text = await request.text();
  if (text.length > 2048) return json({ error: 'size' }, 413);
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return json({ error: 'json' }, 400); }
  const result = parseResult(raw, now);
  if (!result) return json({ error: 'invalid' }, 400);

  const db = env.DB;
  const known = result.set === await daySet(env, request.url, result.day);
  const player = await playerKey(result.player);
  const total = result.scores.reduce((a, b) => a + b, 0);
  const replies = await db.batch([
    db.prepare(`INSERT INTO results (day, player, set_id, total, scores, at) SELECT ?1, ?2, ?3, ?4, ?5, ?6
      WHERE ?7 OR EXISTS (SELECT 1 FROM days WHERE day = ?1 AND set_id = ?3) ON CONFLICT DO NOTHING`)
      .bind(result.day, player, result.set, total, JSON.stringify(result.scores), now, known ? 1 : 0),
    db.prepare('SELECT set_id, total, scores, at FROM results WHERE day = ? AND player = ?').bind(result.day, player),
    db.prepare(`WITH RECURSIVE run(day, n) AS (SELECT ?2, 0 UNION ALL SELECT date(day, '-1 day'), n + 1 FROM run
      WHERE n < ?3 AND EXISTS (SELECT 1 FROM results WHERE day = run.day AND player = ?1)) SELECT max(n) AS streak FROM run`).bind(player, result.day, STREAK_MOST),
    ...(env.LIVE ? [claimingFor(db, result.day, player, now)] : []),
    db.prepare(`SELECT players, totals, questions, finished FROM days
      WHERE day = ?1 AND set_id = (SELECT set_id FROM results WHERE day = ?1 AND player = ?2)`).bind(result.day, player),
  ]);
  const [mine] = replies[1].results;
  if (!mine) return json({ error: 'set' }, 409);
  const set = mine.set_id;
  const { streak } = replies[2].results[0];
  const claimed = env.LIVE && replies[3].results.length > 0;
  const [row] = replies.at(-1)!.results;
  const day = dayFile(result.day, set, row);
  if (claimed) {
    const writing = write(env, day, now);
    if (ctx?.waitUntil) ctx.waitUntil(writing);
    else await writing;
  }
  return json({
    you: { total: mine.total, scores: JSON.parse(mine.scores), at: mine.at, streak },
    day,
    poll: fileUrl(env, result.day, set),
  });
}

import { postResult } from './results.mts';
import { postHandmade } from './handmade.mts';
import { catchUp } from './live.mts';
import type { Context, Env } from '../types/worker.ts';

export default {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/result') return postResult(request, env, ctx);
    if (pathname === '/api/handmade') return postHandmade(request, env);
    if (pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    return env.ASSETS!.fetch(request);
  },
  async scheduled(event: { scheduledTime: number }, env: Env, ctx: Context) {
    ctx.waitUntil(catchUp(env, event.scheduledTime));
  },
};

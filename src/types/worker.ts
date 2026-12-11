import type { DayNumbers } from './game.ts';

export type Statement = {
  bind(...values: unknown[]): Statement,
  first<T>(): Promise<T | null>,
  all<T>(): Promise<{ results: T[] }>,
  run(): Promise<{ meta: { changes: number } }>,
};

export type Database = {
  prepare(sql: string): Statement,
  batch(statements: Statement[]): Promise<{ results: any[] }[]>,
};

type Bucket = { put(key: string, body: string, options?: object): Promise<unknown> };
export type Assets = { fetch(request: Request): Promise<Response> };
export type Env = { DB: Database, LIVE?: Bucket, LIVE_URL?: string, ASSETS?: Assets };
export type Context = { waitUntil(promise: Promise<unknown>): void };

export type DayRow = { players: number, totals: string, questions: string, finished: string };
export type DayFile = DayNumbers & { day: string, set: string };

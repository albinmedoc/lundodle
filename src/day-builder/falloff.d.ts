import type { Item } from '../types/game.ts';

export const LEVELS: number[];
export function reach(score: number, target: Item): number;
export function addFalloff(map: any, before: string): { show(target: Item): void, hide(): void };

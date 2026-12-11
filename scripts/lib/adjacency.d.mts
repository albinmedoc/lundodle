import type { Item } from '../../src/types/game.ts';

export function neighbourhood(areas: Pick<Item, 'name' | 'geometry'>[], keep: Set<string>): Map<string, Required<Pick<Item, 'neighbours' | 'beside'>>>;

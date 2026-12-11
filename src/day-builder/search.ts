import { SET_SIZE } from '/daily.mts';
import { el } from '/dom.mts';
import { everything, fold, labelOf } from '/bygg/atlas.ts';
import { cancelSwap, pick } from '/bygg/edit.ts';
import { peek } from '/bygg/layers.ts';
import { make } from '/bygg/make.ts';
import { SEARCH_KINDS, TIER_RANK } from '/bygg/names.ts';
import { b, usedAt } from '/bygg/state.ts';
import type { Found } from '../types/builder.ts';
import type { Item } from '../types/game.ts';

function renderRest() {
  const full = b.slots.length >= SET_SIZE;
  el('adder').hidden = full && !b.swapping;
  el('nextn').textContent = String(b.swapping && b.selected >= 0 ? b.selected + 1 : b.slots.length + 1);
  const from = b.slots.length + (full || b.swapping ? 1 : 2);
  el('rest').replaceChildren(...Array.from({ length: Math.max(0, SET_SIZE - from + 1) }, (_, k) => make('li', {},
    make('button', { type: 'button', className: 'slot', tabIndex: -1, onclick: () => el('search').focus() }, make('span', { className: 'n' }, String(from + k))))));
}

function results(): Found[] {
  const query = fold(el<HTMLInputElement>('search').value.trim());
  if (!query && b.searchKind === 'all') return [];
  const fits = everything.filter(({ it }) => (b.searchKind === 'all' || it.kind === b.searchKind) && (!query || fold(it.name).includes(query)));
  const starts = (it: Item) => (query && fold(it.name).startsWith(query) ? 0 : 1);
  fits.sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || starts(a.it) - starts(b.it) || a.it.name.localeCompare(b.it.name, 'sv'));
  return fits.slice(0, 80).map(({ it, tier }) => {
    const at = it.pool ? it.point : null;
    const n = usedAt(it.name, at);
    const why = n ? `fråga ${n}` : null;
    return { it, tier, at, n, disabled: Boolean(n), why };
  });
}

export function renderSearch(): void {
  b.found = results();
  if (b.active >= b.found.length || b.found[b.active]?.disabled) b.active = b.found.findIndex((r) => !r.disabled);
  el('searchkinds').replaceChildren(...SEARCH_KINDS.map(([kind, text]) => make('button', {
    type: 'button', 'aria-pressed': String(kind === b.searchKind),
    onclick: () => { b.searchKind = kind; b.active = -1; renderSearch(); el('search').focus(); },
  }, text)));
  el('results').replaceChildren(...b.found.map((r, i) => make('li', {
    role: 'option', id: `result-${i}`, 'aria-selected': String(i === b.active), 'aria-disabled': r.disabled ? 'true' : null,
    onmousedown: (e: MouseEvent) => { e.preventDefault(); if (!r.disabled) pick(r.it.name, r.at); },
    onmouseenter: () => { peek(r.it.name, r.at); if (!r.disabled) { b.active = i; markActive(); } },
  }, make('span', {}, r.it.name, r.tier === 'core' ? null : make('span', { className: 'tag' }, 'inte i spelet än')), make('span', { className: 'what' }, [labelOf(r.it), r.why].filter(Boolean).join(' · ')))));
  el('search').setAttribute('aria-expanded', String(b.found.length > 0));
  el('search').setAttribute('aria-activedescendant', b.active >= 0 ? `result-${b.active}` : '');
  el('searchlabel').textContent = b.swapping && b.selected >= 0 ? `Byt mål i fråga ${b.selected + 1}` : 'Lägg till en fråga';
  el('cancelswap').hidden = !b.swapping;
  renderRest();
}

function markActive() {
  for (const [i, node] of [...el('results').children].entries()) node.setAttribute('aria-selected', String(i === b.active));
  el('search').setAttribute('aria-activedescendant', b.active >= 0 ? `result-${b.active}` : '');
  el('results').children[b.active]?.scrollIntoView({ block: 'nearest' });
}

function step(direction: number) {
  if (!b.found.length) return;
  let i = b.active;
  for (let n = 0; n < b.found.length; n++) {
    i = (i + direction + b.found.length) % b.found.length;
    if (!b.found[i].disabled) break;
  }
  b.active = i;
  markActive();
  peek(b.found[i]?.it.name, b.found[i]?.at);
}

export const search = el<HTMLInputElement>('search');
search.addEventListener('input', () => { b.active = -1; renderSearch(); peek(null); });
search.addEventListener('focus', renderSearch);
search.addEventListener('blur', () => peek(null));
search.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const choice = b.found[b.active] ?? b.found.find((r) => !r.disabled);
    if (choice && !choice.disabled) pick(choice.it.name, choice.at);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    if (search.value) { search.value = ''; renderSearch(); } else if (b.swapping) cancelSwap(); else search.blur();
  }
});

el('cancelswap').addEventListener('click', cancelSwap);

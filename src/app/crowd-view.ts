import { chart } from './chart.mts';
import { highlight, highlightText, practiceTip, shown, standing, strongest, strongestText } from './crowd.mts';
import { make } from './dom.mts';
import type { Crowd } from '../types/game.ts';

type Live = { recent?: number, tries?: number[], settled?: () => void };

export function crowdCard({ productName, onPractise, onRefresh }: { productName: string, onPractise?: () => void, onRefresh?: () => void }) {
  const node = make('div', 'crowd');
  const top = make('div', 'standing');
  let early = false;
  let last: [Crowd, string[], Live] | null = null;
  const graph = chart({
    productName,
    onRefresh,
    onEarly: () => {
      early = true;
      if (last) update(...last);
    },
  });
  const best = make('div', 'best');
  node.append(top, graph.node, best);

  const update = (crowd: Crowd, names: string[], live: Live = {}): void => {
    last = [crowd, names, live];
    const ready = shown(crowd.players, early);
    const said = ready ? standing(crowd) : null;
    top.replaceChildren(...(said ? [make('p', 'head', said.head), make('p', 'dek', said.dek)] : []));
    graph.update(crowd, { ...live, ready });
    const hl = ready ? highlight(crowd) : null;
    const strong = ready && !hl ? strongest(crowd) : null;
    const tip = ready && !hl && !strong && onPractise;
    best.dataset.state = !ready ? 'waiting' : hl || strong || tip ? '' : 'empty';
    if (tip) {
      best.removeAttribute('aria-hidden');
      const tipText = practiceTip(productName);
      const go = make('button', 'inline', tipText.link);
      go.type = 'button';
      go.addEventListener('click', onPractise);
      const text = make('p', 'text');
      text.append(tipText.before, go, tipText.after);
      best.replaceChildren(make('p', 'kicker', tipText.kicker), text);
      return;
    }
    if (!hl && !strong) {
      best.replaceChildren(make('span', 'bone'), make('span', 'bone'));
      best.setAttribute('aria-hidden', 'true');
      return;
    }
    best.removeAttribute('aria-hidden');
    const line: { kicker: string, text: string, detail?: string } = hl ? highlightText(names[hl.i], hl, crowd.players) : strongestText(names[strong!.i], strong!);
    best.replaceChildren(make('p', 'kicker', line.kicker), make('p', 'text', line.text));
    if (line.detail) best.append(make('p', 'detail', line.detail));
  };

  return { node, update, pause: graph.pause, ready: graph.ready };
}

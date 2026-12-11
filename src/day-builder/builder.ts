import { GUIDE_KEY, readText, writeText } from '/storage.mts';
import { LIMITS, assemble, flags } from '/bygg/handmade.mts';
import { el } from '/dom.mts';
import { decoys, find, items } from '/bygg/atlas.ts';
import { frame, marksFor, renderDay, renderSelection } from '/bygg/day.ts';
import { cancelSwap, change, redo, remove, select, shift, undo } from '/bygg/edit.ts';
import { applyView } from '/bygg/filters.ts';
import { closePop } from '/bygg/hover.ts';
import { map } from '/bygg/layers.ts';
import { renderQuestions, renderTally, renderTypical } from '/bygg/list.ts';
import { TYPE_TIPS } from '/bygg/names.ts';
import { renderNotes } from '/bygg/notes.ts';
import { startPreview, stopPreview } from '/bygg/preview.ts';
import { renderSearch, search } from '/bygg/search.ts';
import { renderSend } from '/bygg/send.ts';
import { b, future, past, restore } from '/bygg/state.ts';

export function render(): void {
  b.entries = assemble(b.slots, items, decoys, find);
  b.flagged = flags(b.entries);
  renderTally();
  renderQuestions();
  renderSearch();
  renderTypical();
  renderNotes();
  renderSend();
  renderDay();
  renderSelection();
  el<HTMLButtonElement>('undo').disabled = !past.length;
  el<HTMLButtonElement>('redo').disabled = !future.length;
  el<HTMLButtonElement>('preview').disabled = !b.entries.length;
}

function toggleKeys() {
  const open = el('keys').hidden;
  el('keys').hidden = !open;
  el('keyshelp').setAttribute('aria-expanded', String(open));
}

function updateOsm() {
  const { lng, lat } = map.getCenter();
  el<HTMLAnchorElement>('osmlink').href = `https://www.openstreetmap.org/#map=${Math.round(map.getZoom()) + 1}/${lat.toFixed(5)}/${lng.toFixed(5)}`;
}

el('guide').addEventListener('toggle', () => { writeText(GUIDE_KEY, el<HTMLDetailsElement>('guide').open ? 'open' : 'closed'); });
el('keyshelp').addEventListener('click', toggleKeys);
map.on('moveend', updateOsm);
el('undo').addEventListener('click', undo);
el('redo').addEventListener('click', redo);
el('clearday').addEventListener('click', () => change(() => { b.slots = []; b.selected = -1; }));
el('preview').addEventListener('click', () => (b.previewing ? stopPreview() : startPreview(Math.max(0, b.selected))));

addEventListener('keydown', (e: KeyboardEvent) => {
  if (el<HTMLDialogElement>('sendbox').open) return;
  const typing = (e.target as Element).matches?.('input, textarea, select');
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z' && !typing) {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
    return;
  }
  if (typing || mod) return;
  if (e.key === '?') { toggleKeys(); return; }
  if (e.key === 'Escape') {
    if (!el('keys').hidden) toggleKeys();
    else if (!el('pop').hidden) closePop();
    else if (b.previewing) stopPreview();
    else if (b.swapping) cancelSwap();
    else if (b.selected >= 0) select(-1);
    return;
  }
  if (b.previewing) {
    const choice = /^[1-9]$/.test(e.key) && el('player').querySelectorAll<HTMLButtonElement>('.choices button')[Number(e.key) - 1];
    if (choice && !choice.disabled) { e.preventDefault(); choice.click(); }
    return;
  }
  if (e.key === '/') { e.preventDefault(); search.focus(); }
  else if (e.key === 'ArrowDown' || (e.key === 'j' && !e.altKey)) {
    e.preventDefault();
    if (e.altKey) shift(b.selected, b.selected + 1); else select(Math.min(b.entries.length - 1, b.selected + 1));
  } else if (e.key === 'ArrowUp' || (e.key === 'k' && !e.altKey)) {
    e.preventDefault();
    if (e.altKey) shift(b.selected, b.selected - 1); else if (b.selected > 0) select(b.selected - 1);
  } else if ((e.key === 'Backspace' || e.key === 'Delete') && b.selected >= 0) {
    e.preventDefault();
    remove(b.selected);
  }
});

({ slots: b.slots, notes: b.notes } = restore());
el<HTMLDetailsElement>('guide').open = readText(GUIDE_KEY) !== 'closed';
const heads = el<HTMLTableElement>('mix').tHead!.rows[0].cells;
heads[1].dataset.tip = 'Hur många frågor av varje slag. Den lilla siffran är vad dagarna brukar ha.';
heads[2].dataset.tip = TYPE_TIPS.point;
heads[3].dataset.tip = TYPE_TIPS.identify;
heads[4].dataset.tip = `Direkt … om: ${TYPE_TIPS.neighbour}\nFrån A till B: ${TYPE_TIPS.route}`;
heads[4].classList.add('tip-end');
el<HTMLInputElement>('credit').maxLength = LIMITS.name;
el<HTMLInputElement>('daytitle').maxLength = LIMITS.title;
el<HTMLTextAreaElement>('remark').maxLength = LIMITS.remark;
el<HTMLInputElement>('credit').value = b.credit;
el<HTMLInputElement>('daytitle').value = b.dayTitle;
el<HTMLTextAreaElement>('remark').value = b.remark;
updateOsm();
b.selected = b.slots.length ? 0 : -1;
applyView();
render();
if (b.selected >= 0) frame(marksFor(b.entries[b.selected]));
el('narrowanyway').addEventListener('click', () => { el('narrow').hidden = true; });

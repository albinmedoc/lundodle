import { SET_SIZE } from '/daily.mts';
import { el } from '/dom.mts';
import { playerId } from '/storage.mts';
import { ready, sending } from '/bygg/handmade.mts';
import { SENT, SENT_SAY } from '/bygg/names.ts';
import { b, save } from '/bygg/state.ts';

const LEGACY_MALMO_IDENTITY = { id: 'malmo', storageNamespace: 'malmodle' };

const draft = (player?: string) => JSON.stringify(sending({ slots: b.slots, entries: b.entries, notes: b.notes, name: b.credit, title: b.dayTitle, remark: b.remark, player }));

async function send() {
  if (!ready(b.entries) || b.outcome?.state === 'sending') return;
  const day = draft();
  const body = draft(playerId(LEGACY_MALMO_IDENTITY));
  b.outcome = { draft: day, state: 'sending' };
  renderSend();
  let state = 'error';
  try {
    const res = await fetch('/api/handmade', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    state = res.ok ? 'sent' : SENT[res.status] ?? 'error';
  } catch {}
  b.outcome = { draft: day, state };
  save();
  renderSend();
}

export function renderSend(): void {
  const ok = ready(b.entries);
  const now = ok && b.outcome?.draft === draft() ? b.outcome.state : null;
  const broken = b.entries.filter((e) => !e.q).length;
  const left = SET_SIZE - b.entries.length;
  const open = el<HTMLButtonElement>('sendopen');
  open.disabled = !ok || now === 'sent';
  open.textContent = now === 'sent' ? 'Inskickad ✓' : ok ? 'Skicka in' : `Skicka in · ${b.entries.length}/${SET_SIZE}`;
  open.style.setProperty('--done', `${(100 * Math.min(b.entries.length, SET_SIZE)) / SET_SIZE}%`);
  open.title = ok ? ''
    : left > 0 ? `${left === 1 ? 'En fråga' : `${left} frågor`} kvar`
      : left < 0 ? `Dagen ska ha ${SET_SIZE} frågor, inte ${b.entries.length}`
        : `${broken === 1 ? 'En fråga går' : `${broken} frågor går`} inte att bygga`;
  el('sendstate').textContent = now ? SENT_SAY[now] : '';
  el('sendstate').dataset.state = now === 'sent' ? 'ok' : now === 'sending' ? 'wait' : 'error';
  el('submit').hidden = now === 'sent';
  el<HTMLButtonElement>('submit').disabled = !ok || (now !== null && now !== 'error');
  el('sendclose').textContent = now === 'sent' ? 'Stäng' : 'Avbryt';
  if (!ok && el<HTMLDialogElement>('sendbox').open) el<HTMLDialogElement>('sendbox').close();
}

el('credit').addEventListener('input', (e) => { b.credit = (e.target as HTMLInputElement).value; save(); renderSend(); });
el('daytitle').addEventListener('input', (e) => { b.dayTitle = (e.target as HTMLInputElement).value; save(); renderSend(); });
el('remark').addEventListener('input', (e) => { b.remark = (e.target as HTMLTextAreaElement).value; save(); renderSend(); });
el('submit').addEventListener('click', send);
el('sendopen').addEventListener('click', () => { renderSend(); el<HTMLDialogElement>('sendbox').showModal(); el('daytitle').focus(); });
el('sendclose').addEventListener('click', () => el<HTMLDialogElement>('sendbox').close());

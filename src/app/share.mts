import { shareText } from './daily.mts';
import { el } from './dom.mts';
import { round, scores } from './round.mts';
import { sv } from './text/sv.mts';

const resultText = (): string => shareText(round.city!, { key: round.key, scores: scores(), url: `${location.origin}/` });

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

let copiedTimer: ReturnType<typeof setTimeout> | undefined;

async function share(): Promise<void> {
  const ok = await copy(resultText());
  const button = el('share');
  button.textContent = ok ? sv.share.state.copied : sv.share.state.failed;
  button.dataset.state = ok ? 'done' : 'failed';
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => {
    button.textContent = sv.share.state.idle;
    delete button.dataset.state;
  }, 2500);
}

async function shareNative(): Promise<void> {
  try {
    await navigator.share({ text: resultText() });
  } catch (err: any) {
    if (err.name !== 'AbortError') share();
  }
}

export function reportLink(repository: string, key: string, userAgent: string): string {
  const url = new URL(`https://github.com/${repository}/issues/new`);
  url.searchParams.set('body', sv.share.reportBody(key, userAgent));
  return url.href;
}

el('share').addEventListener('click', share);
el('sharenative').addEventListener('click', shareNative);

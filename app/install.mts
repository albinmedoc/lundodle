import { el } from './dom.mts';
import { round } from './round.mts';
import { sv } from './text/sv.mts';

let installEvent: any = null;
const standalone = (): boolean => matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
const ios = /iPhone|iPod/.test(navigator.userAgent);
const firefox = /Android.*Firefox\//.test(navigator.userAgent);
const phone: boolean = (navigator as any).userAgentData?.mobile
  ?? (ios || /Android.*Mobile/.test(navigator.userAgent) || matchMedia('(pointer: coarse) and (max-width: 599px)').matches);

export function offerInstall(productName: string): void {
  const text = !phone || standalone() ? null
    : installEvent ? sv.install.prompt.available(productName)
    : ios ? sv.install.prompt.ios(productName)
    : firefox ? sv.install.prompt.firefox(productName)
    : null;
  el('install').hidden = !text;
  el('installtext').textContent = text ?? '';
  el('installbutton').hidden = !installEvent;
}

async function install(): Promise<void> {
  const event = installEvent;
  if (!event) return;
  installEvent = null;
  offerInstall(round.city!.productName);
  try {
    await event.prompt();
    await event.userChoice;
  } catch {}
  offerInstall(round.city!.productName);
}

addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  if (round.phase === 'end') offerInstall(round.city!.productName);
});
addEventListener('appinstalled', () => {
  installEvent = null;
  if (round.phase === 'end') offerInstall(round.city!.productName);
});
el('installbutton').addEventListener('click', install);

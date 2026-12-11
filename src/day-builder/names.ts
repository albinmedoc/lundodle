export const KINDS: Record<string, string> = { area: 'Områden', street: 'Gator', bridge: 'Broar', landmark: 'Platser' };
export const KIND_ONE: Record<string, string> = { area: 'område', street: 'gata', bridge: 'bro', landmark: 'plats' };
export const COLOR: Record<string, string> = { area: '#2b6cb0', street: '#7b3fa6', bridge: '#0f7f7a', landmark: '#a0521d' };
export const BROKEN = '#8f8a80';
export const INK = '#111111';
export const WHITE = '#ffffff';
export const PAPER = '#fbfaf6';
export const POINTED = '#c8102e';
export const FAINT = { place: '#7a756c', area: '#7d8da3' };
export const TIERS: Record<string, string> = { core: 'Kan frågas', out: 'Frågas aldrig', long: 'Visas aldrig' };
export const TIER_TIPS: Record<string, string> = {
  core: 'Det spelet frågar om. Allt här kan bli en fråga en vanlig dag.',
  out: 'Finns i spelet men frågas aldrig om. En del kan stå som fel svar i ”Vad ligger här?”. Tar du med något härifrån föreslås det för spelet.',
  long: 'Platser från en längre lista som aldrig syns i spelet. Tar du med något härifrån föreslås det för spelet.',
};
export const TYPE_TIPS: Record<string, string> = {
  point: 'Spelaren sätter en nål där målet ligger och får poäng efter hur nära den hamnar.',
  identify: 'Kartan visar målet, och spelaren väljer dess namn bland flera.',
  neighbour: 'Vilket område ligger direkt norr, söder, öster eller väster om ett annat?',
  route: 'Vilken gata går från en plats till en annan?',
};
export const POOL_COLOR = { decoy: '#6f6a62', long: '#b9b2a5' };

export const DECOY_SAY = 'Kan stå bland svarsalternativen i ”Vad ligger här?”.';
export const SENT: Record<number, string> = { 413: 'long', 429: 'many' };
export const SENT_SAY: Record<string, string> = {
  sending: 'Skickar …',
  sent: 'Tack! Dagen är inskickad.',
  long: 'Kommentarerna är för långa. Korta ner några.',
  many: 'Du har skickat många dagar i dag. Försök igen i morgon.',
  error: 'Det gick inte att skicka. Försök igen om en stund.',
};
export const TIER_RANK: Record<string, number> = { core: 0, out: 1, long: 2 };
export const SEARCH_KINDS: [string, string][] = [['all', 'Alla'], ...Object.entries(KINDS)];

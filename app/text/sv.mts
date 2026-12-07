export const sv = {
  share: {
    state: {
      copied: 'Kopierat ✓',
      failed: 'Kunde inte kopiera',
      idle: 'Kopiera resultat',
    },
    reportBody: (day: string, userAgent: string): string => [
      `Datum: ${day}`,
      `Webbläsare: ${userAgent}`,
      '',
      'Vad blev fel?',
      '',
    ].join('\n'),
  },
  install: {
    prompt: {
      available: (product: string): string => `Lägg ${product} på hemskärmen, så är nästa omgång ett tryck bort.`,
      ios: (product: string): string => `Lägg ${product} på hemskärmen: tryck på Dela och välj Lägg till på hemskärmen.`,
      firefox: (product: string): string => `Lägg ${product} på hemskärmen: öppna menyn ⋮ och välj Lägg till på startskärmen.`,
    },
  },
  gameFlow: {
    pinHint: (coarse: boolean): string => `${coarse ? 'Tryck' : 'Klicka'} eller håll inne för att gissa`,
    questionProgress: (current: number, total: number): string => `Fråga ${current} av ${total}`,
    showOnMap: 'Visa på kartan',
    guestDescription: (title: string | undefined): string => title ? `”${title}”` : 'dagens frågor',
    nextButton: (hasNext: boolean, practicing: boolean): string => hasNext ? 'Nästa' : practicing ? 'Se resultat' : 'Se dagens resultat',
    questionsLoadFailed: 'Frågorna kunde inte laddas',
  },
  mapReveal: {
    infoOutcome: (input: 'map' | 'choice', right: boolean, answer: string): string => input === 'map' ? right ? 'Mitt i prick.' : `${answer} bort.` : right ? 'Rätt.' : `Du svarade ${answer}.`,
    photoCredit: (author: string, licence: string): string => `Foto: ${author}, ${licence}`,
    branchSummary: (name: string, count: number, location: string, outsideRegion?: string): string => {
      const text = `${name} finns på ${count === 1 ? 'ett ställe' : `${count} ställen`} i ${location}.`;
      return outsideRegion !== undefined ? `${text} Den du pekade ut ligger utanför ${outsideRegion}.` : text;
    },
    pointVerdict: (right: boolean, distance: string): string => right ? 'Mitt i prick' : `${distance} bort`,
    hitExplanation: (name: string): string => `Det där var ${name}.`,
  },
  choiceReveal: {
    verdict: (right: boolean, score: number): string => right ? 'Rätt' : score > 0 ? 'Nära' : 'Fel',
    identifyExplanation: (right: boolean, target: string, choice: string): string => right ? `Det är ${target}.` : `Det är ${target}, inte ${choice}.`,
    routeExplanation: (right: boolean, target: string, from: string, to: string, choice: string): string => right ? `${target} går från ${from} till ${to}.` : `Det är ${target}, inte ${choice}.`,
    neighbourExplanation: (target: string, from: string, side: string, choice?: string, choiceSide?: string): string => {
      const text = `Direkt ${side} om ${from} ligger ${target}.`;
      return choiceSide ? `${text} ${choice} ligger ${choiceSide} om ${from}.` : text;
    },
  },
  resultScreen: {
    squareLabel: (name: string, score: number): string => `${name}, ${score} poäng`,
    mapToggle: (showingMap: boolean): string => showingMap ? 'Visa resultatet' : 'Visa på kartan',
    practiceHeader: (label: string): string => `Övning · ${label}`,
    dailyHeader: (date: Date, issue: number): string => `${date.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' })} · Nr ${issue}`,
    maximumScore: (max: number): string => `av ${max}`,
    makerAttribution: (title: string | undefined, name: string): string => title ? `”${title}”, inskickat av ${name}.` : `Inskickat av ${name}.`,
    replayButton: (practicing: boolean): string => practicing ? 'Dagens omgång' : 'Spela igen',
  },
};

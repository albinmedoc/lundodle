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
};

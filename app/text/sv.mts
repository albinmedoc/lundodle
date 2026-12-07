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
};

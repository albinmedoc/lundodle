const site = {
  description: (city: string): string => `Tio platser i ${city} om dagen. Hitta dem på kartan.`,
  keyboardHint: 'Flytta kartan med piltangenterna, zooma med + och −, svara med Enter.',
  guestThanksBefore: 'Tack till',
  guestThanksMiddle: 'som skickat in',
  begin: 'Börja',
  guess: 'Gissa',
  unpinLabel: 'Ta bort nålen',
  points: 'poäng',
  next: 'Nästa',
  close: 'Stäng',
  readMore: 'Läs mer',
  streetView: 'Gatuvy',
  elsewhereLink: (domain: string): string => `Spela på ${domain}`,
  elsewhereAfter: 'för mer statistik.',
  builderLink: 'Bygg en egen dag',
  builderPhone: 'Bygg-verktyget funkar bara på datorn.',
  share: 'Kopiera resultat',
  shareNative: 'Dela',
  practise: 'Öva',
  again: 'Spela igen',
  showMap: 'Visa på kartan',
  install: 'Installera',
  report: 'Rapportera ett fel',
  mapTipLabel: 'Om kartan',
  mapTipText: 'Tryck på en plats på kartan för att läsa om den.',
  tagline: (city: string): string => `Kan du ${city}?`,
};

export const sv = {
  site,
  share: {
    state: {
      copied: 'Kopierat ✓',
      failed: 'Kunde inte kopiera',
      idle: site.share,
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
    showOnMap: site.showMap,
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
    routeExplanation: (target: string, from: string, to: string): string => `${target} går från ${from} till ${to}.`,
    neighbourExplanation: (target: string, from: string, side: string, choice?: string, choiceSide?: string): string => {
      const text = `Direkt ${side} om ${from} ligger ${target}.`;
      return choiceSide ? `${text} ${choice} ligger ${choiceSide} om ${from}.` : text;
    },
  },
  questions: {
    pointPrompt: (name: string, region?: string): string => region !== undefined ? `Var ligger ${name} i ${region}?` : `Var ligger ${name}?`,
    identifyPrompt: 'Vad ligger här?',
    neighbourPrompt: (side: string, from: string): string => `Vilket område ligger direkt ${side} om ${from}?`,
    routePrompt: (from: string, to: string): string => `Vilken gata går från ${from} till ${to}?`,
    readMore: {
      source: site.readMore,
      maps: 'Google Maps',
    },
  },
  daily: {
    shareResult: (product: string, key: string, total: number, max: number, squares: string, url?: string): string => [
      `${product} ${key}`,
      `${total}/${max}`,
      squares,
      url,
    ].filter(Boolean).join('\n'),
    verdict: {
      copy: {
        excellent: { praise: 'Snyggt!', tomorrow: 'Välkommen tillbaka imorgon.' },
        great: { praise: 'Riktigt bra!', tomorrow: 'Ses imorgon.' },
        good: { praise: 'Bra jobbat!', tomorrow: 'Ny omgång imorgon.' },
        progress: { praise: 'På god väg.', tomorrow: 'Försök igen imorgon.' },
        practice: { praise: 'Öva en gång till.', tomorrow: 'Försök igen imorgon.' },
      },
      format: (copy: { praise: string, tomorrow: string }, daily: boolean, includePraise: boolean): string => {
        if (!daily) return copy.praise;
        return includePraise ? `${copy.praise} ${copy.tomorrow}` : copy.tomorrow;
      },
    },
  },
  crowd: {
    numberWords: ['noll', 'en', 'två', 'tre', 'fyra', 'fem', 'sex', 'sju', 'åtta', 'nio', 'tio', 'elva', 'tolv'],
    others: {
      one: (spoken: string): string => `${spoken} annan`,
      many: (spoken: string): string => `${spoken} andra`,
    },
    unlocked: {
      perfect: (score: string): string => `fick ${score} poäng`,
      streak: (days: string): string => `har spelat ${days} dagar i rad`,
      top: 'är bland den bästa procenten',
      wrap: (reason: string): string => `Upplåst idag, eftersom du ${reason}.`,
    },
    waiting: {
      whenOne: 'när en till har spelat.',
      whenMany: (left: string): string => `när ${left} till har spelat.`,
      paused: (when: string): string => `Statistiken visas ${when}`,
      automatic: (when: string, lately: string): string => `Statistiken visas automatiskt ${when}\n${lately}`,
      recent: {
        peek: (others: string): string => `${others} spelade klart senaste kvarten. `,
        wait: (others: string): string => `${others} spelade klart senaste kvarten.`,
      },
      later: {
        peek: 'Kika in igen om en stund, eller ',
        wait: 'Kika in igen om en stund.',
      },
      invite: (product: string): string => `Dela ${product} med en vän`,
      earlyRecent: { link: 'Visa ändå', after: '?' },
      earlyLater: { link: 'visa ändå', after: '?' },
    },
    paused: (time: string) => ({ text: `Automatisk uppdatering pausad ${time}`, button: 'Uppdatera' }),
    rank: {
      best: ['Bäst', 'Näst bäst', 'Tredje bäst', 'Fjärde bäst', 'Femte bäst', 'Sjätte bäst', 'Sjunde bäst', 'Åttonde bäst', 'Nionde bäst', 'Tionde bäst'],
      ordinal: ['första', 'andra', 'tredje', 'fjärde', 'femte', 'sjätte', 'sjunde', 'åttonde', 'nionde', 'tionde'],
      label: {
        tied: (rank: string): string => `delad plats ${rank}`,
        untied: (rank: string): string => `plats ${rank}`,
      },
    },
    place: {
      namedFallback: (rank: string): string => `Plats ${rank}`,
      sharedNamed: (ordinal: string): string => `Delad ${ordinal}plats`,
      sharedFallback: (rank: string): string => `Delad ${rank}:e plats`,
      of: (players: string): string => `av ${players} spelare idag.`,
      withTies: (others: string, of: string): string => `Med ${others}, ${of}`,
    },
    field: {
      bands: {
        veryBest: 'Bland de allra bästa',
        best: 'Bland de bästa',
        topQuarter: 'Översta fjärdedelen',
        topThird: 'Översta tredjedelen',
        upperHalf: 'Övre halvan',
        lowerHalf: 'Undre halvan',
        bottomThird: 'Understa tredjedelen',
        bottomQuarter: 'Understa fjärdedelen',
      },
      total: (players: string): string => `Totalt ${players} spelare idag.`,
    },
    aside: { best: 'snyggt jobbat', low: 'men du är säkert bra på annat' },
    strongest: (name: string, share: string) => ({ kicker: 'Din starkaste fråga', text: `${name} gick bättre för dig än för ${share} av spelarna.` }),
    practice: (product: string) => ({ kicker: 'Tips', before: `Prova ${product}s `, link: 'övningsläge', after: '.' }),
    highlight: {
      kicker: { exact: 'Mitt i prick', near: 'Nära nog' },
      onePlayer: 'en spelare',
      exactFirst: (name: string): string => `Du är först med att pricka ${name} idag.`,
      exactFew: (count: string, name: string): string => `Du är en av ${count} som prickat ${name} idag.`,
      exactShare: (share: string, name: string): string => `Du hör till de ${share} som prickat ${name} idag.`,
      exactDetail: (count: string): string => `Ni är ${count} stycken.`,
      nearest: (name: string): string => `Du var närmast ${name} av alla idag.`,
      noneCloser: (name: string): string => `Ingen var närmare ${name} än du.`,
      fewCloser: (closer: string, name: string): string => `Bara ${closer} var närmare ${name} än du.`,
      nearShare: (share: string, name: string): string => `Du var närmare ${name} än ${share} av spelarna idag.`,
      alike: (others: string): string => `${others} var lika nära.`,
      closerDetail: (closer: string): string => `Bara ${closer} var närmare.`,
    },
  },
  chart: {
    shareTitle: (product: string): string => product,
    copiedLink: 'Länken är kopierad',
    scorePrefix: {
      mine: 'Du, ',
      attempt: (attempt: number): string => `Försök ${attempt}, `,
      plain: '',
    },
    spokenScore: (who: string, score: number, share: string): string => `${who}${score} poäng: bättre än ${share}`,
    tryLabel: (attempt: number): string => `försök ${attempt}`,
    replayDescription: (tries: string): string => ` Dina omspelningar, som inte räknas: ${tries}.`,
    description: (players: number, total: number, share: string, rank: string, replay = ''): string => `Poängen för dagens ${players} spelare. Du fick ${total} och var bättre än ${share} av de andra, ${rank}.${replay} Piltangenterna visar andra poäng.`,
    you: 'Du',
    betterThan: (share: string): string => `Bättre än ${share}`,
    invite: (text: string): string => `${text} →`,
  },
  resultScreen: {
    squareLabel: (name: string, score: number): string => `${name}, ${score} poäng`,
    mapToggle: (showingMap: boolean): string => showingMap ? 'Visa resultatet' : 'Visa på kartan',
    practiceHeader: (label: string): string => `Övning · ${label}`,
    dailyHeader: (date: Date, issue: number): string => `${date.toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' })} · Nr ${issue}`,
    maximumScore: (max: number): string => `av ${max}`,
    makerAttribution: (title: string | undefined, name: string): string => title ? `”${title}”, inskickat av ${name}.` : `Inskickat av ${name}.`,
    replayButton: (practicing: boolean): string => practicing ? 'Dagens omgång' : site.again,
  },
};

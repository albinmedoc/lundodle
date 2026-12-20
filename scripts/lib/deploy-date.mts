const stockholmDate = new Intl.DateTimeFormat('en', {
  timeZone: 'Europe/Stockholm',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function stockholmCalendarDate(instant: Date): string {
  const parts = Object.fromEntries(stockholmDate.formatToParts(instant)
    .filter(({ type }) => type !== 'literal')
    .map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function launchDateReached(launch: string, instant: Date): boolean {
  return stockholmCalendarDate(instant) >= launch;
}

/** Date and time display chosen in Automation Settings. Pages read it through formatWhen, so a saved preference shows up everywhere. */
export type AutomationFormat = {timeZone: string | null; dateFormat: 'locale' | 'ymd' | 'dmy' | 'mdy'; timeFormat: 'locale' | '12h' | '24h'};

let current: AutomationFormat = {timeZone: null, dateFormat: 'locale', timeFormat: 'locale'};

export function setAutomationFormat(next: Partial<AutomationFormat>): void {
  current = {...current, ...next};
}

export function formatWhen(value: string | Date | null | undefined, options: {seconds?: boolean} = {}): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    const zone = current.timeZone ?? undefined;
    const parts = new Intl.DateTimeFormat('en-US', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(date);
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
    const day = current.dateFormat === 'ymd' ? `${get('year')}-${get('month')}-${get('day')}`
      : current.dateFormat === 'dmy' ? `${get('day')}/${get('month')}/${get('year')}`
      : current.dateFormat === 'mdy' ? `${get('month')}/${get('day')}/${get('year')}`
      : date.toLocaleDateString([], {timeZone: zone, month: 'short', day: 'numeric', year: 'numeric'});
    const time = date.toLocaleTimeString([], {timeZone: zone, hour: 'numeric', minute: '2-digit', ...(options.seconds ? {second: '2-digit'} : {}), ...(current.timeFormat === 'locale' ? {} : {hour12: current.timeFormat === '12h'})});
    return `${day}, ${time}`;
  } catch {
    return date.toLocaleString();
  }
}

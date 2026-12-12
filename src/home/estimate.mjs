import {items} from './prices.mjs';

export const rate = items.find(row => row.id === 'servis-zakazkova-prace-hodinova-sazba').price;
const defaultMinutes = 120;
const validMinutes = n => Number.isInteger(n) && n >= 30 && n <= 240 && n % 15 === 0;

export function duration(minutes) {
  const value = validMinutes(minutes) ? minutes : defaultMinutes;
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return [hours && hours + ' h', rest && rest + ' min'].filter(Boolean).join(' ');
}

export function proposalRows(minutes) {
  const value = validMinutes(minutes) ? minutes : defaultMinutes;
  return [
    ['Přední brzdové destičky', 4200],
    [`Práce · ${duration(value)} × ${rate} Kč/h`, rate * value / 60],
  ];
}

export function readDecision(raw) {
  // The original demo stored only the decision for a two-hour job.
  const fallback = {minutes: defaultMinutes, approved: raw === 'yes'};
  if (typeof raw !== 'string' || raw === 'yes' || raw === 'no') return fallback;
  try {
    const saved = JSON.parse(raw);
    if (validMinutes(saved?.minutes) && typeof saved.approved === 'boolean') {
      return {minutes: saved.minutes, approved: saved.approved};
    }
  } catch {
    // Invalid local data must never approve a quote.
  }
  return fallback;
}

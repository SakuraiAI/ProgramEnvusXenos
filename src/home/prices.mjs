import {catalog} from './data.mjs';

const fold = text => String(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export const items = catalog.flatMap((groups, branch) =>
  groups.flatMap(({category, items: rows}, group) =>
    rows.map(row => ({
      ...row,
      // Preserve PGEX tuning codes. Service items have unique names but no codes.
      id: row.id ?? 'servis-' + fold(row.name).replace(/[^a-z0-9]+/g, '-').replace(/-$/, ''),
      branch, group, category,
    }))
  )
);
const byId = new Map(items.map(item => [item.id, item]));
const index = items.map(item => fold([item.name, item.category, item.scope].join(' ')));

export function findItems(branch, query = '', group = -1) {
  const words = fold(query).trim().split(/\s+/).filter(Boolean);
  return items.filter((item, i) => item.branch === branch &&
    (group === -1 || item.group === group) && words.every(word => index[i].includes(word)));
}

const cz = new Intl.NumberFormat('cs-CZ', {useGrouping: true});
export const money = num => cz.format(num) + '\u00a0Kč';

export function itemPrice(item) {
  if (item.onRequest) return 'Na dotaz';
  if (item.unit === 'hour') return money(item.price) + '/h';
  return (item.branch === 0 ? 'od ' : '') + money(item.price);
}

export function quote(ids) {
  const selected = Array.from(new Set(ids), id => byId.get(id)).filter(Boolean);
  const hasRequest = selected.some(item => item.onRequest);
  const priced = selected.filter(item => !item.onRequest);
  // One unit of each item. A work package already includes all its workHours.
  const amount = priced.reduce((sum, item) => sum + item.price, 0);
  const estimate = priced.some(item => item.branch === 0);
  const subtotal = (estimate ? 'od ' : '') + money(amount);
  const label = !hasRequest ? subtotal : priced.length ? subtotal + ' + dle dohody' : 'Na dotaz';
  return {selected, amount, hasRequest, estimate, label};
}

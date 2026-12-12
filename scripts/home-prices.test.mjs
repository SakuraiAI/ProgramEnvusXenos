import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog} from '../src/home/data.mjs';
import {items, findItems, money, itemPrice, quote} from '../src/home/prices.mjs';

const codes = findItems(0, 'kodu')[0];
const intake = items.find(row => row.name === 'Sportovní sání');
const request = items.filter(row => row.onRequest);

test('all 204 PGEX jobs have unique IDs and preserve the original pricing and scope', () => {
  assert.equal(items.length, 204);
  assert.equal(new Set(items.map(item => item.id)).size, items.length);
  for (const row of items) assert.match(row.id, /^\S+$/);
  for (const [b, groups] of catalog.entries()) {
    assert.equal(findItems(b).length, b ? 88 : 116);
    for (const [g, group] of groups.entries()) {
      const actual = findItems(b, '', g);
      assert.equal(actual.length, group.items.length);
      for (const [i, source] of group.items.entries()) {
        for (const [key, value] of Object.entries(source)) assert.equal(actual[i][key], value);
        assert.equal(actual[i].category, group.category);
      }
    }
  }
});

test('case-insensitive accent folding works across category, name and scope', () => {
  assert.equal(codes.name, 'Načtení chybových kódů');
  assert.deepEqual(findItems(0, '  kÓdu  DIAGNOSTika   nacteni  '), [codes]);
  assert.deepEqual(findItems(0, 'kodu', 1), []);
  assert.deepEqual(findItems(1, 'sportovni sani upevneni motor'), [intake]);
  assert.deepEqual(findItems(0, 'nedostupnyukon'), []);
});

test('hourly rates, starting prices, fixed work and upon-request jobs stay distinct', () => {
  assert.equal(money(1450), '1\u00a0450\u00a0Kč');
  assert.equal(itemPrice(codes), 'od 350\u00a0Kč');
  assert.equal(itemPrice(items.find(row => row.unit === 'hour')), '700\u00a0Kč/h');
  assert.equal(itemPrice(intake), '1\u00a0490\u00a0Kč');
  assert.equal(itemPrice(request[0]), 'Na dotaz');
});

test('invalid IDs are ignored, repeated jobs count once and retain selection order', () => {
  assert.deepEqual(quote(['missing']), {
    selected: [], amount: 0, hasRequest: false, estimate: false, label: '0\u00a0Kč',
  });
  assert.deepEqual(quote([intake.id, 'missing', codes.id, intake.id]), {
    selected: [intake, codes], amount: 1840, hasRequest: false, estimate: true, label: 'od 1\u00a0840\u00a0Kč',
  });
});

test('a tuning work package price covers the entire block', () => {
  const pack = items.find(row => row.workHours > 1);
  const result = quote(new Set([pack.id, intake.id]));
  assert.equal(result.amount, pack.price + intake.price);
  assert.equal(result.label, money(result.amount));
  assert.equal(result.estimate, false);
});

test('prices to be agreed are highlighted and never displayed as free', () => {
  assert.equal(quote(request.map(row => row.id)).label, 'Na dotaz');
  const mixed = quote([request[0].id, codes.id]);
  assert.equal(mixed.hasRequest, true);
  assert.equal(mixed.amount, 350);
  assert.equal(mixed.label, 'od 350\u00a0Kč + dle dohody');
  assert.equal(quote([intake.id, request[1].id]).label, '1\u00a0490\u00a0Kč + dle dohody');
});

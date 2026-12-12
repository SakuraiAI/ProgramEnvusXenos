import test from 'node:test';
import assert from 'node:assert/strict';
import {rate, duration, proposalRows, readDecision} from '../src/home/estimate.mjs';

test('PGEX hourly estimate includes the parts and labor once', () => {
  assert.equal(rate, 700);
  assert.deepEqual(proposalRows(120), [
    ['Přední brzdové destičky', 4200],
    ['Práce · 2 h × 700 Kč/h', 1400],
  ]);
  assert.equal(duration(45), '45 min');
  assert.equal(duration(75), '1 h 15 min');
  assert.equal(duration(240), '4 h');
  assert.deepEqual(proposalRows(75)[1], ['Práce · 1 h 15 min × 700 Kč/h', 875]);
});

test('each 15-minute step changes only labor and survives storage', () => {
  for (let minutes = 30; minutes <= 240; minutes += 15) {
    const rows = proposalRows(minutes);
    assert.deepEqual(rows[0], ['Přední brzdové destičky', 4200]);
    assert.equal(rows[1][1], 175 * (minutes / 15));
    for (const approved of [true, false]) {
      const decision = {minutes, approved};
      assert.deepEqual(readDecision(JSON.stringify(decision)), decision);
    }
  }
});

test('legacy decisions refer to the original two-hour estimate', () => {
  assert.deepEqual(readDecision('yes'), {minutes: 120, approved: true});
  assert.deepEqual(readDecision('no'), {minutes: 120, approved: false});
});

test('malformed decisions cannot approve a quote', () => {
  const fallback = {minutes: 120, approved: false};
  for (const raw of [null, undefined, true, 'null', '[]', '{}', 'true', 'bad', '"yes"',
    '{"minutes":45}', '{"minutes":45,"approved":"yes"}', '{"approved":true}']) {
    assert.deepEqual(readDecision(raw), fallback);
  }
  for (const minutes of [-30, 0, 15, 31, 59.5, 245, 255, '60', NaN, Infinity, null, {}, [60]]) {
    assert.deepEqual(readDecision(JSON.stringify({minutes, approved: true})), fallback);
    assert.deepEqual(proposalRows(minutes), proposalRows(120));
    assert.equal(duration(minutes), '2 h');
  }
});

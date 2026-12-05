'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { validatePoints, normalisedEntropy, shannonEntropyBits, aggregate, leaders } = require('../src/core/math');
const { percent, fixed, dateTime, durationHours, truncate, plural } = require('../src/core/format');

const IDS = ['h1', 'h2', 'h3', 'h4'];

function submission(values) {
  const points = {};
  IDS.forEach((id, index) => {
    points[id] = values[index];
  });
  return { points };
}

test('an allocation has to total exactly 100 whole points', () => {
  assert.doesNotThrow(() => validatePoints({ h1: 60, h2: 40 }, ['h1', 'h2'], 100));
  assert.throws(() => validatePoints({ h1: 60, h2: 39 }, ['h1', 'h2'], 100), /exactly 100 points \(it totals 99\)/);
  assert.throws(() => validatePoints({ h1: 60.5, h2: 39.5 }, ['h1', 'h2'], 100), /whole number/);
  assert.throws(() => validatePoints({ h1: -10, h2: 110 }, ['h1', 'h2'], 100), /between 0 and 100/);
  assert.throws(() => validatePoints({ h1: 50, h2: 50, h9: 0 }, ['h1', 'h2'], 100), /not in this round/);
  assert.throws(() => validatePoints([100], ['h1'], 100), /map of hypothesis to points/);
  assert.throws(() => validatePoints(null, ['h1'], 100), /map of hypothesis to points/);
});

test('normalised entropy is 1 for an even spread and 0 for a single hypothesis', () => {
  assert.equal(normalisedEntropy({ a: 0.5, b: 0.5 }), 1);
  assert.equal(normalisedEntropy({ a: 0.25, b: 0.25, c: 0.25, d: 0.25 }), 1);
  assert.equal(normalisedEntropy({ a: 1, b: 0 }), 0);
  assert.equal(normalisedEntropy({ a: 1 }), 0);
  assert.equal(shannonEntropyBits({ a: 0.5, b: 0.5 }), 1);
});

test('the aggregate of the brief’s first round puts 62% on the connection pool', () => {
  const result = aggregate([submission([70, 10, 15, 5]), submission([60, 15, 10, 15]), submission([56, 20, 9, 15])], IDS);
  assert.equal(result.participants, 3);
  assert.equal(result.distribution.h1, 186 / 300);
  assert.equal(percent(result.distribution.h1), '62%');
  assert.equal(result.leaderId, 'h1');
  assert.deepEqual(result.tiedLeaderIds, ['h1']);
  assert.equal(result.concentration, 186 / 300);
  assert.ok(Math.abs(result.entropy - 0.7779) < 0.001, `entropy was ${result.entropy}`);
  assert.equal(fixed(result.entropy), '0.78');
});

test('the aggregate of the brief’s second round moves 68% to the promotion traffic', () => {
  const result = aggregate([submission([15, 5, 10, 70]), submission([10, 10, 15, 65]), submission([12, 8, 11, 69])], IDS);
  assert.equal(percent(result.distribution.h4), '68%');
  assert.equal(result.leaderId, 'h4');
  assert.ok(result.entropy < 0.75, `entropy was ${result.entropy}`);
  assert.equal(fixed(result.entropy), '0.70');
});

test('a tie has no single leader', () => {
  const result = aggregate([submission([50, 50, 0, 0]), submission([0, 0, 50, 50])], IDS);
  assert.equal(result.leaderId, null);
  assert.deepEqual(result.tiedLeaderIds, ['h1', 'h2', 'h3', 'h4']);
  assert.equal(result.concentration, 0.25);
  assert.deepEqual(leaders({ a: 0.4, b: 0.4, c: 0.2 }), { leaderId: null, tiedLeaderIds: ['a', 'b'], topShare: 0.4 });
});

test('aggregation needs at least one submission and one hypothesis', () => {
  assert.throws(() => aggregate([], IDS), /at least one submission/);
  assert.throws(() => aggregate([submission([100, 0, 0, 0])], []), /at least one hypothesis/);
});

test('formatting helpers', () => {
  assert.equal(percent(undefined), '—');
  assert.equal(fixed(null), '—');
  assert.equal(dateTime('2026-12-05T14:05:00.000Z'), '5 Dec 2026, 14:05 UTC');
  assert.equal(dateTime('not a date'), '—');
  assert.equal(durationHours(0.5), '30 minutes');
  assert.equal(durationHours(3.5), '3.5 hours');
  assert.equal(durationHours(72), '3.0 days');
  assert.equal(truncate('abcdef', 4), 'abc…');
  assert.equal(truncate('abc', 4), 'abc');
  assert.equal(plural(1, 'round'), 'round');
  assert.equal(plural(2, 'round'), 'rounds');
  assert.equal(plural(2, 'hypothesis', 'hypotheses'), 'hypotheses');
});

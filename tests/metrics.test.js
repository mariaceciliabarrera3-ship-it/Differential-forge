'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../src/config');
const { buildMeta, projectMetrics, personalCalibration, median, mean } = require('../src/core/metrics');
const { buildDemo } = require('../src/core/demo');
const {
  createState,
  addHypothesis,
  setFalsificationTest,
  recordFalsification,
  openNewRound,
  joinRound,
  submitAllocation,
  declareRootCause,
  recordCollapse,
} = require('../src/core/state');
const { createProjectService, projectOf } = require('../src/services/project');
const { createStore } = require('../src/storage/store');
const { MemoryKvs } = require('./helpers/memory-kvs');
const { contextFactory, silentLog } = require('./helpers/context');

const ctx = contextFactory();

function meta(overrides) {
  return {
    issueId: '1',
    issueKey: 'OPS-1',
    projectId: '10000',
    projectKey: 'OPS',
    demo: false,
    status: 'closed',
    rounds: 2,
    participants: 3,
    entropy: 0.4,
    closure: 'root_cause',
    firstLeaderWasCause: false,
    hoursToClosure: 10,
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

test('project metrics describe what the team did', () => {
  const metrics = projectMetrics(metasOf());

  assert.equal(metrics.investigations, 4);
  assert.equal(metrics.demoInvestigations, 1);
  assert.equal(metrics.open, 1);
  assert.equal(metrics.closed, 3);
  assert.equal(metrics.withClosedRound, 3);
  assert.equal(metrics.rootCauses, 2);
  assert.equal(metrics.collapses, 1);
  assert.deepEqual(metrics.anchoring, { eligible: 2, firstLeaderWasCause: 1, rate: 0.5 });
  assert.equal(metrics.collapseRate, 1 / 3);
  assert.deepEqual(metrics.timeToClosureHours, { count: 2, median: 15 });
  assert.deepEqual(metrics.roundsPerInvestigation, { count: 3, mean: 2 });
  assert.deepEqual(metrics.recent.map((row) => row.issueKey), ['OPS-5', 'OPS-4', 'OPS-3', 'OPS-2', 'OPS-1']);
  assert.equal(metrics.recent[0].demo, true);
  assert.equal(metrics.recent[4].firstLeaderWasCause, true);
  assert.deepEqual(projectMetrics(metasOf(), { recentLimit: 2 }).recent.map((row) => row.issueKey), ['OPS-5', 'OPS-4']);
});

function metasOf() {
  return [
    meta({ issueId: '1', issueKey: 'OPS-1', firstLeaderWasCause: true, hoursToClosure: 10, rounds: 2, updatedAt: '2026-12-01T10:00:00.000Z' }),
    meta({ issueId: '2', issueKey: 'OPS-2', firstLeaderWasCause: false, hoursToClosure: 20, rounds: 3, updatedAt: '2026-12-02T10:00:00.000Z' }),
    meta({ issueId: '3', issueKey: 'OPS-3', closure: 'collapse_under_uncertainty', firstLeaderWasCause: null, hoursToClosure: 30, rounds: 1, updatedAt: '2026-12-03T10:00:00.000Z' }),
    meta({ issueId: '4', issueKey: 'OPS-4', status: 'open', rounds: 0, participants: 0, entropy: null, closure: null, firstLeaderWasCause: null, hoursToClosure: null, updatedAt: '2026-12-04T10:00:00.000Z' }),
    meta({ issueId: '5', issueKey: 'OPS-5', demo: true, updatedAt: '2026-12-05T10:00:00.000Z' }),
  ];
}

test('project metrics are empty but well formed when there is nothing to report', () => {
  const metrics = projectMetrics([]);
  assert.equal(metrics.investigations, 0);
  assert.equal(metrics.anchoring.rate, null);
  assert.equal(metrics.collapseRate, null);
  assert.equal(metrics.timeToClosureHours.median, null);
  assert.equal(metrics.roundsPerInvestigation.mean, null);
  assert.deepEqual(metrics.recent, []);
  assert.equal(median([]), null);
  assert.equal(mean([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(mean([1, 2, 3]), 2);
});

test('the index document of an investigation carries no individual allocation', () => {
  const state = buildDemo(ctx('acc-1'), { issue: { id: '10001', key: 'OPS-1', projectId: '10000', projectKey: 'OPS' } });
  const document = buildMeta(state);
  assert.deepEqual(document, {
    issueId: '10001',
    issueKey: 'OPS-1',
    projectId: '10000',
    projectKey: 'OPS',
    demo: true,
    status: 'open',
    rounds: 2,
    participants: 3,
    entropy: state.rounds[1].result.entropy,
    closure: null,
    firstLeaderWasCause: null,
    hoursToClosure: null,
    updatedAt: state.updatedAt,
  });
  assert.ok(!JSON.stringify(document).includes('points'));
});

function investigation(allocations, closure) {
  let state = createState(ctx('acc-1'), {});
  state = addHypothesis(state, { statement: 'First' }, ctx('acc-1'));
  state = addHypothesis(state, { statement: 'Second' }, ctx('acc-1'));
  const ids = state.hypotheses.map((hypothesis) => hypothesis.id);
  for (const round of allocations) {
    const accounts = Object.keys(round);
    state = openNewRound(state, {}, ctx(accounts[0]));
    const roundId = state.rounds[state.rounds.length - 1].id;
    for (const account of accounts.slice(1)) state = joinRound(state, { roundId }, ctx(account));
    for (const account of accounts) {
      const points = {};
      ids.forEach((id, index) => {
        points[id] = round[account][index];
      });
      state = submitAllocation(state, { roundId, points }, ctx(account));
    }
  }
  if (closure === 'root_cause') {
    const leaderId = state.rounds[state.rounds.length - 1].result.leaderId;
    state = setFalsificationTest(state, { hypothesisId: leaderId, test: 'If false, X.' }, ctx('acc-1'));
    state = recordFalsification(state, { hypothesisId: leaderId, status: 'attempted' }, ctx('acc-1'));
    state = recordFalsification(state, { hypothesisId: leaderId, status: 'result', outcome: 'supports' }, ctx('acc-1'));
    state = declareRootCause(state, {}, ctx('acc-1'));
  }
  if (closure === 'collapse') state = recordCollapse(state, { reasons: 'The evidence does not separate the two explanations.' }, ctx('acc-1'));
  return state;
}

test('personal calibration is computed for one account, from their own allocations', () => {
  const moved = investigation([{ 'acc-1': [70, 30], 'acc-2': [60, 40] }, { 'acc-1': [20, 80], 'acc-2': [10, 90] }], 'root_cause');
  const right = investigation([{ 'acc-1': [10, 90], 'acc-2': [0, 100] }], 'root_cause');
  const undecided = investigation([{ 'acc-1': [50, 50], 'acc-2': [50, 50] }], 'collapse');
  const other = investigation([{ 'acc-3': [100, 0] }], 'collapse');
  const demo = buildDemo(ctx('acc-1'), {});
  const states = [moved, right, undecided, other, demo];

  const mine = personalCalibration(states, 'acc-1');
  assert.equal(mine.investigations, 3);
  assert.equal(mine.withDeclaredCause, 2);
  assert.ok(Math.abs(mine.firstRoundShareOnCause - 0.6) < 1e-9);
  assert.ok(Math.abs(mine.lastRoundShareOnCause - 0.85) < 1e-9);
  assert.ok(Math.abs(mine.meanMove - 0.5) < 1e-9, 'only investigations with two or more rounds count as a move');
  assert.equal(mine.withMove, 1);
  assert.deepEqual(mine.firstRoundTopWasCause, { count: 1, eligible: 2, rate: 0.5 });

  const stranger = personalCalibration(states, 'acc-9');
  assert.equal(stranger.investigations, 0);
  assert.equal(stranger.firstRoundShareOnCause, null);
  assert.equal(stranger.firstRoundTopWasCause.rate, null);
});

test('the project page reads the index of one project and the caller’s own calibration', async () => {
  const kvs = new MemoryKvs();
  const store = createStore(kvs);
  const state = investigation([{ 'acc-1': [70, 30], 'acc-2': [60, 40] }, { 'acc-1': [20, 80], 'acc-2': [10, 90] }], 'root_cause');
  await kvs.set(`${config.STATE_KEY_PREFIX}1`, state);
  await kvs.set(`${config.META_KEY_PREFIX}1`, buildMeta({ ...state, issue: { id: '1', key: 'OPS-1', projectId: '10000', projectKey: 'OPS' } }));
  const elsewhere = { ...buildMeta(state), issueId: '2', issueKey: 'OTHER-1', projectId: '20000', projectKey: 'OTHER' };
  await kvs.set(`${config.META_KEY_PREFIX}2`, elsewhere);
  await kvs.set(`${config.STATE_KEY_PREFIX}2`, state);

  const projects = createProjectService({ store, log: silentLog });
  const response = await projects.metrics({ context: { extension: { project: { id: '10000', key: 'OPS' } } }, accountId: 'acc-1' });
  assert.equal(response.ok, true);
  assert.deepEqual(response.project, { id: '10000', key: 'OPS' });
  assert.equal(response.metrics.investigations, 1);
  assert.equal(response.metrics.anchoring.rate, 0);
  assert.equal(response.metrics.scanned, 2);
  assert.equal(response.metrics.me.investigations, 1);
  assert.ok(Math.abs(response.metrics.me.firstRoundShareOnCause - 0.3) < 1e-9);
  assert.equal(response.metrics.recent[0].issueKey, 'OPS-1');

  const byKey = await projects.metrics({ context: { extension: { project: { key: 'OTHER' } } }, accountId: 'acc-1' });
  assert.equal(byKey.metrics.investigations, 1);

  const nowhere = await projects.metrics({ context: {}, accountId: 'acc-1' });
  assert.equal(nowhere.ok, false);
  assert.equal(nowhere.error.code, 'VALIDATION');
  assert.deepEqual(projectOf({ extension: { project: { id: 7, key: 'X' } } }), { id: '7', key: 'X' });
});

test('a storage failure on the project page is reported, not thrown', async () => {
  const failing = {
    listMeta: async () => {
      throw new Error('storage unavailable');
    },
    load: async () => null,
  };
  const response = await createProjectService({ store: failing, log: silentLog }).metrics({ context: { extension: { project: { id: '10000' } } }, accountId: 'acc-1' });
  assert.equal(response.ok, false);
  assert.equal(response.error.code, 'INTERNAL');
});

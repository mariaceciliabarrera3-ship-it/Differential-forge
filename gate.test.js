'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createState,
  addHypothesis,
  setFalsificationTest,
  recordFalsification,
  setHypothesisState,
  setThreshold,
  openNewRound,
  joinRound,
  submitAllocation,
  declareRootCause,
  recordCollapse,
} = require('../src/core/state');
const { evaluateGate, closureStatus, CLOSURE_DECISION } = require('../src/core/gate');
const { buildSummary, stateFromSummary } = require('../src/core/summary');
const { createValidator, MESSAGES } = require('../src/validator');
const { contextFactory, silentLog } = require('./helpers/context');

const ctx = contextFactory();

function ids(state) {
  return state.hypotheses.map((hypothesis) => hypothesis.id);
}

function check(gate, id) {
  return gate.checks.find((item) => item.id === id);
}

/** Three hypotheses with falsification tests. */
function board(options = {}) {
  let state = createState(ctx('acc-1'), options);
  ['Pool exhausted', 'Gateway slow', 'Release leak'].forEach((statement, index) => {
    state = addHypothesis(state, { statement }, ctx('acc-1'));
    state = setFalsificationTest(state, { hypothesisId: ids(state)[index], test: `Test for ${statement}` }, ctx('acc-1'));
  });
  return state;
}

/** Runs one round with the given allocations, keyed by account. */
function runRound(state, allocations) {
  const accounts = Object.keys(allocations);
  let next = openNewRound(state, {}, ctx(accounts[0]));
  const roundId = next.rounds[next.rounds.length - 1].id;
  for (const account of accounts.slice(1)) next = joinRound(next, { roundId }, ctx(account));
  for (const account of accounts) {
    const points = {};
    ids(next).forEach((id, index) => {
      points[id] = allocations[account][index];
    });
    next = submitAllocation(next, { roundId, points }, ctx(account));
  }
  return next;
}

function attempt(state, index, outcome) {
  let next = recordFalsification(state, { hypothesisId: ids(state)[index], status: 'attempted' }, ctx('acc-1'));
  if (outcome) next = recordFalsification(next, { hypothesisId: ids(state)[index], status: 'result', outcome }, ctx('acc-1'));
  return next;
}

const CONVERGED = { 'acc-1': [90, 10, 0], 'acc-2': [80, 20, 0] };
const SPREAD = { 'acc-1': [50, 30, 20], 'acc-2': [40, 35, 25] };
const TIED = { 'acc-1': [50, 50, 0], 'acc-2': [50, 50, 0] };

test('without a closed round the gate is closed and says so', () => {
  const gate = evaluateGate(board());
  assert.equal(gate.passes, false);
  assert.equal(check(gate, 'round_closed').passes, false);
  assert.equal(check(gate, 'no_open_round').passes, true);
  assert.equal(check(gate, 'entropy').detail, 'Needs a closed round.');
  assert.equal(gate.leaderId, null);
  assert.equal(gate.roundNumber, null);
});

test('an open round closes the gate', () => {
  let state = runRound(board(), CONVERGED);
  state = attempt(state, 0, 'supports');
  assert.equal(evaluateGate(state).passes, true);
  state = openNewRound(state, {}, ctx('acc-1'));
  const gate = evaluateGate(state);
  assert.equal(gate.passes, false);
  assert.equal(check(gate, 'no_open_round').passes, false);
  assert.equal(check(gate, 'no_open_round').detail, 'Round 2 is still open.');
});

test('the gate opens when the leader survived an attempted falsification and entropy is below the threshold', () => {
  const state = attempt(runRound(board(), CONVERGED), 0, 'supports');
  const gate = evaluateGate(state);
  assert.equal(gate.passes, true);
  assert.deepEqual(gate.checks.map((item) => item.passes), [true, true, true, true, true, true]);
  assert.equal(gate.leaderLabel, 'H1');
  assert.equal(gate.roundNumber, 1);
  assert.equal(gate.participants, 2);
  assert.ok(Math.abs(gate.entropy - 0.3848) < 0.001);
  assert.deepEqual(gate.warnings, []);
});

test('a falsification that was never attempted, or has no result, keeps the gate closed', () => {
  const notAttempted = evaluateGate(runRound(board(), CONVERGED));
  assert.equal(check(notAttempted, 'falsification').passes, false);
  assert.equal(check(notAttempted, 'falsification').detail, 'No falsification attempt has been recorded.');
  assert.equal(notAttempted.passes, false);

  const attempted = evaluateGate(attempt(runRound(board(), CONVERGED), 0, null));
  assert.equal(check(attempted, 'falsification').passes, false);
  assert.equal(check(attempted, 'falsification').detail, 'An attempt was started but has no recorded result.');
});

test('a falsification that refutes the leader keeps the gate closed; an inconclusive one opens it with a warning', () => {
  const refuted = evaluateGate(attempt(runRound(board(), CONVERGED), 0, 'refutes'));
  assert.equal(check(refuted, 'falsification').passes, false);
  assert.equal(check(refuted, 'falsification').detail, 'The recorded result refutes the hypothesis.');
  assert.equal(refuted.passes, false);

  const inconclusive = evaluateGate(attempt(runRound(board(), CONVERGED), 0, 'inconclusive'));
  assert.equal(check(inconclusive, 'falsification').passes, true);
  assert.equal(inconclusive.passes, true);
  assert.equal(inconclusive.warnings.length, 1);
  assert.match(inconclusive.warnings[0], /inconclusive/);
});

test('the falsification of another hypothesis does not open the gate', () => {
  const state = attempt(runRound(board(), CONVERGED), 1, 'supports');
  const gate = evaluateGate(state);
  assert.equal(gate.leaderLabel, 'H1');
  assert.equal(check(gate, 'falsification').passes, false);
});

test('entropy at or above the threshold keeps the gate closed', () => {
  const gate = evaluateGate(attempt(runRound(board(), SPREAD), 0, 'supports'));
  assert.equal(check(gate, 'entropy').passes, false);
  assert.match(check(gate, 'entropy').detail, /is not below the threshold 0.75/);
  assert.ok(gate.warnings.some((warning) => /less than half/.test(warning)));

  const strict = attempt(runRound(board({ threshold: 0.3 }), CONVERGED), 0, 'supports');
  assert.equal(check(evaluateGate(strict), 'entropy').passes, false, 'entropy 0.38 is not below 0.30');
  const lenient = attempt(runRound(board({ threshold: 0.5 }), CONVERGED), 0, 'supports');
  assert.equal(evaluateGate(lenient).passes, true);
});

test('a tie has no single leader, so the gate is closed', () => {
  const gate = evaluateGate(attempt(runRound(board(), TIED), 0, 'supports'));
  assert.equal(check(gate, 'single_leader').passes, false);
  assert.equal(check(gate, 'single_leader').detail, 'H1, H2 are tied at 50%.');
  assert.equal(check(gate, 'falsification').detail, 'There is no single leading hypothesis.');
  assert.equal(gate.leaderId, null);
  assert.equal(gate.passes, false);
});

test('a rejected leader keeps the gate closed', () => {
  let state = attempt(runRound(board(), CONVERGED), 0, 'supports');
  state = setHypothesisState(state, { hypothesisId: ids(state)[0], state: 'rejected' }, ctx('acc-1'));
  const gate = evaluateGate(state);
  assert.equal(check(gate, 'leader_open').passes, false);
  assert.equal(check(gate, 'leader_open').detail, 'H1 has been rejected.');
  assert.equal(gate.passes, false);
});

test('a round with a single participant opens the gate with a warning', () => {
  const state = attempt(runRound(board(), { 'acc-1': [100, 0, 0] }), 0, 'supports');
  const gate = evaluateGate(state);
  assert.equal(gate.passes, true);
  assert.ok(gate.warnings.some((warning) => /single participant/.test(warning)));
});

test('the threshold is read from the state, and the default is used when it is missing', () => {
  const state = attempt(runRound(board({ threshold: 0.5 }), CONVERGED), 0, 'supports');
  assert.equal(evaluateGate(state).threshold, 0.5);
  const broken = structuredClone(state);
  delete broken.threshold;
  assert.equal(evaluateGate(broken).threshold, 0.75);
});

test('closure status: no closure, a valid root cause, a valid collapse', () => {
  const open = attempt(runRound(board(), CONVERGED), 0, 'supports');
  const none = closureStatus(open);
  assert.equal(none.valid, false);
  assert.deepEqual(none.problems, ['No closure decision has been recorded.']);

  const declared = declareRootCause(open, { reasons: 'Because.' }, ctx('acc-1'));
  const valid = closureStatus(declared);
  assert.equal(valid.valid, true);
  assert.equal(valid.decision, CLOSURE_DECISION.ROOT_CAUSE);
  assert.deepEqual(valid.problems, []);

  const spread = runRound(board(), SPREAD);
  const collapsed = recordCollapse(spread, { reasons: 'Two explanations remain and the data cannot separate them.' }, ctx('acc-1'));
  assert.equal(closureStatus(collapsed).valid, true);
  assert.equal(closureStatus(collapsed).decision, CLOSURE_DECISION.COLLAPSE);
});

test('closure status: the decision stops holding when the investigation changes', () => {
  const declared = declareRootCause(attempt(runRound(board(), CONVERGED), 0, 'supports'), {}, ctx('acc-1'));

  const changed = structuredClone(declared);
  changed.revision += 1;
  const changedStatus = closureStatus(changed);
  assert.equal(changedStatus.valid, false);
  assert.match(changedStatus.problems[0], /changed after the closure decision/);

  const reopened = structuredClone(declared);
  reopened.rounds.push({ id: 'r2', number: 2, status: 'open', hypothesisIds: ids(reopened), participants: {}, result: null });
  assert.ok(closureStatus(reopened).problems.includes('A round is open.'));

  const broken = structuredClone(declared);
  broken.hypotheses[0].state = 'rejected';
  const brokenStatus = closureStatus(broken);
  assert.equal(brokenStatus.valid, false);
  assert.ok(brokenStatus.problems.includes('The leading hypothesis has not been rejected'));

  const other = structuredClone(declared);
  other.closure.hypothesisId = ids(other)[1];
  assert.ok(closureStatus(other).problems.includes('The leading hypothesis is no longer the one that was declared.'));

  const unknown = structuredClone(declared);
  unknown.closure.decision = 'something_else';
  assert.ok(closureStatus(unknown).problems.includes('The closure decision is not recognised.'));

  const collapseNoRound = structuredClone(declared);
  collapseNoRound.closure = { decision: CLOSURE_DECISION.COLLAPSE, hypothesisId: null, revision: collapseNoRound.revision };
  collapseNoRound.rounds = [];
  assert.ok(closureStatus(collapseNoRound).problems.includes('No round has been closed.'));
});

test('a summary mirrored into an issue property is enough to validate a closure', () => {
  const declared = declareRootCause(attempt(runRound(board(), CONVERGED), 0, 'supports'), { reasons: 'Because.' }, ctx('acc-1'));
  const summary = buildSummary(declared);
  assert.equal(summary.app, 'differential');
  assert.equal(summary.status, 'closed');
  assert.equal(summary.gate.passes, true);
  assert.equal(summary.closure.decision, 'root_cause');
  assert.ok(!JSON.stringify(summary).includes('points'), 'the summary carries no individual allocation');

  const rebuilt = stateFromSummary(summary);
  assert.equal(closureStatus(rebuilt).valid, true);
  assert.equal(evaluateGate(rebuilt).leaderLabel, 'H1');
  assert.equal(stateFromSummary(null), null);
  assert.equal(stateFromSummary({ app: 'something-else' }), null);
  assert.equal(stateFromSummary({ app: 'differential' }), null);
});

function validatorWith({ state = null, load = null, property = null, propertyError = null }) {
  const store = { load: load || (async () => state) };
  const jira = {
    getIssueProperty: async () => {
      if (propertyError) throw propertyError;
      return property;
    },
  };
  return createValidator({ store, jira, log: silentLog });
}

test('the validator blocks an issue without an investigation', async () => {
  const validate = validatorWith({ state: null });
  assert.deepEqual(await validate({ issue: { id: '10001' } }), { result: false, errorMessage: MESSAGES.noInvestigation });
  assert.deepEqual(await validate({}), { result: false, errorMessage: MESSAGES.noInvestigation });
});

test('the validator blocks a round that is open, or a closed round without a closure decision', async () => {
  const open = validatorWith({ state: openNewRound(board(), {}, ctx('acc-1')) });
  assert.deepEqual(await open({ issue: { id: '10001' } }), { result: false, errorMessage: MESSAGES.roundOpen });

  const undecided = validatorWith({ state: runRound(board(), CONVERGED) });
  assert.deepEqual(await undecided({ issue: { id: '10001' } }), { result: false, errorMessage: MESSAGES.noClosure });
});

test('the validator lets a recorded closure through and names the failing conditions otherwise', async () => {
  const declared = declareRootCause(attempt(runRound(board(), CONVERGED), 0, 'supports'), {}, ctx('acc-1'));
  assert.deepEqual(await validatorWith({ state: declared })({ issue: { id: '10001' } }), { result: true });

  const collapsed = recordCollapse(runRound(board(), SPREAD), { reasons: 'Two explanations remain and the data cannot separate them.' }, ctx('acc-1'));
  assert.deepEqual(await validatorWith({ state: collapsed })({ issue: { id: '10001' } }), { result: true });

  const broken = structuredClone(declared);
  broken.hypotheses[0].falsification.outcome = 'refutes';
  const outcome = await validatorWith({ state: broken })({ issue: { id: '10001' } });
  assert.equal(outcome.result, false);
  assert.match(outcome.errorMessage, /^Differential: the gate is not satisfied\. The leading hypothesis survived an attempted falsification\.$/);
});

test('the validator falls back to the issue property when storage cannot be read, and fails closed when nothing can be read', async () => {
  const declared = declareRootCause(attempt(runRound(board(), CONVERGED), 0, 'supports'), {}, ctx('acc-1'));
  const summary = buildSummary(declared);
  const failure = new Error('storage unavailable');

  const fallback = validatorWith({ load: async () => { throw failure; }, property: summary });
  assert.deepEqual(await fallback({ issue: { id: '10001' } }), { result: true });

  const unreadable = validatorWith({ load: async () => { throw failure; }, propertyError: failure });
  assert.deepEqual(await unreadable({ issue: { id: '10001' } }), { result: false, errorMessage: MESSAGES.unreadable });

  const missing = validatorWith({ load: async () => { throw failure; }, property: null });
  assert.deepEqual(await missing({ issue: { id: '10001' } }), { result: false, errorMessage: MESSAGES.noInvestigation });
});

test('the threshold is part of the gate, not of the validator', () => {
  let state = board();
  state = setThreshold(state, { threshold: 0.2 }, ctx('acc-1'));
  state = attempt(runRound(state, CONVERGED), 0, 'supports');
  assert.equal(evaluateGate(state).passes, false);
  assert.throws(() => declareRootCause(state, {}, ctx('acc-1')), /gate is not satisfied: Entropy is below the threshold/);
});

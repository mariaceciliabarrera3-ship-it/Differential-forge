'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../src/config');
const {
  createState,
  addHypothesis,
  setFalsificationTest,
  recordFalsification,
  setHypothesisState,
  setThreshold,
  openNewRound,
  cancelRound,
  joinRound,
  leaveRound,
  submitAllocation,
  addEvidence,
  removeEvidence,
  declareRootCause,
  recordCollapse,
  reopen,
  markPostmortemPublished,
} = require('../src/core/state');
const { buildView } = require('../src/core/view');
const { contextFactory } = require('./helpers/context');

const ctx = contextFactory();

function withHypotheses(statements = ['First', 'Second', 'Third'], options = {}) {
  let state = createState(ctx('acc-1'), options);
  for (const statement of statements) state = addHypothesis(state, { statement }, ctx('acc-1'));
  return state;
}

function ids(state) {
  return state.hypotheses.map((hypothesis) => hypothesis.id);
}

/** Two participants, 85% on the first hypothesis, entropy about 0.38 over three hypotheses. */
function closedRound(state, roundId) {
  let next = joinRound(state, { roundId }, ctx('acc-2'));
  next = submitAllocation(next, { roundId, points: { [ids(next)[0]]: 90, [ids(next)[1]]: 10 } }, ctx('acc-1'));
  next = submitAllocation(next, { roundId, points: { [ids(next)[0]]: 80, [ids(next)[1]]: 20 } }, ctx('acc-2'));
  return next;
}

/** A state whose gate is open: one closed round, the leader's falsification supports it. */
function gateOpen() {
  let state = withHypotheses();
  state = openNewRound(state, {}, ctx('acc-1'));
  state = closedRound(state, state.rounds[0].id);
  state = setFalsificationTest(state, { hypothesisId: ids(state)[0], test: 'If the pool is exhausted, raising its size should cut latency.' }, ctx('acc-1'));
  state = recordFalsification(state, { hypothesisId: ids(state)[0], status: 'attempted' }, ctx('acc-1'));
  state = recordFalsification(state, { hypothesisId: ids(state)[0], status: 'result', outcome: 'supports', note: 'No change.' }, ctx('acc-1'));
  return state;
}

test('hypotheses are labelled in order and validated', () => {
  const state = withHypotheses(['  Pool exhausted  ', 'Gateway slow']);
  assert.deepEqual(state.hypotheses.map((hypothesis) => hypothesis.label), ['H1', 'H2']);
  assert.equal(state.hypotheses[0].statement, 'Pool exhausted');
  assert.equal(state.hypotheses[0].state, 'open');
  assert.equal(state.hypotheses[0].falsification.status, 'not_attempted');
  assert.equal(state.revision, 2);
  assert.throws(() => addHypothesis(state, { statement: '   ' }, ctx('acc-1')), /statement is required/);
  assert.throws(() => addHypothesis(state, { statement: 'x'.repeat(config.MAX_STATEMENT_LENGTH + 1) }, ctx('acc-1')), /at most 400 characters/);
  assert.throws(() => addHypothesis(state, {}, ctx('acc-1')), /statement is required/);
});

test('an investigation holds at most the configured number of hypotheses', () => {
  const statements = Array.from({ length: config.MAX_HYPOTHESES }, (unused, index) => `Hypothesis ${index}`);
  const state = withHypotheses(statements);
  assert.equal(state.hypotheses.length, config.MAX_HYPOTHESES);
  assert.throws(() => addHypothesis(state, { statement: 'One too many' }, ctx('acc-1')), /at most 12 hypotheses/);
});

test('a round needs two open hypotheses and only one round can be open', () => {
  const single = withHypotheses(['Only one']);
  assert.throws(() => openNewRound(single, {}, ctx('acc-1')), /at least 2 open hypotheses/);
  const state = withHypotheses();
  const open = openNewRound(state, {}, ctx('acc-1'));
  assert.equal(open.rounds[0].status, 'open');
  assert.deepEqual(open.rounds[0].hypothesisIds, ids(open));
  assert.throws(() => openNewRound(open, {}, ctx('acc-1')), /already open/);
  assert.throws(() => addHypothesis(open, { statement: 'Late' }, ctx('acc-1')), /while a round is open/);
});

test('the round closes when every participant has submitted', () => {
  let state = withHypotheses();
  state = openNewRound(state, {}, ctx('acc-1'));
  const roundId = state.rounds[0].id;
  assert.deepEqual(Object.keys(state.rounds[0].participants), ['acc-1'], 'the person who opens a round takes part in it');
  state = joinRound(state, { roundId }, ctx('acc-2'));

  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 90, [ids(state)[1]]: 10 } }, ctx('acc-1'));
  assert.equal(state.rounds[0].status, 'open');
  assert.equal(state.rounds[0].result, null);

  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 80, [ids(state)[1]]: 20 } }, ctx('acc-2'));
  const round = state.rounds[0];
  assert.equal(round.status, 'closed');
  assert.equal(round.result.participants, 2);
  assert.equal(round.result.leaderId, ids(state)[0]);
  assert.equal(round.result.distribution[ids(state)[0]], 0.85);
  assert.ok(Math.abs(round.result.entropy - 0.3848) < 0.001, `entropy was ${round.result.entropy}`);
  assert.deepEqual(state.audit.map((entry) => entry.action).slice(-3), ['allocation.submitted', 'allocation.submitted', 'round.closed']);
});

test('submitting joins the round, and an allocation can be revised until the round closes', () => {
  let state = withHypotheses();
  state = openNewRound(state, {}, ctx('acc-1'));
  const roundId = state.rounds[0].id;
  state = joinRound(state, { roundId }, ctx('acc-2'));

  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 70, [ids(state)[1]]: 30 } }, ctx('acc-1'));
  assert.equal(Object.keys(state.rounds[0].participants).length, 2);
  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 60, [ids(state)[1]]: 40 } }, ctx('acc-1'));
  assert.equal(state.rounds[0].participants['acc-1'].submission.revisions, 2);
  assert.equal(state.rounds[0].participants['acc-1'].submission.points[ids(state)[0]], 60);
  assert.equal(state.rounds[0].status, 'open');
  assert.equal(state.audit[state.audit.length - 1].action, 'allocation.revised');

  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 55, [ids(state)[1]]: 45 } }, ctx('acc-2'));
  assert.equal(state.rounds[0].status, 'closed');
  assert.equal(state.rounds[0].result.participants, 2);
});

test('an allocation has to total 100 points across the hypotheses of the round', () => {
  let state = withHypotheses();
  state = openNewRound(state, {}, ctx('acc-1'));
  const roundId = state.rounds[0].id;
  assert.throws(() => submitAllocation(state, { roundId, points: { [ids(state)[0]]: 60, [ids(state)[1]]: 30 } }, ctx('acc-1')), /exactly 100 points/);
  assert.throws(() => submitAllocation(state, { roundId, points: { [ids(state)[0]]: 100, unknown: 0 } }, ctx('acc-1')), /not in this round/);
  assert.throws(() => submitAllocation(state, { roundId, points: {} }, ctx('acc-1')), /exactly 100 points/);
  assert.throws(() => submitAllocation(state, { roundId: 'nope', points: { [ids(state)[0]]: 100 } }, ctx('acc-1')), /That round does not exist/);
  assert.deepEqual(Object.keys(state.rounds[0].participants), ['acc-1']);
  assert.equal(state.rounds[0].participants['acc-1'].submission, null);
});

test('the view of an open round hides the result, the range and other people’s points', () => {
  let state = withHypotheses();
  state = openNewRound(state, {}, ctx('acc-1'));
  const roundId = state.rounds[0].id;
  state = joinRound(state, { roundId }, ctx('acc-2'));
  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 73, [ids(state)[1]]: 27 } }, ctx('acc-1'));
  assert.equal(state.rounds[0].status, 'open');

  const view = buildView(state, { accountId: 'acc-2' });
  assert.equal(view.openRound.result, null);
  assert.equal(view.openRound.stats, null);
  assert.equal(view.openRound.individual, null);
  assert.equal(view.openRound.mySubmission, null);
  assert.equal(view.rounds.length, 0);
  assert.equal(view.gate.passes, false);
  assert.ok(view.openRound.participantList.every((participant) => !('points' in participant)));
  assert.ok(!JSON.stringify(view).includes('73'), 'the other participant’s points must not appear anywhere in the view');

  const mine = buildView(state, { accountId: 'acc-1' });
  assert.equal(mine.openRound.mySubmission.points[ids(state)[0]], 73);
  assert.equal(mine.openRound.result, null);
});

test('the audit log never records the points themselves', () => {
  let state = withHypotheses();
  state = openNewRound(state, {}, ctx('acc-1'));
  const roundId = state.rounds[0].id;
  state = joinRound(state, { roundId }, ctx('acc-2'));
  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 73, [ids(state)[1]]: 27 } }, ctx('acc-1'));
  const serialised = JSON.stringify(state.audit);
  assert.ok(!serialised.includes('73'));
  assert.ok(!serialised.includes('points'));
  assert.equal(state.audit[state.audit.length - 1].action, 'allocation.submitted');
  assert.equal(state.audit[state.audit.length - 1].detail, 'Round 1.');
});

test('a closed round shows the distribution and the range, but never who gave what', () => {
  let state = withHypotheses();
  state = openNewRound(state, {}, ctx('acc-1'));
  const roundId = state.rounds[0].id;
  state = closedRound(state, roundId);
  const view = buildView(state, { accountId: 'acc-3' });
  const round = view.rounds[0];
  assert.equal(round.result.distribution[ids(state)[0]], 0.85);
  assert.equal(round.individual, null);
  assert.equal(round.stats[ids(state)[0]].min, 0.8);
  assert.equal(round.stats[ids(state)[0]].max, 0.9);
  assert.equal(round.stats[ids(state)[0]].nonZero, 2);
  assert.equal(round.stats[ids(state)[2]].nonZero, 0);
  assert.equal(view.openRound, null);
});

test('participants can leave before submitting, and a round can be cancelled only before the first submission', () => {
  let state = withHypotheses();
  state = openNewRound(state, {}, ctx('acc-1'));
  const roundId = state.rounds[0].id;
  state = joinRound(state, { roundId }, ctx('acc-2'));
  state = leaveRound(state, { roundId }, ctx('acc-2'));
  assert.deepEqual(Object.keys(state.rounds[0].participants), ['acc-1']);
  assert.throws(() => leaveRound(state, { roundId }, ctx('acc-2')), /have not joined/);

  state = cancelRound(state, { roundId }, ctx('acc-1'));
  assert.equal(state.rounds[0].status, 'cancelled');
  assert.equal(state.rounds.length, 1);

  let second = openNewRound(state, {}, ctx('acc-1'));
  const secondId = second.rounds[1].id;
  second = joinRound(second, { roundId: secondId }, ctx('acc-2'));
  second = submitAllocation(second, { roundId: secondId, points: { [ids(second)[0]]: 100 } }, ctx('acc-1'));
  assert.equal(second.rounds[1].status, 'open');
  assert.throws(() => cancelRound(second, { roundId: secondId }, ctx('acc-1')), /submissions cannot be cancelled/);
  assert.throws(() => leaveRound(second, { roundId: secondId }, ctx('acc-1')), /cannot leave a round after submitting/);
});

test('a round with a single participant closes when that participant submits', () => {
  let state = withHypotheses();
  state = openNewRound(state, {}, ctx('acc-1'));
  state = submitAllocation(state, { roundId: state.rounds[0].id, points: { [ids(state)[0]]: 100 } }, ctx('acc-1'));
  assert.equal(state.rounds[0].status, 'closed');
  assert.equal(state.rounds[0].result.participants, 1);
  assert.equal(state.rounds[0].result.entropy, 0);
});

test('the threshold is validated and fixed once the first round is opened', () => {
  let state = withHypotheses();
  assert.throws(() => setThreshold(state, { threshold: 2 }, ctx('acc-1')), /between 0.05 and 0.95/);
  assert.throws(() => setThreshold(state, { threshold: 'low' }, ctx('acc-1')), /must be a number/);
  state = setThreshold(state, { threshold: 0.6 }, ctx('acc-1'));
  assert.equal(state.threshold, 0.6);
  state = openNewRound(state, {}, ctx('acc-1'));
  assert.throws(() => setThreshold(state, { threshold: 0.9 }, ctx('acc-1')), /fixed once the first round/);
});

test('the falsification status only moves forward and a result can be corrected', () => {
  let state = withHypotheses();
  const id = ids(state)[0];
  assert.throws(() => recordFalsification(state, { hypothesisId: id, status: 'attempted' }, ctx('acc-1')), /Record what would show this hypothesis to be false/);
  state = setFalsificationTest(state, { hypothesisId: id, test: '  If false, X.  ' }, ctx('acc-1'));
  assert.equal(state.hypotheses[0].falsification.test, 'If false, X.');

  assert.throws(() => recordFalsification(state, { hypothesisId: id, status: 'result', outcome: 'supports' }, ctx('acc-1')), /Mark the falsification as attempted/);
  assert.throws(() => recordFalsification(state, { hypothesisId: id, status: 'done' }, ctx('acc-1')), /"attempted" or "result"/);
  state = recordFalsification(state, { hypothesisId: id, status: 'attempted' }, ctx('acc-1'));
  assert.equal(state.hypotheses[0].falsification.status, 'attempted');
  assert.throws(() => recordFalsification(state, { hypothesisId: id, status: 'attempted' }, ctx('acc-1')), /already been recorded/);
  assert.throws(() => recordFalsification(state, { hypothesisId: id, status: 'result', outcome: 'maybe' }, ctx('acc-1')), /"supports", "refutes" or "inconclusive"/);

  state = recordFalsification(state, { hypothesisId: id, status: 'result', outcome: 'inconclusive', note: 'Inconclusive.' }, ctx('acc-1'));
  assert.equal(state.hypotheses[0].falsification.outcome, 'inconclusive');
  state = recordFalsification(state, { hypothesisId: id, status: 'result', outcome: 'refutes' }, ctx('acc-1'));
  assert.equal(state.hypotheses[0].falsification.outcome, 'refutes');
  assert.equal(state.hypotheses[0].falsification.note, '');
  assert.throws(() => recordFalsification(state, { hypothesisId: 'nope', status: 'attempted' }, ctx('acc-1')), /does not exist/);
});

test('a hypothesis can be rejected and reopened, but not while a round is open; rejected hypotheses leave the next round', () => {
  let state = withHypotheses();
  state = setHypothesisState(state, { hypothesisId: ids(state)[0], state: 'rejected' }, ctx('acc-1'));
  assert.equal(state.hypotheses[0].state, 'rejected');
  assert.throws(() => setHypothesisState(state, { hypothesisId: ids(state)[0], state: 'rejected' }, ctx('acc-1')), /already rejected/);
  assert.throws(() => setHypothesisState(state, { hypothesisId: ids(state)[0], state: 'confirmed' }, ctx('acc-1')), /"open" or "rejected"/);

  state = openNewRound(state, {}, ctx('acc-1'));
  assert.deepEqual(state.rounds[0].hypothesisIds, ids(state).slice(1));
  assert.throws(() => setHypothesisState(state, { hypothesisId: ids(state)[1], state: 'rejected' }, ctx('acc-1')), /while a round is open/);

  state = cancelRound(state, { roundId: state.rounds[0].id }, ctx('acc-1'));
  state = setHypothesisState(state, { hypothesisId: ids(state)[0], state: 'open' }, ctx('acc-1'));
  assert.equal(state.hypotheses[0].state, 'open');
});

test('evidence is validated, can be added after the closure, and only its author can remove it', () => {
  let state = withHypotheses();
  const id = ids(state)[0];
  assert.throws(() => addEvidence(state, { hypothesisId: id, direction: 'sideways', label: 'x' }, ctx('acc-1')), /"for" or "against"/);
  assert.throws(() => addEvidence(state, { hypothesisId: id, direction: 'for', label: ' ' }, ctx('acc-1')), /description is required/);

  state = addEvidence(state, { hypothesisId: id, direction: 'against', kind: 'commit', label: 'Revert did not help', ref: 'abc123' }, ctx('acc-1'));
  state = addEvidence(state, { hypothesisId: id, direction: 'for', kind: 'unknown-kind', label: 'Timing matches' }, ctx('acc-2'));
  assert.equal(state.evidence[0].kind, 'commit');
  assert.equal(state.evidence[1].kind, 'other');
  assert.equal(state.revision, 3, 'adding evidence is not a structural change');

  assert.throws(() => removeEvidence(state, { evidenceId: state.evidence[0].id }, ctx('acc-2')), /Only the person who recorded/);
  state = removeEvidence(state, { evidenceId: state.evidence[0].id }, ctx('acc-1'));
  assert.equal(state.evidence.length, 1);

  const closed = declareRootCause(gateOpen(), { reasons: 'Because.' }, ctx('acc-1'));
  const withEvidence = addEvidence(closed, { hypothesisId: ids(closed)[0], direction: 'for', label: 'Late finding' }, ctx('acc-2'));
  assert.equal(withEvidence.evidence.length, 1);
});

test('evidence cited as influential in a round cannot be removed', () => {
  let state = withHypotheses();
  state = addEvidence(state, { hypothesisId: ids(state)[0], direction: 'for', label: 'Logs' }, ctx('acc-1'));
  const evidenceId = state.evidence[0].id;
  state = openNewRound(state, {}, ctx('acc-1'));
  const roundId = state.rounds[0].id;
  state = joinRound(state, { roundId }, ctx('acc-2'));
  assert.throws(() => submitAllocation(state, { roundId, points: { [ids(state)[0]]: 100 }, influentialEvidence: ['nope'] }, ctx('acc-2')), /does not exist/);
  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 100 }, influentialEvidence: [evidenceId] }, ctx('acc-1'));
  assert.equal(state.rounds[0].status, 'open');
  assert.throws(() => removeEvidence(state, { evidenceId }, ctx('acc-1')), /cited as influential/);
});

test('a root cause can be declared only when the gate is satisfied', () => {
  const blocked = withHypotheses();
  assert.throws(() => declareRootCause(blocked, {}, ctx('acc-1')), /gate is not satisfied/);

  const open = gateOpen();
  const closed = declareRootCause(open, { reasons: '  The pool was exhausted.  ' }, ctx('acc-2'));
  assert.equal(closed.closure.decision, 'root_cause');
  assert.equal(closed.closure.hypothesisId, ids(closed)[0]);
  assert.equal(closed.closure.reasons, 'The pool was exhausted.');
  assert.equal(closed.closure.decidedBy, 'acc-2');
  assert.equal(closed.closure.revision, closed.revision);
  assert.equal(closed.hypotheses[0].state, 'confirmed');
  assert.equal(closed.closure.snapshot.entropy, open.rounds[0].result.entropy);
  assert.equal(closed.closure.snapshot.falsificationOutcome, 'supports');

  assert.throws(() => declareRootCause(closed, {}, ctx('acc-1')), /already recorded/);
  assert.throws(() => addHypothesis(closed, { statement: 'Late' }, ctx('acc-1')), /Reopen the investigation/);
  assert.throws(() => openNewRound(closed, {}, ctx('acc-1')), /Reopen the investigation/);
  const published = markPostmortemPublished(closed, { commentId: '42' }, ctx('acc-1'));
  assert.equal(published.postmortem.commentId, '42');
  assert.equal(published.revision, closed.revision);

  const reopened = reopen(published, { reason: 'New evidence' }, ctx('acc-1'));
  assert.equal(reopened.closure, null);
  assert.equal(reopened.postmortem, null);
  assert.equal(reopened.hypotheses[0].state, 'open');
  assert.ok(reopened.revision > closed.revision);
  assert.throws(() => reopen(reopened, {}, ctx('acc-1')), /not closed/);
});

test('a collapse under uncertainty needs a closed round and reasons', () => {
  const empty = withHypotheses();
  assert.throws(() => recordCollapse(empty, { reasons: 'We do not know enough to close this.' }, ctx('acc-1')), /at least one closed round/);

  let state = openNewRound(empty, {}, ctx('acc-1'));
  const roundId = state.rounds[0].id;
  state = joinRound(state, { roundId }, ctx('acc-2'));
  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 50, [ids(state)[1]]: 50 } }, ctx('acc-1'));
  assert.throws(() => recordCollapse(state, { reasons: 'Too early.' }, ctx('acc-1')), /Close the open round/);
  state = submitAllocation(state, { roundId, points: { [ids(state)[0]]: 50, [ids(state)[1]]: 50 } }, ctx('acc-2'));
  assert.throws(() => recordCollapse(state, { reasons: 'Too short' }, ctx('acc-1')), /at least 20 characters/);
  assert.throws(() => recordCollapse(state, {}, ctx('acc-1')), /reasons is required/);

  const collapsed = recordCollapse(state, { reasons: 'Two explanations remain and the data cannot separate them.' }, ctx('acc-1'));
  assert.equal(collapsed.closure.decision, 'collapse_under_uncertainty');
  assert.equal(collapsed.closure.hypothesisId, null);
  assert.equal(collapsed.closure.snapshot.roundNumber, 1);
  assert.equal(collapsed.hypotheses[0].state, 'open');
});

test('the pure functions never mutate the state they receive', () => {
  const base = withHypotheses();
  const state = setFalsificationTest(base, { hypothesisId: ids(base)[0], test: 'If false, X.' }, ctx('acc-1'));
  const before = JSON.stringify(state);
  addHypothesis(state, { statement: 'Another' }, ctx('acc-1'));
  openNewRound(state, {}, ctx('acc-1'));
  recordFalsification(state, { hypothesisId: ids(state)[0], status: 'attempted' }, ctx('acc-1'));
  addEvidence(state, { hypothesisId: ids(state)[0], direction: 'for', label: 'Logs' }, ctx('acc-1'));
  assert.equal(JSON.stringify(state), before);
});

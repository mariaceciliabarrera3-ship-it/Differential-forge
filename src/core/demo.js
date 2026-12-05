'use strict';

const config = require('../config');
const {
  createState,
  addHypothesis,
  setFalsificationTest,
  recordFalsification,
  openNewRound,
  joinRound,
  submitAllocation,
  addEvidence,
} = require('./state');

/**
 * Demo data: the checkout-latency example from the product brief, with
 * illustrative values. It is fictional and is stored as a normal investigation
 * marked `demo: true`, so that it can be recognised and removed.
 *
 * Round 1 puts 62% of the team's credibility on the connection pool. After the
 * evidence arrives, the pool hypothesis is falsified and round 2 moves 68% to
 * the promotion traffic, with entropy around 0.70, below the default threshold.
 */

const DEMO_PARTICIPANTS = Object.freeze(['demo:ana', 'demo:bruno', 'demo:caro']);

const HYPOTHESES = Object.freeze([
  {
    statement: 'The database connection pool is exhausted after the configuration change.',
    test: 'If the pool is exhausted, raising its size should cut latency.',
  },
  {
    statement: 'The payment gateway is slow.',
    test: 'If the gateway is slow, its response times should be high in the APM trace.',
  },
  {
    statement: 'The new release leaks memory.',
    test: 'If the release leaks memory, heap usage should keep growing after the release.',
  },
  {
    statement: 'A promotion is sending unusual traffic.',
    test: 'If the promotion traffic is the cause, rate-limiting the promotion should cut latency.',
  },
]);

const ROUND_ONE = Object.freeze({
  'demo:ana': [70, 10, 15, 5],
  'demo:bruno': [60, 15, 10, 15],
  'demo:caro': [56, 20, 9, 15],
});

const ROUND_TWO = Object.freeze({
  'demo:ana': [15, 5, 10, 70],
  'demo:bruno': [10, 10, 15, 65],
  'demo:caro': [12, 8, 11, 69],
});

function sequenceIds() {
  let counter = 0;
  return (prefix) => {
    counter += 1;
    return `${prefix}_demo_${counter}`;
  };
}

function isEmpty(state) {
  return Boolean(state) && state.hypotheses.length === 0 && state.rounds.length === 0 && state.evidence.length === 0 && !state.closure;
}

function buildDemo(ctx, options = {}) {
  const newId = sequenceIds();
  const now = Date.parse(ctx.now);
  const at = (hoursAgo) => new Date(now - hoursAgo * 3600000).toISOString();
  const as = (accountId, hoursAgo) => ({ accountId, now: at(hoursAgo), newId });

  /** Joins a round unless the participant is already in it (the opener takes part automatically). */
  const join = (state, roundId, participant, hoursAgo) => {
    const round = state.rounds.find((candidate) => candidate.id === roundId);
    if (round.participants[participant]) return state;
    return joinRound(state, { roundId }, as(participant, hoursAgo));
  };

  let state = createState(as(ctx.accountId, 26), { threshold: config.DEFAULT_THRESHOLD, issue: options.issue || null, demo: true });
  for (const hypothesis of HYPOTHESES) {
    state = addHypothesis(state, { statement: hypothesis.statement }, as(ctx.accountId, 26));
  }
  const ids = state.hypotheses.map((hypothesis) => hypothesis.id);
  state = setFalsificationTest(state, { hypothesisId: ids[0], test: HYPOTHESES[0].test }, as(ctx.accountId, 25));
  state = setFalsificationTest(state, { hypothesisId: ids[1], test: HYPOTHESES[1].test }, as(ctx.accountId, 25));
  state = setFalsificationTest(state, { hypothesisId: ids[2], test: HYPOTHESES[2].test }, as(ctx.accountId, 25));
  state = setFalsificationTest(state, { hypothesisId: ids[3], test: HYPOTHESES[3].test }, as(ctx.accountId, 25));

  state = openNewRound(state, {}, as('demo:ana', 24));
  const roundOne = state.rounds[0].id;
  for (const participant of DEMO_PARTICIPANTS) state = join(state, roundOne, participant, 24);
  for (const participant of DEMO_PARTICIPANTS) {
    state = submitAllocation(state, { roundId: roundOne, points: pointsFor(ROUND_ONE[participant], ids) }, as(participant, 23.5));
  }

  state = addEvidence(
    state,
    { hypothesisId: ids[1], direction: 'against', kind: 'link', label: 'The gateway status page shows no incident.', ref: 'https://status.example.com/payments' },
    as('demo:bruno', 22),
  );
  state = addEvidence(
    state,
    { hypothesisId: ids[2], direction: 'against', kind: 'deployment', label: 'Rolling back the release does not change latency.' },
    as('demo:caro', 21),
  );
  state = addEvidence(
    state,
    { hypothesisId: ids[0], direction: 'against', kind: 'other', label: 'Raising the pool size from 50 to 200 does not change latency.' },
    as('demo:ana', 19),
  );
  state = addEvidence(
    state,
    { hypothesisId: ids[3], direction: 'for', kind: 'other', label: 'Promotion traffic is four times the usual level on the checkout path.' },
    as('demo:ana', 18.5),
  );
  const evidenceIds = state.evidence.map((item) => item.id);

  state = recordFalsification(state, { hypothesisId: ids[0], status: 'attempted' }, as('demo:ana', 20));
  state = recordFalsification(
    state,
    { hypothesisId: ids[0], status: 'result', outcome: 'refutes', note: 'Pool raised from 50 to 200; p99 latency unchanged.' },
    as('demo:ana', 19),
  );
  state = recordFalsification(state, { hypothesisId: ids[3], status: 'attempted' }, as('demo:bruno', 18));
  state = recordFalsification(
    state,
    { hypothesisId: ids[3], status: 'result', outcome: 'supports', note: 'Rate limit applied to the promotion; latency returned to baseline.' },
    as('demo:bruno', 17),
  );

  state = openNewRound(state, {}, as('demo:ana', 16));
  const roundTwo = state.rounds[1].id;
  for (const participant of DEMO_PARTICIPANTS) state = join(state, roundTwo, participant, 16);
  for (const participant of DEMO_PARTICIPANTS) {
    state = submitAllocation(
      state,
      {
        roundId: roundTwo,
        points: pointsFor(ROUND_TWO[participant], ids),
        influentialEvidence: evidenceIds,
      },
      as(participant, 15.5),
    );
  }
  return state;
}

function pointsFor(values, ids) {
  const points = {};
  ids.forEach((id, index) => {
    points[id] = values[index];
  });
  return points;
}

module.exports = { buildDemo, isEmpty, DEMO_PARTICIPANTS };

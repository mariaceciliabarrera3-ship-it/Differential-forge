'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildDemo, isEmpty, DEMO_PARTICIPANTS } = require('../src/core/demo');
const { createState, declareRootCause } = require('../src/core/state');
const { evaluateGate } = require('../src/core/gate');
const { buildTrace, traceToMarkdown, traceToAdf } = require('../src/core/trace');
const { adfToText } = require('../src/core/adf');
const { percent, fixed } = require('../src/core/format');
const { contextFactory } = require('./helpers/context');

const ctx = contextFactory();

function demo(issue = { id: '10001', key: 'OPS-1', projectId: '10000', projectKey: 'OPS' }) {
  return buildDemo(ctx('acc-1'), { issue });
}

test('the demo data reproduces the example in the product brief', () => {
  const state = demo();
  assert.equal(state.demo, true);
  assert.deepEqual(state.issue, issueOf(state));
  assert.deepEqual(state.hypotheses.map((hypothesis) => hypothesis.label), ['H1', 'H2', 'H3', 'H4']);
  assert.equal(state.rounds.length, 2);
  assert.ok(state.rounds.every((round) => round.status === 'closed'));

  const first = state.rounds[0].result;
  const second = state.rounds[1].result;
  assert.equal(percent(first.distribution[state.hypotheses[0].id]), '62%');
  assert.equal(fixed(first.entropy), '0.78');
  assert.equal(first.leaderId, state.hypotheses[0].id);
  assert.equal(percent(second.distribution[state.hypotheses[3].id]), '68%');
  assert.equal(fixed(second.entropy), '0.70');
  assert.equal(second.leaderId, state.hypotheses[3].id);
  assert.equal(first.participants, DEMO_PARTICIPANTS.length);

  assert.equal(state.hypotheses[0].falsification.status, 'result');
  assert.equal(state.hypotheses[0].falsification.outcome, 'refutes');
  assert.equal(state.hypotheses[0].state, 'open', 'the falsified hypothesis falls, and the team decides what to do with it');
  assert.equal(state.hypotheses[3].falsification.outcome, 'supports');
  assert.equal(state.evidence.length, 4);
  assert.ok(Object.values(state.rounds[1].participants).every((participant) => participant.submission.influentialEvidence.length === 4));
});

function issueOf(state) {
  return { id: state.issue.id, key: state.issue.key, projectId: state.issue.projectId, projectKey: state.issue.projectKey };
}

test('the gate is open on the demo data, so a root cause can be declared', () => {
  const state = demo();
  const gate = evaluateGate(state);
  assert.equal(gate.passes, true);
  assert.equal(gate.leaderLabel, 'H4');
  assert.equal(gate.roundNumber, 2);
  const closed = declareRootCause(state, { reasons: 'Rate-limiting the promotion returned latency to baseline.' }, ctx('acc-1'));
  assert.equal(closed.closure.decision, 'root_cause');
  assert.equal(closed.hypotheses[3].state, 'confirmed');
});

test('demo data is only loaded into an empty investigation', () => {
  assert.equal(isEmpty(createState(ctx('acc-1'), {})), true);
  assert.equal(isEmpty(demo()), false);
  assert.equal(isEmpty(null), false);
});

test('the trace shows that the first hypothesis was not the cause', () => {
  const state = declareRootCause(demo(), { reasons: 'Because.' }, ctx('acc-1'));
  const trace = buildTrace(state);
  assert.equal(trace.rounds.length, 2);
  assert.equal(trace.firstLeader.label, 'H1');
  assert.equal(percent(trace.firstLeader.share), '62%');
  assert.equal(trace.firstLeader.tied, false);
  assert.equal(trace.cause.label, 'H4');
  assert.equal(trace.firstHypothesisWasCause, false);
  assert.ok(Math.abs(trace.hoursToClosure - 24) < 0.01, `hours to closure was ${trace.hoursToClosure}`);
  assert.deepEqual(trace.movement[0].shares.map((share) => percent(share)), ['62%', '12%']);
  assert.deepEqual(trace.movement[3].shares.map((share) => percent(share)), ['12%', '68%']);
  assert.equal(trace.influential.length, 4);
  assert.ok(trace.influential.every((item) => item.roundNumber === 2));
  assert.deepEqual(trace.closure, {
    decision: 'root_cause',
    reasons: 'Because.',
    decidedAt: state.closure.decidedAt,
    hypothesisLabel: 'H4',
  });
});

test('the Markdown trace carries the rounds, the evidence, the first hypothesis and the limits', () => {
  const state = declareRootCause(demo(), { reasons: 'Because.' }, ctx('acc-1'));
  const markdown = traceToMarkdown(state, { issueKey: 'OPS-1' });
  assert.match(markdown, /^## Differential trace — OPS-1/);
  assert.match(markdown, /\*\*Closure:\*\* root cause declared — H4/);
  assert.match(markdown, /\| Hypothesis \| T1 \(3\) \| T2 \(3\) \|/);
  assert.match(markdown, /\| H1 [^|]*\| 62% \| 12% \|/);
  assert.match(markdown, /Entropy by round: T1 0\.78 → T2 0\.70 \(threshold 0\.75\)\./);
  assert.match(markdown, /Leader by round: T1 H1 62% → T2 H4 68%\./);
  assert.match(markdown, /- T2: "The gateway status page shows no incident\." \(against H2\)\./);
  assert.match(markdown, /The first-round leader was H1 \(62%\)\. It was not declared as the cause\./);
  assert.match(markdown, /Time from the first round to the closure decision: 24\.0 hours\./);
  assert.match(markdown, /It is not a probability of truth\./);
  assert.match(markdown, /It does not show that the root cause is correct\./);
});

test('the ADF trace is a document whose text carries the same content', () => {
  const state = declareRootCause(demo(), { reasons: 'Because.' }, ctx('acc-1'));
  const adf = traceToAdf(state, { issueKey: 'OPS-1' });
  assert.equal(adf.type, 'doc');
  assert.equal(adf.version, 1);
  assert.ok(adf.content.some((node) => node.type === 'heading' && node.attrs.level === 2));
  assert.ok(adf.content.some((node) => node.type === 'bulletList'));
  const text = adfToText(adf, 5000);
  assert.match(text, /Differential trace — OPS-1/);
  assert.match(text, /Closure: root cause declared — H4/);
  assert.match(text, /T2 \(3 participants/);
  assert.match(text, /It was not declared as the cause\./);
  assert.match(text, /It does not show that the root cause is correct\./);
});

test('before a closure the trace says that no cause has been declared', () => {
  const trace = buildTrace(demo());
  assert.equal(trace.firstHypothesisWasCause, null);
  assert.equal(trace.cause, null);
  assert.equal(trace.closure, null);
  assert.equal(trace.hoursToClosure, null);
  assert.match(traceToMarkdown(demo()), /\*\*Closure:\*\* not recorded yet\./);
  assert.match(traceToMarkdown(demo()), /No root cause has been declared\./);
});

test('with no rounds the trace is empty but well formed', () => {
  const state = createState(ctx('acc-1'), {});
  const trace = buildTrace(state);
  assert.deepEqual(trace.rounds, []);
  assert.equal(trace.firstLeader, null);
  const markdown = traceToMarkdown(state);
  assert.match(markdown, /No round has been closed yet\./);
  assert.match(markdown, /No first round is on record\./);
  assert.equal(adfToText(traceToAdf(state), 5000), 'Differential trace Closure: not recorded yet. How the distribution moved No round has been closed yet. Evidence that investigators marked as influential None recorded. The first hypothesis No first round is on record. The distribution is the team’s recorded allocation of credibility. It is not a probability of truth. Entropy is an operational measure of how spread out the allocation is. It is not a measure of the team’s real uncertainty. The gate records a process. It does not show that the root cause is correct.');
});

test('the trace reports a tie in the first round and a first hypothesis that was the cause', () => {
  const blank = createState(ctx('acc-1'), {});
  const tied = {
    ...blank,
    hypotheses: [
      { id: 'a', label: 'H1', statement: 'A', state: 'confirmed', falsification: { test: 't', status: 'result', outcome: 'supports', note: '' } },
      { id: 'b', label: 'H2', statement: 'B', state: 'open', falsification: { test: 't', status: 'not_attempted', outcome: null, note: '' } },
    ],
    rounds: [
      {
        id: 'r1',
        number: 1,
        status: 'closed',
        openedAt: '2026-12-05T10:00:00.000Z',
        closedAt: '2026-12-05T11:00:00.000Z',
        hypothesisIds: ['a', 'b'],
        participants: {
          x: { submission: { points: { a: 50, b: 50 }, influentialEvidence: [] } },
          y: { submission: { points: { a: 50, b: 50 }, influentialEvidence: [] } },
        },
        result: { distribution: { a: 0.5, b: 0.5 }, entropy: 1, concentration: 0.5, leaderId: null, tiedLeaderIds: ['a', 'b'], participants: 2 },
      },
    ],
    closure: { decision: 'root_cause', hypothesisId: 'a', reasons: '', decidedAt: '2026-12-05T12:00:00.000Z', revision: 0 },
  };
  const trace = buildTrace(tied);
  assert.equal(trace.firstLeader.label, 'H1');
  assert.equal(trace.firstLeader.tied, true);
  assert.equal(trace.firstHypothesisWasCause, true);
  assert.equal(trace.hoursToClosure, 2);
  assert.match(traceToMarkdown(tied), /It was declared as the cause\./);
  assert.match(traceToMarkdown(tied), /Leader by round: T1 tie H1\/H2 50%\./);
});

test('adfToText reads common nodes and truncates', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'world', marks: [{ type: 'strong' }] }] },
      { type: 'paragraph', content: [{ type: 'mention', attrs: { id: '1', text: 'Ana' } }, { type: 'hardBreak' }, { type: 'emoji', attrs: { shortName: ':check:' } }] },
      { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'x' } }] },
      { type: 'inlineCard', attrs: { url: 'https://example.com' } },
    ],
  };
  assert.equal(adfToText(adf, 100), 'Hello world @Ana :check: [media] https://example.com');
  assert.equal(adfToText(adf, 5), 'Hell…');
  assert.equal(adfToText(null), '');
});

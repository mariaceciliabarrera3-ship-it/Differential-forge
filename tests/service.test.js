'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../src/config');
const { createStore } = require('../src/storage/store');
const { createInvestigationService } = require('../src/services/investigation');
const { createValidator } = require('../src/validator');
const { MemoryKvs } = require('./helpers/memory-kvs');
const { createFakeJira, silentLog } = require('./helpers/context');

function setup() {
  const kvs = new MemoryKvs();
  const store = createStore(kvs);
  const jira = createFakeJira();
  jira.validator = createValidator({ store, jira, log: silentLog });
  let clock = Date.parse('2026-12-05T10:00:00.000Z');
  let counter = 0;
  const service = createInvestigationService({
    store,
    jira,
    log: silentLog,
    now: () => new Date((clock += 1000)).toISOString(),
    ids: (prefix) => `${prefix}_${(counter += 1)}`,
  });
  const run = (name, accountId = 'acc-1', payload = {}) =>
    service.run(name, { context: { accountId, extension: { issue: { id: '10001', key: 'OPS-1' } } }, payload });
  return { kvs, store, jira, service, run };
}

const hypothesisIds = (view) => view.hypotheses.map((hypothesis) => hypothesis.id);

test('an issue without an investigation returns an empty view', async () => {
  const { run } = setup();
  const response = await run('getView');
  assert.equal(response.ok, true);
  assert.equal(response.view.exists, false);
  assert.equal(response.view.me, 'acc-1');
  assert.deepEqual(response.view.permissions, { canEdit: true, canResolve: true, canComment: true });
  assert.equal(response.view.limits.pointsPerParticipant, 100);
  assert.equal(response.view.threshold, config.DEFAULT_THRESHOLD);
  assert.equal(response.view.openRound, null);
  assert.deepEqual(response.view.hypotheses, []);
  assert.equal(response.view.gate.passes, false);
  assert.equal(response.view.trace.markdown.includes('No round has been closed yet.'), true);
});

test('bootstrapping creates the investigation once, with the issue and the default threshold', async () => {
  const { run, jira, store } = setup();
  const created = await run('bootstrap', 'acc-1', { threshold: 0.6 });
  assert.equal(created.ok, true);
  assert.equal(created.view.exists, true);
  assert.deepEqual(created.view.issue, { id: '10001', key: 'OPS-1', projectId: '10000', projectKey: 'OPS' });
  assert.equal(created.view.threshold, 0.6);
  assert.equal(created.view.demo, false);

  const again = await run('bootstrap', 'acc-2');
  assert.equal(again.ok, true);
  assert.equal(again.view.createdAt, created.view.createdAt, 'a second bootstrap changes nothing');
  assert.equal(again.view.threshold, 0.6);

  const summary = jira.properties.get(`10001:${config.SUMMARY_PROPERTY_KEY}`);
  assert.equal(summary.app, 'differential');
  assert.equal(summary.status, 'open');
  const meta = await store.loadMeta('10001');
  assert.equal(meta.issueKey, 'OPS-1');
  assert.equal(meta.projectKey, 'OPS');
});

test('a rejected input leaves the investigation untouched and returns a readable error', async () => {
  const { run } = setup();
  await run('bootstrap');
  const response = await run('addHypothesis', 'acc-1', { statement: '   ' });
  assert.equal(response.ok, false);
  assert.equal(response.error.code, 'VALIDATION');
  assert.match(response.error.message, /statement is required/);
  assert.equal(response.view, undefined);

  const view = await run('getView');
  assert.equal(view.view.hypotheses.length, 0);
  assert.equal(view.view.revision, 0);
});

test('two investigators allocate blindly and the round closes when both have submitted', async () => {
  const { run } = setup();
  await run('bootstrap');
  await run('addHypothesis', 'acc-1', { statement: 'The connection pool is exhausted.', falsificationTest: 'Raising the pool size should cut latency.' });
  await run('addHypothesis', 'acc-2', { statement: 'The payment gateway is slow.' });
  const opened = await run('openRound', 'acc-1');
  const roundId = opened.view.openRound.id;
  const [first, second] = hypothesisIds(opened.view);

  const joined = await run('joinRound', 'acc-2', { roundId });
  assert.equal(joined.view.openRound.participants, 2);
  assert.equal(joined.view.openRound.submitted, 0);

  const mine = await run('submitAllocation', 'acc-1', { roundId, points: { [first]: 80, [second]: 20 } });
  assert.equal(mine.ok, true);
  assert.equal(mine.view.openRound.status, 'open');
  assert.equal(mine.view.openRound.submitted, 1);
  assert.deepEqual(mine.view.openRound.mySubmission.points, { [first]: 80, [second]: 20 });

  const blind = await run('getView', 'acc-2');
  assert.equal(blind.view.openRound.result, null);
  assert.equal(blind.view.openRound.stats, null);
  assert.equal(blind.view.openRound.individual, null);
  assert.equal(blind.view.openRound.mySubmission, null);
  assert.equal(blind.view.rounds.length, 0);
  assert.ok(!JSON.stringify(blind.view).includes('80'), 'the other investigator’s points are not in the view');

  const [a, b] = await Promise.all([
    run('submitAllocation', 'acc-1', { roundId, points: { [first]: 70, [second]: 30 } }),
    run('submitAllocation', 'acc-2', { roundId, points: { [first]: 60, [second]: 40 } }),
  ]);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);

  const closed = await run('getView', 'acc-2');
  assert.equal(closed.view.openRound, null);
  assert.equal(closed.view.rounds.length, 1);
  const round = closed.view.rounds[0];
  assert.equal(round.result.participants, 2);
  assert.equal(round.result.distribution[first], 0.65);
  assert.equal(round.result.leaderId, first);
  assert.equal(round.individual, null);
  assert.equal(round.stats[first].min, 0.6);
  assert.equal(round.stats[first].max, 0.7);
  assert.equal(closed.view.gate.checks.find((check) => check.id === 'falsification').passes, false);
});

test('an allocation that does not total 100 points is rejected with the reason', async () => {
  const { run } = setup();
  await run('bootstrap');
  await run('addHypothesis', 'acc-1', { statement: 'A' });
  await run('addHypothesis', 'acc-1', { statement: 'B' });
  const opened = await run('openRound', 'acc-1');
  const roundId = opened.view.openRound.id;
  const [first, second] = hypothesisIds(opened.view);
  const response = await run('submitAllocation', 'acc-1', { roundId, points: { [first]: 80, [second]: 10 } });
  assert.equal(response.ok, false);
  assert.equal(response.error.code, 'VALIDATION');
  assert.match(response.error.message, /exactly 100 points \(it totals 90\)/);
  const view = await run('getView');
  assert.equal(view.view.openRound.submitted, 0);
});

test('the transition is blocked until a closure decision is recorded, then it goes through', async () => {
  const { run, jira } = setup();
  await run('bootstrap');
  await run('addHypothesis', 'acc-1', { statement: 'A', falsificationTest: 'If false, X.' });
  await run('addHypothesis', 'acc-1', { statement: 'B' });
  const opened = await run('openRound', 'acc-1');
  const roundId = opened.view.openRound.id;
  const [first, second] = hypothesisIds(opened.view);

  const blockedEarly = await run('transitionIssue', 'acc-1', { transitionId: '31' });
  assert.equal(blockedEarly.ok, false);
  assert.equal(blockedEarly.blocked, true);
  assert.equal(blockedEarly.error.code, 'TRANSITION_BLOCKED');
  assert.match(blockedEarly.error.message, /^Differential: a round is open/);
  assert.equal(blockedEarly.view.exists, true);
  assert.equal(jira.issues.get('10001').status.name, 'Investigating');

  await run('submitAllocation', 'acc-1', { roundId, points: { [first]: 100 } });
  await run('recordFalsification', 'acc-1', { hypothesisId: first, status: 'attempted' });
  await run('recordFalsification', 'acc-1', { hypothesisId: first, status: 'result', outcome: 'refutes', note: 'Tried it; no change.' });

  const gateClosed = await run('declareRootCause', 'acc-1', { reasons: 'Because.' });
  assert.equal(gateClosed.ok, false);
  assert.match(gateClosed.error.message, /gate is not satisfied: The leading hypothesis survived an attempted falsification/);

  const undecided = await run('transitionIssue', 'acc-1', { transitionId: '31' });
  assert.equal(undecided.ok, false);
  assert.match(undecided.error.message, /^Differential: no closure decision has been recorded/);

  const collapsed = await run('recordCollapse', 'acc-1', { reasons: 'One person investigated and the evidence is thin.' });
  assert.equal(collapsed.ok, true);
  assert.equal(collapsed.view.closure.decision, 'collapse_under_uncertainty');

  const moved = await run('transitionIssue', 'acc-1', { transitionId: '31' });
  assert.equal(moved.ok, true);
  assert.equal(moved.transitioned, true);
  assert.equal(jira.issues.get('10001').status.name, 'Done');
  assert.equal(jira.transitionAttempts, 3);

  const reopened = await run('reopen', 'acc-1', { reason: 'The incident recurred.' });
  assert.equal(reopened.view.closure, null);
  const blockedAgain = await run('transitionIssue', 'acc-1', { transitionId: '31' });
  assert.equal(blockedAgain.ok, false);
  assert.match(blockedAgain.error.message, /no closure decision/);
});

test('a transition needs an identifier', async () => {
  const { run } = setup();
  await run('bootstrap');
  const response = await run('transitionIssue', 'acc-1', {});
  assert.equal(response.ok, false);
  assert.equal(response.error.code, 'VALIDATION');
});

test('the demo data opens the gate, and the trace can be published and the issue moved', async () => {
  const { run, jira } = setup();
  const seeded = await run('seedDemo', 'acc-1');
  assert.equal(seeded.ok, true);
  assert.equal(seeded.view.demo, true);
  assert.equal(seeded.view.hypotheses.length, 4);
  assert.equal(seeded.view.rounds.length, 2);
  assert.equal(seeded.view.gate.passes, true);
  assert.equal(seeded.view.gate.leaderLabel, 'H4');
  assert.equal(seeded.view.openRound, null);

  const blocked = await run('transitionIssue', 'acc-1', { transitionId: '31' });
  assert.equal(blocked.ok, false);

  const declared = await run('declareRootCause', 'acc-1', { reasons: 'Rate-limiting the promotion returned latency to baseline.' });
  assert.equal(declared.ok, true);
  assert.equal(declared.view.closure.decision, 'root_cause');
  assert.equal(declared.view.closureStatus.valid, true);

  const published = await run('publishTrace', 'acc-1');
  assert.equal(published.ok, true);
  assert.equal(published.commentId, '1');
  assert.equal(published.view.postmortem.commentId, '1');
  assert.equal(jira.comments.length, 1);
  assert.equal(jira.comments[0].adf.type, 'doc');

  const moved = await run('transitionIssue', 'acc-1', { transitionId: '31' });
  assert.equal(moved.ok, true);
  assert.equal(jira.issues.get('10001').status.name, 'Done');
});

test('demo data is refused on an investigation that already has content, and can be removed', async () => {
  const { run, kvs, jira } = setup();
  const seeded = await run('seedDemo', 'acc-1');
  assert.equal(seeded.ok, true);
  const refused = await run('seedDemo', 'acc-1');
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'VALIDATION');

  const removed = await run('removeDemo', 'acc-1');
  assert.equal(removed.ok, true);
  assert.equal(removed.view.exists, false);
  assert.equal(kvs.data.size, 0);
  assert.equal(jira.properties.has(`10001:${config.SUMMARY_PROPERTY_KEY}`), false);

  await run('bootstrap');
  await run('addHypothesis', 'acc-1', { statement: 'A' });
  const onReal = await run('removeDemo', 'acc-1');
  assert.equal(onReal.ok, false);
  assert.match(onReal.error.message, /Only an investigation created from demo data/);
  const notEmpty = await run('seedDemo', 'acc-1');
  assert.equal(notEmpty.ok, false);
});

test('publishing the trace needs a closure decision and an investigation', async () => {
  const { run } = setup();
  const missing = await run('publishTrace', 'acc-1');
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'NOT_FOUND');
  await run('bootstrap');
  const undecided = await run('publishTrace', 'acc-1');
  assert.equal(undecided.ok, false);
  assert.equal(undecided.error.code, 'VALIDATION');
});

test('evidence and comments', async () => {
  const { run, jira } = setup();
  await run('bootstrap');
  await run('addHypothesis', 'acc-1', { statement: 'A' });
  const [first] = hypothesisIds((await run('getView')).view);
  const added = await run('addEvidence', 'acc-2', { hypothesisId: first, direction: 'against', kind: 'link', label: 'Status page', ref: 'https://example.com' });
  assert.equal(added.ok, true);
  assert.equal(added.view.evidence.length, 1);
  assert.equal(added.view.hypotheses[0].evidence.against, 1);

  const comments = await run('listComments', 'acc-1', { limit: 500 });
  assert.equal(comments.ok, true);
  assert.deepEqual(comments.comments, []);
  jira.listComments = async () => [{ id: '7', authorId: 'acc-2', created: '2026-12-05T10:00:00.000Z', preview: 'Latency rose', url: '/browse/OPS-1?focusedCommentId=7' }];
  const listed = await run('listComments', 'acc-1', { limit: 500 });
  assert.equal(listed.comments.length, 1);

  const removedByOther = await run('removeEvidence', 'acc-1', { evidenceId: added.view.evidence[0].id });
  assert.equal(removedByOther.ok, false);
  assert.equal(removedByOther.error.code, 'CONFLICT');
  const removed = await run('removeEvidence', 'acc-2', { evidenceId: added.view.evidence[0].id });
  assert.equal(removed.ok, true);
  assert.equal(removed.view.evidence.length, 0);

  const transitions = await run('listTransitions', 'acc-1');
  assert.deepEqual(transitions.transitions.map((transition) => transition.id), ['31']);
});

test('failures are turned into responses, never thrown', async () => {
  const { run, jira, service } = setup();
  const unknown = await run('nope', 'acc-1');
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'NOT_FOUND');
  assert.match(unknown.error.message, /Unknown action "nope"/);

  const noIssue = await service.run('getView', { context: { accountId: 'acc-1' }, payload: {} });
  assert.equal(noIssue.ok, false);
  assert.equal(noIssue.error.code, 'VALIDATION');
  assert.match(noIssue.error.message, /only run on an issue/);

  jira.issues.delete('10001');
  const missingIssue = await run('bootstrap', 'acc-1');
  assert.equal(missingIssue.ok, false);
  assert.equal(missingIssue.error.code, 'NOT_FOUND');

  const withoutCreate = await run('addHypothesis', 'acc-1', { statement: 'A' });
  assert.equal(withoutCreate.ok, false);
  assert.equal(withoutCreate.error.code, 'NOT_FOUND');
  assert.match(withoutCreate.error.message, /no Differential investigation/);
});

test('the interface still works when permissions or the mirror cannot be reached', async () => {
  const { run, jira } = setup();
  jira.permissionsError = new Error('permissions unavailable');
  const view = await run('getView');
  assert.equal(view.ok, true);
  assert.deepEqual(view.view.permissions, { canEdit: true, canResolve: true, canComment: true });

  jira.setIssueProperty = async () => {
    throw new Error('property unavailable');
  };
  const created = await run('bootstrap');
  assert.equal(created.ok, true);
  assert.equal(created.view.exists, true);
});

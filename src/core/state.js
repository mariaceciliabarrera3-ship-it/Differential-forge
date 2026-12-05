'use strict';

const config = require('../config');
const { validation, notFound, conflict } = require('./errors');
const { aggregate, validatePoints } = require('./math');
const { CLOSURE_DECISION, evaluateGate } = require('./gate');
const { ROUND_STATUS, openRound, latestClosedRound, findHypothesis, findRound, isThresholdLocked } = require('./selectors');
const { truncate } = require('./format');

const HYPOTHESIS_STATE = Object.freeze({ OPEN: 'open', REJECTED: 'rejected', CONFIRMED: 'confirmed' });
const FALSIFICATION_STATUS = Object.freeze({ NOT_ATTEMPTED: 'not_attempted', ATTEMPTED: 'attempted', RESULT: 'result' });
const FALSIFICATION_OUTCOME = Object.freeze({ SUPPORTS: 'supports', REFUTES: 'refutes', INCONCLUSIVE: 'inconclusive' });
const EVIDENCE_DIRECTION = Object.freeze({ FOR: 'for', AGAINST: 'against' });
const EVIDENCE_KINDS = Object.freeze(['comment', 'attachment', 'commit', 'deployment', 'link', 'other']);

/*
 * Every function in this module is pure: it takes a state, returns a new state
 * and never mutates its arguments. `ctx` carries the acting account, the time
 * and the identifier generator, so that the functions are deterministic in
 * tests.
 *
 * `revision` counts structural changes. A closure decision records the
 * revision it was taken at, so that a later structural change can be detected.
 * Adding evidence does not change the revision: evidence can be recorded at
 * any time, including while the postmortem is being written.
 */

// ---------- text helpers ----------

function requireText(value, label, maxLength) {
  if (typeof value !== 'string') throw validation(`${label} is required.`);
  const text = value.trim();
  if (!text) throw validation(`${label} is required.`);
  if (text.length > maxLength) throw validation(`${label} must be at most ${maxLength} characters.`);
  return text;
}

function optionalText(value, label, maxLength) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw validation(`${label} must be text.`);
  const text = value.trim();
  if (!text) return '';
  if (text.length > maxLength) throw validation(`${label} must be at most ${maxLength} characters.`);
  return text;
}

function requireId(value, label) {
  if (typeof value !== 'string' || !value) throw validation(`${label} is required.`);
  return value;
}

function validateThreshold(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw validation('The threshold must be a number.');
  if (value < config.MIN_THRESHOLD || value > config.MAX_THRESHOLD) {
    throw validation(`The threshold must be between ${config.MIN_THRESHOLD} and ${config.MAX_THRESHOLD}.`);
  }
  return value;
}

// ---------- state helpers ----------

function createState(ctx, input = {}) {
  const threshold = input.threshold === undefined || input.threshold === null ? config.DEFAULT_THRESHOLD : validateThreshold(input.threshold);
  const issue = input.issue && typeof input.issue === 'object'
    ? {
        id: String(input.issue.id || ''),
        key: String(input.issue.key || ''),
        projectId: input.issue.projectId ? String(input.issue.projectId) : null,
        projectKey: input.issue.projectKey ? String(input.issue.projectKey) : null,
      }
    : null;
  return {
    schema: config.SCHEMA_VERSION,
    revision: 0,
    createdAt: ctx.now,
    createdBy: ctx.accountId,
    updatedAt: ctx.now,
    issue,
    demo: Boolean(input.demo),
    threshold,
    hypotheses: [],
    rounds: [],
    evidence: [],
    closure: null,
    postmortem: null,
    audit: [],
  };
}

function draft(state, ctx) {
  const next = structuredClone(state);
  next.updatedAt = ctx.now;
  return next;
}

function record(next, ctx, action, detail) {
  next.audit.push({ id: ctx.newId('log'), at: ctx.now, by: ctx.accountId, action, detail: detail || '' });
  if (next.audit.length > config.AUDIT_LIMIT) next.audit.splice(0, next.audit.length - config.AUDIT_LIMIT);
}

function bump(next) {
  next.revision += 1;
}

function assertMutable(state) {
  if (state.closure) throw conflict('Reopen the investigation before changing it.');
}

function assertNoOpenRound(state, action) {
  if (openRound(state)) throw conflict(`You cannot ${action} while a round is open.`);
}

function mustHypothesis(state, id) {
  const hypothesis = findHypothesis(state, requireId(id, 'Hypothesis'));
  if (!hypothesis) throw notFound('That hypothesis does not exist.');
  return hypothesis;
}

function mustRound(state, id) {
  const round = findRound(state, requireId(id, 'Round'));
  if (!round) throw notFound('That round does not exist.');
  return round;
}

function mustOpenRound(state, id) {
  const round = mustRound(state, id);
  if (round.status !== ROUND_STATUS.OPEN) throw conflict('That round is not open.');
  return round;
}

// ---------- hypotheses ----------

function addHypothesis(state, input, ctx) {
  assertMutable(state);
  assertNoOpenRound(state, 'add a hypothesis');
  const statement = requireText(input.statement, 'The hypothesis statement', config.MAX_STATEMENT_LENGTH);
  if (state.hypotheses.length >= config.MAX_HYPOTHESES) {
    throw validation(`An investigation can hold at most ${config.MAX_HYPOTHESES} hypotheses.`);
  }
  const test = optionalText(input.falsificationTest, 'The falsification test', config.MAX_TEST_LENGTH);
  const next = draft(state, ctx);
  const label = `H${next.hypotheses.length + 1}`;
  next.hypotheses.push({
    id: ctx.newId('hyp'),
    label,
    statement,
    authorId: ctx.accountId,
    createdAt: ctx.now,
    state: HYPOTHESIS_STATE.OPEN,
    falsification: {
      test,
      status: FALSIFICATION_STATUS.NOT_ATTEMPTED,
      outcome: null,
      note: '',
      updatedAt: ctx.now,
      updatedBy: ctx.accountId,
    },
  });
  bump(next);
  record(next, ctx, 'hypothesis.added', `${label}: ${truncate(statement, 120)}`);
  return next;
}

function setFalsificationTest(state, input, ctx) {
  assertMutable(state);
  const hypothesis = mustHypothesis(state, input.hypothesisId);
  const test = requireText(input.test, 'The falsification test', config.MAX_TEST_LENGTH);
  const next = draft(state, ctx);
  const target = findHypothesis(next, hypothesis.id);
  target.falsification.test = test;
  target.falsification.updatedAt = ctx.now;
  target.falsification.updatedBy = ctx.accountId;
  bump(next);
  record(next, ctx, 'falsification.test_set', `${target.label}: ${truncate(test, 120)}`);
  return next;
}

/**
 * Records the status of the falsification attempt for a hypothesis.
 * The status only moves forward: not attempted -> attempted -> result.
 * A result can be corrected while the investigation is open.
 */
function recordFalsification(state, input, ctx) {
  assertMutable(state);
  const hypothesis = mustHypothesis(state, input.hypothesisId);
  const status = input.status;
  if (status !== FALSIFICATION_STATUS.ATTEMPTED && status !== FALSIFICATION_STATUS.RESULT) {
    throw validation('The falsification status must be "attempted" or "result".');
  }
  if (!hypothesis.falsification.test) {
    throw validation('Record what would show this hypothesis to be false before recording an attempt.');
  }
  const current = hypothesis.falsification.status;
  if (status === FALSIFICATION_STATUS.ATTEMPTED && current !== FALSIFICATION_STATUS.NOT_ATTEMPTED) {
    throw conflict('An attempt has already been recorded for this hypothesis.');
  }
  if (status === FALSIFICATION_STATUS.RESULT && current === FALSIFICATION_STATUS.NOT_ATTEMPTED) {
    throw conflict('Mark the falsification as attempted before recording a result.');
  }
  let outcome = null;
  if (status === FALSIFICATION_STATUS.RESULT) {
    outcome = input.outcome;
    if (!Object.values(FALSIFICATION_OUTCOME).includes(outcome)) {
      throw validation('The falsification result must be "supports", "refutes" or "inconclusive".');
    }
  }
  const note = optionalText(input.note, 'The falsification note', config.MAX_NOTE_LENGTH);
  const next = draft(state, ctx);
  const target = findHypothesis(next, hypothesis.id);
  target.falsification.status = status;
  target.falsification.outcome = outcome;
  target.falsification.note = note;
  target.falsification.updatedAt = ctx.now;
  target.falsification.updatedBy = ctx.accountId;
  bump(next);
  record(next, ctx, `falsification.${status}`, `${target.label}${outcome ? `: ${outcome}` : ''}${note ? ` — ${truncate(note, 120)}` : ''}`);
  return next;
}

function setHypothesisState(state, input, ctx) {
  assertMutable(state);
  const hypothesis = mustHypothesis(state, input.hypothesisId);
  const target = input.state;
  if (target !== HYPOTHESIS_STATE.OPEN && target !== HYPOTHESIS_STATE.REJECTED) {
    throw validation('A hypothesis can be set to "open" or "rejected".');
  }
  if (hypothesis.state === target) throw conflict(`${hypothesis.label} is already ${target}.`);
  assertNoOpenRound(state, 'change the state of a hypothesis');
  const next = draft(state, ctx);
  findHypothesis(next, hypothesis.id).state = target;
  bump(next);
  record(next, ctx, `hypothesis.${target}`, hypothesis.label);
  return next;
}

// ---------- threshold ----------

function setThreshold(state, input, ctx) {
  assertMutable(state);
  if (isThresholdLocked(state)) throw conflict('The threshold is fixed once the first round has been opened.');
  const threshold = validateThreshold(input.threshold);
  const next = draft(state, ctx);
  next.threshold = threshold;
  bump(next);
  record(next, ctx, 'threshold.set', String(threshold));
  return next;
}

// ---------- rounds ----------

function openNewRound(state, input, ctx) {
  assertMutable(state);
  if (openRound(state)) throw conflict('A round is already open.');
  if (state.rounds.filter((round) => round.status !== ROUND_STATUS.CANCELLED).length >= config.MAX_ROUNDS) {
    throw validation(`An investigation can hold at most ${config.MAX_ROUNDS} rounds.`);
  }
  const hypothesisIds = state.hypotheses.filter((h) => h.state === HYPOTHESIS_STATE.OPEN).map((h) => h.id);
  if (hypothesisIds.length < config.MIN_HYPOTHESES_FOR_ROUND) {
    throw validation(`A round needs at least ${config.MIN_HYPOTHESES_FOR_ROUND} open hypotheses.`);
  }
  const next = draft(state, ctx);
  const number = next.rounds.length + 1;
  next.rounds.push({
    id: ctx.newId('round'),
    number,
    status: ROUND_STATUS.OPEN,
    openedAt: ctx.now,
    openedBy: ctx.accountId,
    closedAt: null,
    hypothesisIds,
    // The person who opens the round takes part in it.
    participants: { [ctx.accountId]: { joinedAt: ctx.now, submission: null } },
    result: null,
  });
  bump(next);
  record(next, ctx, 'round.opened', `Round ${number} over ${hypothesisIds.length} hypotheses.`);
  return next;
}

function cancelRound(state, input, ctx) {
  assertMutable(state);
  const round = mustOpenRound(state, input.roundId);
  const submitted = Object.values(round.participants).some((participant) => participant.submission);
  if (submitted) throw conflict('A round with submissions cannot be cancelled.');
  const next = draft(state, ctx);
  const target = findRound(next, round.id);
  target.status = ROUND_STATUS.CANCELLED;
  target.closedAt = ctx.now;
  bump(next);
  record(next, ctx, 'round.cancelled', `Round ${round.number} cancelled before any submission.`);
  return next;
}

function joinRound(state, input, ctx) {
  assertMutable(state);
  const round = mustOpenRound(state, input.roundId);
  if (round.participants[ctx.accountId]) throw conflict('You have already joined this round.');
  const next = draft(state, ctx);
  findRound(next, round.id).participants[ctx.accountId] = { joinedAt: ctx.now, submission: null };
  bump(next);
  record(next, ctx, 'round.joined', `Round ${round.number}.`);
  return next;
}

function leaveRound(state, input, ctx) {
  assertMutable(state);
  const round = mustOpenRound(state, input.roundId);
  const participant = round.participants[ctx.accountId];
  if (!participant) throw conflict('You have not joined this round.');
  if (participant.submission) throw conflict('You cannot leave a round after submitting. The round closes when every participant has submitted.');
  const next = draft(state, ctx);
  delete findRound(next, round.id).participants[ctx.accountId];
  bump(next);
  record(next, ctx, 'round.left', `Round ${round.number}.`);
  return next;
}

/**
 * Records the caller's allocation for an open round. Submitting without having
 * joined joins the round. When every participant has submitted, the round
 * closes and the team's distribution is computed.
 */
function submitAllocation(state, input, ctx) {
  assertMutable(state);
  const round = mustOpenRound(state, input.roundId);
  validatePoints(input.points, round.hypothesisIds, config.POINTS_PER_PARTICIPANT);

  const influential = input.influentialEvidence === undefined || input.influentialEvidence === null ? [] : input.influentialEvidence;
  if (!Array.isArray(influential)) throw validation('The influential evidence must be a list of evidence identifiers.');
  for (const evidenceId of influential) {
    if (!state.evidence.some((item) => item.id === evidenceId)) throw validation('The influential evidence refers to an item that does not exist.');
  }

  const next = draft(state, ctx);
  const target = findRound(next, round.id);
  const existing = target.participants[ctx.accountId];
  const previous = existing && existing.submission ? existing.submission : null;
  target.participants[ctx.accountId] = {
    joinedAt: existing ? existing.joinedAt : ctx.now,
    submission: {
      points: { ...input.points },
      submittedAt: previous ? previous.submittedAt : ctx.now,
      updatedAt: ctx.now,
      revisions: previous ? previous.revisions + 1 : 1,
      influentialEvidence: Array.from(new Set(influential)),
    },
  };
  bump(next);
  // The audit log never contains the points themselves: that would break the
  // blindness of an open round for anyone who can read the log.
  record(next, ctx, previous ? 'allocation.revised' : 'allocation.submitted', `Round ${round.number}.`);

  const participants = Object.values(target.participants);
  if (participants.every((participant) => participant.submission)) {
    const aggregateResult = aggregate(participants.map((participant) => participant.submission), target.hypothesisIds);
    target.status = ROUND_STATUS.CLOSED;
    target.closedAt = ctx.now;
    target.result = {
      distribution: aggregateResult.distribution,
      entropy: aggregateResult.entropy,
      concentration: aggregateResult.concentration,
      leaderId: aggregateResult.leaderId,
      tiedLeaderIds: aggregateResult.tiedLeaderIds,
      participants: aggregateResult.participants,
    };
    record(next, ctx, 'round.closed', `Round ${round.number} closed with ${aggregateResult.participants} ${aggregateResult.participants === 1 ? 'submission' : 'submissions'}. Entropy ${aggregateResult.entropy.toFixed(2)}.`);
  }
  return next;
}

// ---------- evidence ----------

function addEvidence(state, input, ctx) {
  // Evidence can be recorded at any time, including after the closure.
  const hypothesis = mustHypothesis(state, input.hypothesisId);
  const direction = input.direction;
  if (direction !== EVIDENCE_DIRECTION.FOR && direction !== EVIDENCE_DIRECTION.AGAINST) {
    throw validation('The evidence direction must be "for" or "against".');
  }
  const kind = EVIDENCE_KINDS.includes(input.kind) ? input.kind : 'other';
  const label = requireText(input.label, 'The evidence description', config.MAX_EVIDENCE_LABEL_LENGTH);
  const ref = optionalText(input.ref, 'The evidence reference', config.MAX_EVIDENCE_REF_LENGTH);
  if (state.evidence.length >= config.MAX_EVIDENCE_ITEMS) {
    throw validation(`An investigation can hold at most ${config.MAX_EVIDENCE_ITEMS} evidence items.`);
  }
  const next = draft(state, ctx);
  next.evidence.push({
    id: ctx.newId('ev'),
    hypothesisId: hypothesis.id,
    direction,
    kind,
    label,
    ref,
    addedBy: ctx.accountId,
    addedAt: ctx.now,
  });
  record(next, ctx, 'evidence.added', `${direction} ${hypothesis.label}: ${truncate(label, 120)}`);
  return next;
}

function removeEvidence(state, input, ctx) {
  assertMutable(state);
  const evidenceId = requireId(input.evidenceId, 'Evidence');
  const item = state.evidence.find((entry) => entry.id === evidenceId);
  if (!item) throw notFound('That evidence item does not exist.');
  if (item.addedBy !== ctx.accountId) throw conflict('Only the person who recorded an evidence item can remove it.');
  const cited = state.rounds.some((round) =>
    Object.values(round.participants).some((participant) => participant.submission && participant.submission.influentialEvidence.includes(evidenceId)));
  if (cited) throw conflict('That evidence item is cited as influential in a round and cannot be removed.');
  const next = draft(state, ctx);
  next.evidence = next.evidence.filter((entry) => entry.id !== evidenceId);
  bump(next);
  record(next, ctx, 'evidence.removed', truncate(item.label, 120));
  return next;
}

// ---------- closure ----------

function assertClosable(state) {
  if (state.closure) throw conflict('A closure decision is already recorded.');
  if (openRound(state)) throw conflict('Close the open round before recording a closure decision.');
}

function declareRootCause(state, input, ctx) {
  assertClosable(state);
  const gate = evaluateGate(state);
  if (!gate.passes) {
    const failing = gate.checks.filter((check) => !check.passes).map((check) => check.label).join('; ');
    throw validation(`The gate is not satisfied: ${failing}.`);
  }
  const reasons = optionalText(input.reasons, 'The reasons', config.MAX_REASONS_LENGTH);
  const next = draft(state, ctx);
  const leader = findHypothesis(next, gate.leaderId);
  leader.state = HYPOTHESIS_STATE.CONFIRMED;
  next.closure = {
    decision: CLOSURE_DECISION.ROOT_CAUSE,
    hypothesisId: leader.id,
    reasons,
    decidedBy: ctx.accountId,
    decidedAt: ctx.now,
    revision: next.revision,
    snapshot: {
      roundNumber: gate.roundNumber,
      participants: gate.participants,
      entropy: gate.entropy,
      concentration: gate.concentration,
      threshold: gate.threshold,
      falsificationStatus: leader.falsification.status,
      falsificationOutcome: leader.falsification.outcome,
      warnings: gate.warnings.slice(),
    },
  };
  record(next, ctx, 'closure.root_cause', `${leader.label} declared as the root cause.`);
  return next;
}

function recordCollapse(state, input, ctx) {
  assertClosable(state);
  const closed = latestClosedRound(state);
  if (!closed) throw validation('Record at least one closed round before recording a collapse under uncertainty.');
  const reasons = requireText(input.reasons, 'The reasons', config.MAX_REASONS_LENGTH);
  if (reasons.length < config.MIN_COLLAPSE_REASONS_LENGTH) {
    throw validation(`The reasons must be at least ${config.MIN_COLLAPSE_REASONS_LENGTH} characters.`);
  }
  const next = draft(state, ctx);
  next.closure = {
    decision: CLOSURE_DECISION.COLLAPSE,
    hypothesisId: null,
    reasons,
    decidedBy: ctx.accountId,
    decidedAt: ctx.now,
    revision: next.revision,
    snapshot: {
      roundNumber: closed.number,
      participants: closed.result.participants,
      entropy: closed.result.entropy,
      concentration: closed.result.concentration,
      threshold: next.threshold,
      falsificationStatus: null,
      falsificationOutcome: null,
      warnings: [],
    },
  };
  record(next, ctx, 'closure.collapse', truncate(reasons, 120));
  return next;
}

function reopen(state, input, ctx) {
  if (!state.closure) throw conflict('The investigation is not closed.');
  const reason = optionalText(input.reason, 'The reason', config.MAX_REASONS_LENGTH);
  const next = draft(state, ctx);
  for (const hypothesis of next.hypotheses) {
    if (hypothesis.state === HYPOTHESIS_STATE.CONFIRMED) hypothesis.state = HYPOTHESIS_STATE.OPEN;
  }
  next.closure = null;
  // The trace that was published belongs to the previous closure. The comment
  // stays on the issue; the marker is cleared so that the panel does not
  // suggest that the current state has been published.
  next.postmortem = null;
  bump(next);
  record(next, ctx, 'investigation.reopened', truncate(reason, 120));
  return next;
}

function markPostmortemPublished(state, input, ctx) {
  const commentId = input.commentId === undefined || input.commentId === null ? null : String(input.commentId);
  const next = draft(state, ctx);
  next.postmortem = { publishedAt: ctx.now, publishedBy: ctx.accountId, commentId };
  record(next, ctx, 'postmortem.published', commentId ? `Comment ${commentId}.` : '');
  return next;
}

module.exports = {
  HYPOTHESIS_STATE,
  FALSIFICATION_STATUS,
  FALSIFICATION_OUTCOME,
  EVIDENCE_DIRECTION,
  EVIDENCE_KINDS,
  createState,
  validateThreshold,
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
};

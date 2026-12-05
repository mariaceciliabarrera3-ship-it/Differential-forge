'use strict';

const config = require('../config');
const { openRound, closedRounds, isThresholdLocked } = require('./selectors');
const { evaluateGate, closureStatus } = require('./gate');
const { createState } = require('./state');
const { buildTrace, traceToMarkdown } = require('./trace');

const EMPTY_PERMISSIONS = Object.freeze({ canEdit: false, canResolve: false, canComment: false });

const LIMITS = Object.freeze({
  pointsPerParticipant: config.POINTS_PER_PARTICIPANT,
  minHypothesesForRound: config.MIN_HYPOTHESES_FOR_ROUND,
  maxHypotheses: config.MAX_HYPOTHESES,
  minThreshold: config.MIN_THRESHOLD,
  maxThreshold: config.MAX_THRESHOLD,
  defaultThreshold: config.DEFAULT_THRESHOLD,
  maxStatementLength: config.MAX_STATEMENT_LENGTH,
  maxTestLength: config.MAX_TEST_LENGTH,
  maxNoteLength: config.MAX_NOTE_LENGTH,
  maxReasonsLength: config.MAX_REASONS_LENGTH,
  maxEvidenceLabelLength: config.MAX_EVIDENCE_LABEL_LENGTH,
  maxEvidenceRefLength: config.MAX_EVIDENCE_REF_LENGTH,
  minCollapseReasonsLength: config.MIN_COLLAPSE_REASONS_LENGTH,
});

/**
 * Per hypothesis, the range of shares that the participants gave and how many
 * of them gave it more than zero. This shows disagreement without naming who
 * held which view.
 */
function roundStats(round) {
  const sharesByHypothesis = {};
  for (const id of round.hypothesisIds) sharesByHypothesis[id] = [];
  for (const participant of Object.values(round.participants)) {
    if (!participant.submission) continue;
    for (const id of round.hypothesisIds) {
      sharesByHypothesis[id].push((participant.submission.points[id] || 0) / config.POINTS_PER_PARTICIPANT);
    }
  }
  const stats = {};
  for (const id of round.hypothesisIds) {
    const shares = sharesByHypothesis[id];
    stats[id] = {
      min: shares.length ? Math.min(...shares) : 0,
      max: shares.length ? Math.max(...shares) : 0,
      nonZero: shares.filter((share) => share > 0).length,
    };
  }
  return stats;
}

/**
 * The view of a round for one person.
 *
 * While the round is open (`blind`), the result, the per-hypothesis range and
 * the individual allocations are withheld: only the caller's own submission is
 * returned, plus who has joined and who has submitted. This function is the
 * only place where state is turned into data for the frontend, which is what
 * keeps the blindness a property of the code and not of the interface.
 */
function roundView(round, accountId, { blind, revealIndividual }) {
  const entries = Object.entries(round.participants);
  const mine = round.participants[accountId] || null;
  const view = {
    id: round.id,
    number: round.number,
    status: round.status,
    openedAt: round.openedAt,
    openedBy: round.openedBy,
    closedAt: round.closedAt,
    hypothesisIds: round.hypothesisIds.slice(),
    participants: entries.length,
    submitted: entries.filter(([, participant]) => Boolean(participant.submission)).length,
    participantList: entries.map(([id, participant]) => ({ accountId: id, joinedAt: participant.joinedAt, submitted: Boolean(participant.submission) })),
    mySubmission: mine && mine.submission
      ? {
          points: { ...mine.submission.points },
          submittedAt: mine.submission.submittedAt,
          updatedAt: mine.submission.updatedAt,
          influentialEvidence: mine.submission.influentialEvidence.slice(),
        }
      : null,
    result: null,
    stats: null,
    individual: null,
  };
  if (blind) return view;
  view.result = structuredClone(round.result);
  view.stats = roundStats(round);
  if (revealIndividual) {
    view.individual = entries
      .filter(([, participant]) => participant.submission)
      .map(([id, participant]) => ({ accountId: id, points: { ...participant.submission.points } }));
  }
  return view;
}

function buildView(state, options = {}) {
  const accountId = options.accountId || null;
  const permissions = options.permissions || EMPTY_PERMISSIONS;
  const revealIndividual = options.revealIndividual === undefined ? config.REVEAL_INDIVIDUAL_ALLOCATIONS : Boolean(options.revealIndividual);
  const exists = Boolean(state);
  const source = state || createState({ accountId: accountId || 'unknown', now: new Date(0).toISOString() }, {});
  const open = openRound(source);
  const closed = closedRounds(source);

  return {
    exists,
    schema: source.schema,
    revision: source.revision,
    updatedAt: source.updatedAt,
    issue: source.issue ? { ...source.issue } : null,
    demo: Boolean(source.demo),
    me: accountId,
    permissions: { ...permissions },
    limits: LIMITS,
    threshold: source.threshold,
    thresholdLocked: isThresholdLocked(source),
    hypotheses: source.hypotheses.map((hypothesis) => ({
      ...structuredClone(hypothesis),
      evidence: {
        for: source.evidence.filter((item) => item.hypothesisId === hypothesis.id && item.direction === 'for').length,
        against: source.evidence.filter((item) => item.hypothesisId === hypothesis.id && item.direction === 'against').length,
      },
    })),
    openRound: open ? roundView(open, accountId, { blind: true, revealIndividual }) : null,
    rounds: closed.map((round) => roundView(round, accountId, { blind: false, revealIndividual })),
    evidence: structuredClone(source.evidence),
    gate: evaluateGate(source),
    closure: source.closure ? structuredClone(source.closure) : null,
    closureStatus: closureStatus(source),
    postmortem: source.postmortem ? { ...source.postmortem } : null,
    audit: source.audit.slice(-config.AUDIT_VIEW_LIMIT).reverse(),
    trace: { ...buildTrace(source), markdown: traceToMarkdown(source, { issueKey: options.issueKey }) },
  };
}

module.exports = { buildView, roundStats, LIMITS };

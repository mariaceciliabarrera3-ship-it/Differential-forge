'use strict';

const { openRound, latestClosedRound } = require('./selectors');
const { evaluateGate } = require('./gate');

/**
 * A read-only summary of the investigation, mirrored into an issue property so
 * that the state is visible from Jira and usable by other tools. It never
 * contains an individual allocation.
 */
function buildSummary(state) {
  const gate = evaluateGate(state);
  const closed = latestClosedRound(state);
  const open = openRound(state);
  return {
    app: 'differential',
    schema: state.schema,
    status: state.closure ? 'closed' : 'open',
    revision: state.revision,
    updatedAt: state.updatedAt,
    threshold: state.threshold,
    hypotheses: state.hypotheses.map((hypothesis) => ({
      id: hypothesis.id,
      label: hypothesis.label,
      statement: hypothesis.statement,
      state: hypothesis.state,
      falsification: {
        status: hypothesis.falsification.status,
        outcome: hypothesis.falsification.outcome,
        hasTest: Boolean(hypothesis.falsification.test),
      },
    })),
    latestRound: closed
      ? {
          id: closed.id,
          number: closed.number,
          closedAt: closed.closedAt,
          participants: closed.result.participants,
          hypothesisIds: closed.hypothesisIds.slice(),
          distribution: { ...closed.result.distribution },
          entropy: closed.result.entropy,
          concentration: closed.result.concentration,
          leaderId: closed.result.leaderId,
          tiedLeaderIds: closed.result.tiedLeaderIds.slice(),
        }
      : null,
    openRound: open
      ? {
          id: open.id,
          number: open.number,
          participants: Object.keys(open.participants).length,
          submitted: Object.values(open.participants).filter((participant) => participant.submission).length,
        }
      : null,
    closure: state.closure
      ? {
          decision: state.closure.decision,
          hypothesisId: state.closure.hypothesisId,
          reasons: state.closure.reasons,
          decidedAt: state.closure.decidedAt,
          revision: state.closure.revision,
        }
      : null,
    gate: { passes: gate.passes, failing: gate.checks.filter((check) => !check.passes).map((check) => check.id) },
  };
}

/**
 * Rebuilds the part of the state that the closure check needs from a summary.
 * The workflow validator uses this when the app storage is not reachable.
 */
function stateFromSummary(summary) {
  if (!summary || summary.app !== 'differential' || !Array.isArray(summary.hypotheses)) return null;
  const rounds = [];
  if (summary.latestRound) {
    const round = summary.latestRound;
    rounds.push({
      id: round.id,
      number: round.number,
      status: 'closed',
      openedAt: round.openedAt || null,
      closedAt: round.closedAt || null,
      hypothesisIds: Array.isArray(round.hypothesisIds) ? round.hypothesisIds.slice() : summary.hypotheses.map((h) => h.id),
      participants: {},
      result: {
        distribution: { ...round.distribution },
        entropy: round.entropy,
        concentration: round.concentration,
        leaderId: round.leaderId === undefined ? null : round.leaderId,
        tiedLeaderIds: Array.isArray(round.tiedLeaderIds) ? round.tiedLeaderIds.slice() : [],
        participants: round.participants,
      },
    });
  }
  if (summary.openRound) {
    rounds.push({
      id: summary.openRound.id,
      number: summary.openRound.number,
      status: 'open',
      openedAt: null,
      closedAt: null,
      hypothesisIds: summary.hypotheses.map((h) => h.id),
      participants: {},
      result: null,
    });
  }
  return {
    schema: summary.schema,
    revision: summary.revision,
    threshold: summary.threshold,
    hypotheses: summary.hypotheses.map((hypothesis) => ({
      id: hypothesis.id,
      label: hypothesis.label,
      statement: hypothesis.statement,
      state: hypothesis.state,
      falsification: {
        // The summary records whether a test exists, not what it says.
        test: hypothesis.falsification && hypothesis.falsification.hasTest ? '(recorded)' : '',
        status: hypothesis.falsification ? hypothesis.falsification.status : 'not_attempted',
        outcome: hypothesis.falsification ? hypothesis.falsification.outcome : null,
        note: '',
      },
    })),
    rounds,
    evidence: [],
    closure: summary.closure ? { ...summary.closure } : null,
    postmortem: null,
    audit: [],
  };
}

module.exports = { buildSummary, stateFromSummary };

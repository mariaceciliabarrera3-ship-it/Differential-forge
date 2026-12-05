'use strict';

const config = require('../config');
const { openRound, latestClosedRound, findHypothesis, hypothesisLabel } = require('./selectors');
const { percent, fixed, plural } = require('./format');

const CLOSURE_DECISION = Object.freeze({
  ROOT_CAUSE: 'root_cause',
  COLLAPSE: 'collapse_under_uncertainty',
});

const CHECK_LABELS = Object.freeze({
  round_closed: 'A round has been closed',
  no_open_round: 'No round is open',
  single_leader: 'There is a single leading hypothesis',
  leader_open: 'The leading hypothesis has not been rejected',
  falsification: 'The leading hypothesis survived an attempted falsification',
  entropy: 'Entropy is below the threshold',
});

const CHECK_ORDER = Object.freeze(['round_closed', 'no_open_round', 'single_leader', 'leader_open', 'falsification', 'entropy']);

function falsificationDetail(falsification) {
  if (!falsification || !falsification.test) return 'No falsification test has been recorded.';
  if (falsification.status === 'not_attempted') return 'No falsification attempt has been recorded.';
  if (falsification.status === 'attempted') return 'An attempt was started but has no recorded result.';
  if (falsification.outcome === 'refutes') return 'The recorded result refutes the hypothesis.';
  if (falsification.outcome === 'inconclusive') return 'The recorded result is inconclusive.';
  return 'The recorded result supports the hypothesis.';
}

/**
 * Evaluates the conditions that allow a root cause to be declared.
 *
 * The gate is a record of a process. It does not show that the root cause is
 * correct, and the product does not claim that it does.
 */
function evaluateGate(state) {
  const threshold = typeof state.threshold === 'number' ? state.threshold : config.DEFAULT_THRESHOLD;
  const closed = latestClosedRound(state);
  const open = openRound(state);
  const byId = {};
  let leader = null;
  let entropy = null;
  let concentration = null;
  let participants = null;

  byId.round_closed = {
    passes: Boolean(closed),
    detail: closed
      ? `Round ${closed.number}, ${closed.result.participants} ${plural(closed.result.participants, 'participant')}.`
      : 'No round has been closed yet.',
  };
  byId.no_open_round = {
    passes: !open,
    detail: open ? `Round ${open.number} is still open.` : 'No round is open.',
  };

  if (!closed) {
    for (const id of ['single_leader', 'leader_open', 'falsification', 'entropy']) {
      byId[id] = { passes: false, detail: 'Needs a closed round.' };
    }
  } else {
    const result = closed.result;
    entropy = result.entropy;
    concentration = result.concentration;
    participants = result.participants;
    const single = result.leaderId !== null;
    const tied = result.tiedLeaderIds.map((id) => hypothesisLabel(state, id)).join(', ');
    byId.single_leader = {
      passes: single,
      detail: single
        ? `${hypothesisLabel(state, result.leaderId)} leads with ${percent(result.concentration)} of the team's credibility.`
        : `${tied} are tied at ${percent(result.concentration)}.`,
    };
    if (single) {
      leader = findHypothesis(state, result.leaderId);
      byId.leader_open = {
        passes: Boolean(leader) && leader.state !== 'rejected',
        detail: !leader
          ? 'The leading hypothesis is missing.'
          : leader.state === 'rejected'
            ? `${leader.label} has been rejected.`
            : `${leader.label} is open.`,
      };
      const falsification = leader ? leader.falsification : null;
      byId.falsification = {
        passes: Boolean(falsification) && Boolean(falsification.test) && falsification.status === 'result' && falsification.outcome !== 'refutes',
        detail: falsificationDetail(falsification),
      };
    } else {
      byId.leader_open = { passes: false, detail: 'There is no single leading hypothesis.' };
      byId.falsification = { passes: false, detail: 'There is no single leading hypothesis.' };
    }
    byId.entropy = {
      passes: entropy < threshold,
      detail: `Entropy ${fixed(entropy)} ${entropy < threshold ? 'is below' : 'is not below'} the threshold ${fixed(threshold)}.`,
    };
  }

  const checks = CHECK_ORDER.map((id) => ({ id, label: CHECK_LABELS[id], passes: byId[id].passes, detail: byId[id].detail }));

  const warnings = [];
  if (leader && leader.falsification.status === 'result' && leader.falsification.outcome === 'inconclusive') {
    warnings.push('The falsification result was inconclusive: the attempt did not refute the hypothesis, and it did not support it either.');
  }
  if (closed && concentration < 0.5) {
    warnings.push('The leading hypothesis holds less than half of the team’s credibility.');
  }
  if (closed && participants < 2) {
    warnings.push('The round had a single participant, so the distribution is one person’s view, not the team’s.');
  }

  return {
    passes: checks.every((check) => check.passes),
    checks,
    warnings,
    leaderId: leader ? leader.id : null,
    leaderLabel: leader ? leader.label : null,
    leaderStatement: leader ? leader.statement : null,
    entropy,
    concentration,
    threshold,
    participants,
    roundNumber: closed ? closed.number : null,
  };
}

/**
 * Whether the recorded closure still holds for the current state. The workflow
 * validator and the panel both use this function.
 */
function closureStatus(state) {
  const closure = state.closure;
  const open = openRound(state);
  if (!closure) {
    const missing = ['No closure decision has been recorded.'];
    if (open) missing.push('A round is open.');
    return { valid: false, decision: null, problems: missing };
  }

  const problems = [];
  if (closure.revision !== state.revision) problems.push('The investigation changed after the closure decision was recorded.');
  if (open) problems.push('A round is open.');

  if (closure.decision === CLOSURE_DECISION.ROOT_CAUSE) {
    const gate = evaluateGate(state);
    if (!gate.passes) {
      for (const check of gate.checks) if (!check.passes) problems.push(check.label);
    } else if (gate.leaderId !== closure.hypothesisId) {
      problems.push('The leading hypothesis is no longer the one that was declared.');
    }
  } else if (closure.decision === CLOSURE_DECISION.COLLAPSE) {
    if (!latestClosedRound(state)) problems.push('No round has been closed.');
  } else {
    problems.push('The closure decision is not recognised.');
  }

  return { valid: problems.length === 0, decision: closure.decision, problems };
}

module.exports = { CLOSURE_DECISION, CHECK_LABELS, CHECK_ORDER, evaluateGate, closureStatus };

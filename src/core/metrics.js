'use strict';

const { buildTrace } = require('./trace');
const { CLOSURE_DECISION } = require('./gate');
const { closedRounds } = require('./selectors');

/**
 * The compact index document of an investigation, used by the project page.
 * It holds no individual allocation.
 */
function buildMeta(state) {
  const trace = buildTrace(state);
  const last = trace.rounds.length ? trace.rounds[trace.rounds.length - 1] : null;
  return {
    issueId: state.issue ? state.issue.id : null,
    issueKey: state.issue ? state.issue.key : null,
    projectId: state.issue ? state.issue.projectId : null,
    projectKey: state.issue ? state.issue.projectKey : null,
    demo: Boolean(state.demo),
    status: state.closure ? 'closed' : 'open',
    rounds: trace.rounds.length,
    participants: last ? last.participants : 0,
    entropy: last ? last.entropy : null,
    closure: trace.closure ? trace.closure.decision : null,
    firstLeaderWasCause: trace.firstHypothesisWasCause,
    hoursToClosure: trace.hoursToClosure,
    updatedAt: state.updatedAt,
  };
}

function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function rate(count, total) {
  return total ? count / total : null;
}

/**
 * Team-level metrics for a project, from the index documents. Demo
 * investigations are counted separately and left out of the rates.
 */
function projectMetrics(metas, options = {}) {
  const recentLimit = options.recentLimit || 25;
  const real = metas.filter((meta) => !meta.demo);
  const rootCauses = real.filter((meta) => meta.closure === CLOSURE_DECISION.ROOT_CAUSE);
  const collapses = real.filter((meta) => meta.closure === CLOSURE_DECISION.COLLAPSE);
  const anchored = rootCauses.filter((meta) => meta.firstLeaderWasCause === true);
  const hours = rootCauses.map((meta) => meta.hoursToClosure).filter((value) => typeof value === 'number' && Number.isFinite(value));
  const rounds = real.filter((meta) => meta.rounds > 0).map((meta) => meta.rounds);

  return {
    investigations: real.length,
    demoInvestigations: metas.length - real.length,
    open: real.filter((meta) => meta.status === 'open').length,
    closed: real.filter((meta) => meta.status === 'closed').length,
    withClosedRound: real.filter((meta) => meta.rounds > 0).length,
    rootCauses: rootCauses.length,
    collapses: collapses.length,
    anchoring: {
      eligible: rootCauses.length,
      firstLeaderWasCause: anchored.length,
      rate: rate(anchored.length, rootCauses.length),
    },
    collapseRate: rate(collapses.length, rootCauses.length + collapses.length),
    timeToClosureHours: { count: hours.length, median: median(hours) },
    roundsPerInvestigation: { count: rounds.length, mean: mean(rounds) },
    recent: metas
      .slice()
      .sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')))
      .slice(0, recentLimit)
      .map((meta) => ({
        issueKey: meta.issueKey,
        demo: meta.demo,
        status: meta.status,
        rounds: meta.rounds,
        participants: meta.participants,
        entropy: meta.entropy,
        closure: meta.closure,
        firstLeaderWasCause: meta.firstLeaderWasCause,
        hoursToClosure: meta.hoursToClosure,
        updatedAt: meta.updatedAt,
      })),
  };
}

function mySubmissions(state, accountId) {
  return closedRounds(state)
    .map((round) => {
      const participant = round.participants[accountId];
      if (!participant || !participant.submission) return null;
      const total = Object.values(participant.submission.points).reduce((sum, value) => sum + value, 0) || 1;
      const shares = {};
      for (const [id, value] of Object.entries(participant.submission.points)) shares[id] = value / total;
      return { number: round.number, shares };
    })
    .filter(Boolean);
}

/**
 * Calibration for one investigator, from the investigations they took part in.
 * The numbers are only ever returned for the account that asks, because
 * individual allocations are not disclosed to the rest of the team.
 */
function personalCalibration(states, accountId) {
  const firstShares = [];
  const lastShares = [];
  const moves = [];
  let investigations = 0;
  let firstRoundTopMatched = 0;
  let firstRoundCount = 0;

  for (const state of states) {
    if (state.demo) continue;
    const submissions = mySubmissions(state, accountId);
    if (!submissions.length) continue;
    investigations += 1;

    const cause = state.closure && state.closure.decision === CLOSURE_DECISION.ROOT_CAUSE ? state.closure.hypothesisId : null;
    const first = submissions[0];
    const last = submissions[submissions.length - 1];
    if (!cause) continue;

    const firstShare = first.shares[cause] || 0;
    const lastShare = last.shares[cause] || 0;
    firstShares.push(firstShare);
    lastShares.push(lastShare);
    if (submissions.length > 1) moves.push(Math.abs(lastShare - firstShare));

    const top = Object.entries(first.shares).sort((left, right) => right[1] - left[1])[0];
    firstRoundCount += 1;
    if (top && top[0] === cause) firstRoundTopMatched += 1;
  }

  return {
    investigations,
    withDeclaredCause: firstShares.length,
    firstRoundShareOnCause: mean(firstShares),
    lastRoundShareOnCause: mean(lastShares),
    meanMove: mean(moves),
    withMove: moves.length,
    firstRoundTopWasCause: { count: firstRoundTopMatched, eligible: firstRoundCount, rate: rate(firstRoundTopMatched, firstRoundCount) },
  };
}

module.exports = { buildMeta, projectMetrics, personalCalibration, median, mean };

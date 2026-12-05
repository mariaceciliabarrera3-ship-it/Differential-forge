'use strict';

const { validation } = require('./errors');

const TIE_EPSILON = 1e-9;

/**
 * Checks that an allocation is a map of hypothesis id to whole points and that
 * it totals exactly `pointsPerParticipant`.
 */
function validatePoints(points, hypothesisIds, pointsPerParticipant) {
  if (!points || typeof points !== 'object' || Array.isArray(points)) {
    throw validation('The allocation must be a map of hypothesis to points.');
  }
  for (const id of Object.keys(points)) {
    if (!hypothesisIds.includes(id)) throw validation('The allocation refers to a hypothesis that is not in this round.');
    const value = points[id];
    if (!Number.isInteger(value) || value < 0 || value > pointsPerParticipant) {
      throw validation(`Each hypothesis must receive a whole number of points between 0 and ${pointsPerParticipant}.`);
    }
  }
  const total = Object.values(points).reduce((sum, value) => sum + value, 0);
  if (total !== pointsPerParticipant) {
    throw validation(`The allocation must total exactly ${pointsPerParticipant} points (it totals ${total}).`);
  }
}

/** Shannon entropy in bits of a distribution that sums to 1. */
function shannonEntropyBits(distribution) {
  let entropy = 0;
  for (const share of Object.values(distribution)) {
    if (share > 0) entropy -= share * Math.log2(share);
  }
  return entropy;
}

/**
 * Shannon entropy divided by log2(number of hypotheses), so that the result is
 * between 0 (all credibility on one hypothesis) and 1 (evenly spread).
 * With a single hypothesis the value is 0 by definition.
 */
function normalisedEntropy(distribution) {
  const count = Object.keys(distribution).length;
  if (count <= 1) return 0;
  return shannonEntropyBits(distribution) / Math.log2(count);
}

/** The largest share, and which hypotheses hold it. */
function leaders(distribution) {
  const entries = Object.entries(distribution);
  if (entries.length === 0) return { leaderId: null, tiedLeaderIds: [], topShare: 0 };
  const topShare = Math.max(...entries.map(([, share]) => share));
  const tiedLeaderIds = entries.filter(([, share]) => Math.abs(share - topShare) < TIE_EPSILON).map(([id]) => id);
  return { leaderId: tiedLeaderIds.length === 1 ? tiedLeaderIds[0] : null, tiedLeaderIds, topShare };
}

/**
 * Aggregates the submissions of a round into the team's distribution.
 * Every participant weighs the same, because every participant allocates the
 * same number of points.
 *
 * @param {Array<{points: Record<string, number>}>} submissions
 * @param {string[]} hypothesisIds the hypotheses that were open in the round
 */
function aggregate(submissions, hypothesisIds) {
  if (!Array.isArray(submissions) || submissions.length === 0) throw validation('A round needs at least one submission.');
  if (!Array.isArray(hypothesisIds) || hypothesisIds.length === 0) throw validation('A round needs at least one hypothesis.');
  const sums = {};
  for (const id of hypothesisIds) sums[id] = 0;
  for (const submission of submissions) {
    for (const id of hypothesisIds) sums[id] += submission.points[id] || 0;
  }
  const total = Object.values(sums).reduce((sum, value) => sum + value, 0);
  const distribution = {};
  for (const id of hypothesisIds) distribution[id] = sums[id] / total;
  const { leaderId, tiedLeaderIds, topShare } = leaders(distribution);
  return {
    distribution,
    entropy: normalisedEntropy(distribution),
    concentration: topShare,
    leaderId,
    tiedLeaderIds,
    participants: submissions.length,
  };
}

module.exports = { validatePoints, shannonEntropyBits, normalisedEntropy, leaders, aggregate };

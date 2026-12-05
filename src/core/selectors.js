'use strict';

const ROUND_STATUS = Object.freeze({ OPEN: 'open', CLOSED: 'closed', CANCELLED: 'cancelled' });

function openRound(state) {
  return state.rounds.find((round) => round.status === ROUND_STATUS.OPEN) || null;
}

function closedRounds(state) {
  return state.rounds.filter((round) => round.status === ROUND_STATUS.CLOSED);
}

function latestClosedRound(state) {
  const closed = closedRounds(state);
  return closed.length ? closed[closed.length - 1] : null;
}

function findHypothesis(state, id) {
  return state.hypotheses.find((hypothesis) => hypothesis.id === id) || null;
}

function findRound(state, id) {
  return state.rounds.find((round) => round.id === id) || null;
}

/** The stable label of a hypothesis, for example "H3". */
function hypothesisLabel(state, id) {
  const hypothesis = findHypothesis(state, id);
  return hypothesis ? hypothesis.label : '?';
}

/** The threshold is fixed once the first round has been opened. */
function isThresholdLocked(state) {
  return state.rounds.some((round) => round.status !== ROUND_STATUS.CANCELLED);
}

module.exports = {
  ROUND_STATUS,
  openRound,
  closedRounds,
  latestClosedRound,
  findHypothesis,
  findRound,
  hypothesisLabel,
  isThresholdLocked,
};

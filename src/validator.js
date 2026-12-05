'use strict';

const config = require('./config');
const { closureStatus } = require('./core/gate');
const { stateFromSummary } = require('./core/summary');

/*
 * The workflow validator. It runs on the transition that declares the root
 * cause (or closes the investigation) and blocks it unless the investigation
 * carries a closure decision that still holds.
 *
 * The validator is a record of a process. It cannot show that a root cause is
 * correct, and it does not claim to.
 */

const MESSAGES = Object.freeze({
  noInvestigation:
    'Differential: this issue has no investigation. In the Differential panel, record at least one round and then declare a root cause or record a collapse under uncertainty.',
  unreadable: 'Differential: the investigation could not be read, so the transition is blocked. Try again in a moment.',
  changed: 'Differential: the investigation changed after the closure decision was recorded. Reopen it in the panel and record a new decision.',
  roundOpen: 'Differential: a round is open. Close the round before this transition.',
  noClosure: 'Differential: no closure decision has been recorded. In the Differential panel, declare a root cause (the gate has to be satisfied) or record a collapse under uncertainty.',
  noRound: 'Differential: no round has been closed, so there is nothing to close on.',
  unknown: 'Differential: the closure decision is not recognised. Reopen the investigation and record a new decision.',
});

function gateMessage(problems) {
  return `Differential: the gate is not satisfied. ${problems.join('; ')}.`;
}

function messageFor(problems) {
  if (problems.some((problem) => problem.startsWith('The investigation changed'))) return MESSAGES.changed;
  if (problems.some((problem) => problem.startsWith('A round is open'))) return MESSAGES.roundOpen;
  if (problems.some((problem) => problem.startsWith('No closure decision'))) return MESSAGES.noClosure;
  if (problems.some((problem) => problem.startsWith('No round has been closed'))) return MESSAGES.noRound;
  if (problems.some((problem) => problem.startsWith('The closure decision is not recognised'))) return MESSAGES.unknown;
  return gateMessage(problems);
}

function createValidator({ store, jira, log = console }) {
  /**
   * Reads the investigation of an issue. App storage is the source of truth;
   * the mirrored issue property is the fallback for when storage cannot be
   * reached from the validator.
   */
  async function readState(issueId) {
    let storageError = null;
    try {
      const state = await store.load(issueId);
      if (state) return state;
    } catch (error) {
      storageError = error;
    }
    try {
      const summary = await jira.getIssueProperty(issueId, config.SUMMARY_PROPERTY_KEY);
      const state = stateFromSummary(summary);
      if (state) return state;
    } catch (error) {
      if (storageError && log && typeof log.error === 'function') {
        log.error('Differential: the validator could not read the investigation', storageError, error);
      }
      throw error;
    }
    return null;
  }

  return async function validate(payload) {
    const issueId = payload && payload.issue ? payload.issue.id : null;
    if (!issueId) return { result: false, errorMessage: MESSAGES.noInvestigation };

    let state;
    try {
      state = await readState(String(issueId));
    } catch (error) {
      return { result: false, errorMessage: MESSAGES.unreadable };
    }
    if (!state) return { result: false, errorMessage: MESSAGES.noInvestigation };

    const status = closureStatus(state);
    if (status.valid) return { result: true };
    return { result: false, errorMessage: messageFor(status.problems) };
  };
}

module.exports = { createValidator, MESSAGES };

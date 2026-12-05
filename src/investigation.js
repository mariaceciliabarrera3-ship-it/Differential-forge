'use strict';

const config = require('../config');
const { newId } = require('../core/ids');
const core = require('../core/state');
const { buildView } = require('../core/view');
const { buildSummary } = require('../core/summary');
const { buildMeta } = require('../core/metrics');
const { buildDemo, isEmpty } = require('../core/demo');
const { traceToAdf } = require('../core/trace');
const { AppError, CODES, isAppError, validation, notFound } = require('../core/errors');
const { JiraError } = require('../jira/client');

/*
 * The service layer connects the pure domain functions to storage and Jira.
 * Every action returns a plain object: `{ ok: true, view }` or
 * `{ ok: false, error: { code, message } }`. Errors are never thrown to the
 * frontend, because the resolver serialises whatever it returns.
 */

const ASSUMED_PERMISSIONS = Object.freeze({ canEdit: true, canResolve: true, canComment: true });

/** The issue reference kept inside the state: what the project page needs to index it. */
function issueRef(issue) {
  const project = (issue && issue.project) || {};
  return {
    id: String(issue.id),
    key: issue.key,
    projectId: project.id ? String(project.id) : null,
    projectKey: project.key || null,
  };
}

function issueIdOf(context) {
  const extension = (context && context.extension) || {};
  const issue = extension.issue || (context && context.issue) || {};
  const id = issue.id;
  if (!id) throw validation('This action can only run on an issue.');
  return String(id);
}

function toError(error, log) {
  if (isAppError(error)) return { code: error.code, message: error.message };
  if (error instanceof JiraError) {
    if (error.status === 403) return { code: CODES.FORBIDDEN, message: error.message };
    if (error.status === 404) return { code: CODES.NOT_FOUND, message: error.message };
    if (error.status === 400) return { code: CODES.VALIDATION, message: error.message };
    return { code: CODES.INTERNAL, message: error.message };
  }
  if (log && typeof log.error === 'function') log.error('Differential: unexpected error', error);
  return { code: CODES.INTERNAL, message: 'Something went wrong. Try again.' };
}

function createInvestigationService({ store, jira, now = () => new Date().toISOString(), ids = newId, log = console }) {
  const contextFor = (accountId) => ({ accountId: accountId || 'unknown', now: now(), newId: ids });

  async function permissionsFor(issueId) {
    try {
      return await jira.getMyPermissions(issueId);
    } catch (error) {
      // The flags only decide what the interface offers; Jira enforces every write.
      if (log && typeof log.warn === 'function') log.warn('Differential: could not read permissions', error && error.message);
      return { ...ASSUMED_PERMISSIONS };
    }
  }

  async function present(issueId, accountId, state, extra) {
    const permissions = await permissionsFor(issueId);
    const view = buildView(state, { accountId, permissions, issueKey: state && state.issue ? state.issue.key : undefined });
    return { ok: true, view, ...(extra || {}) };
  }

  /** Best-effort mirrors of the state: an issue property for Jira, an index document for the project page. */
  async function mirror(issueId, state) {
    try {
      await jira.setIssueProperty(issueId, config.SUMMARY_PROPERTY_KEY, buildSummary(state));
    } catch (error) {
      if (log && typeof log.warn === 'function') log.warn('Differential: could not mirror the summary', error && error.message);
    }
    try {
      await store.saveMeta(issueId, buildMeta(state));
    } catch (error) {
      if (log && typeof log.warn === 'function') log.warn('Differential: could not save the index document', error && error.message);
    }
  }

  /**
   * Runs one pure mutation against the stored state and returns the new state.
   * `mutator(current, ctx)` returns `{ state, value }`.
   */
  async function act(issueId, accountId, options, mutator) {
    const outcome = await store.mutate(issueId, { create: Boolean(options && options.create) }, async (current) => {
      const result = await mutator(current, contextFor(accountId));
      return { state: result.state, value: result.value };
    });
    await mirror(issueId, outcome.state);
    return outcome;
  }

  const mutation = (fn) => async ({ issueId, accountId, payload }) => {
    const outcome = await act(issueId, accountId, null, (current, ctx) => ({ state: fn(current, payload || {}, ctx), value: null }));
    return present(issueId, accountId, outcome.state);
  };

  const actions = {
    async getView({ issueId, accountId }) {
      const state = await store.load(issueId);
      return present(issueId, accountId, state);
    },

    async bootstrap({ issueId, accountId, payload }) {
      const issue = await jira.getIssue(issueId);
      const outcome = await act(issueId, accountId, { create: true }, (current, ctx) => ({
        state: current ? null : core.createState(ctx, { threshold: (payload || {}).threshold, issue: issueRef(issue) }),
        value: null,
      }));
      return present(issueId, accountId, outcome.state);
    },

    addHypothesis: mutation(core.addHypothesis),
    setFalsificationTest: mutation(core.setFalsificationTest),
    recordFalsification: mutation(core.recordFalsification),
    setHypothesisState: mutation(core.setHypothesisState),
    setThreshold: mutation(core.setThreshold),
    openRound: mutation(core.openNewRound),
    cancelRound: mutation(core.cancelRound),
    joinRound: mutation(core.joinRound),
    leaveRound: mutation(core.leaveRound),
    submitAllocation: mutation(core.submitAllocation),
    addEvidence: mutation(core.addEvidence),
    removeEvidence: mutation(core.removeEvidence),
    declareRootCause: mutation(core.declareRootCause),
    recordCollapse: mutation(core.recordCollapse),
    reopen: mutation(core.reopen),

    async listComments({ issueId, payload }) {
      const state = await store.load(issueId);
      const issueKey = state && state.issue && state.issue.key ? state.issue.key : (await jira.getIssue(issueId)).key;
      const limit = Math.min(Math.max(Number((payload || {}).limit) || 50, 1), 100);
      const comments = await jira.listComments(issueId, issueKey, limit);
      return { ok: true, comments };
    },

    async publishTrace({ issueId, accountId }) {
      const state = await store.load(issueId);
      if (!state) throw notFound('There is no Differential investigation on this issue yet.');
      if (!state.closure) throw validation('Record a closure decision before publishing the trace.');
      const issueKey = state.issue ? state.issue.key : '';
      const comment = await jira.addComment(issueId, traceToAdf(state, { issueKey }));
      const outcome = await act(issueId, accountId, null, (current, ctx) => ({
        state: core.markPostmortemPublished(current, { commentId: comment.id }, ctx),
        value: null,
      }));
      return present(issueId, accountId, outcome.state, { commentId: comment.id });
    },

    async listTransitions({ issueId }) {
      return { ok: true, transitions: await jira.listTransitions(issueId) };
    },

    async transitionIssue({ issueId, accountId, payload }) {
      const transitionId = (payload || {}).transitionId;
      if (!transitionId) throw validation('Choose a transition.');
      try {
        await jira.transitionIssue(issueId, transitionId);
      } catch (error) {
        if (error instanceof JiraError && error.status === 400) {
          const state = await store.load(issueId);
          const response = await present(issueId, accountId, state);
          return { ...response, ok: false, blocked: true, error: { code: 'TRANSITION_BLOCKED', message: error.message } };
        }
        throw error;
      }
      const state = await store.load(issueId);
      return present(issueId, accountId, state, { transitioned: true });
    },

    async seedDemo({ issueId, accountId }) {
      const existing = await store.load(issueId);
      if (existing && !isEmpty(existing)) throw validation('Demo data can only be loaded into an empty investigation.');
      const issue = existing && existing.issue ? existing.issue : issueRef(await jira.getIssue(issueId));
      const outcome = await act(issueId, accountId, { create: true }, (current, ctx) => {
        if (current && !isEmpty(current)) throw validation('Demo data can only be loaded into an empty investigation.');
        return { state: buildDemo(ctx, { issue }), value: null };
      });
      return present(issueId, accountId, outcome.state);
    },

    async removeDemo({ issueId, accountId }) {
      const state = await store.load(issueId);
      if (!state) throw notFound('There is no Differential investigation on this issue yet.');
      if (!state.demo) throw validation('Only an investigation created from demo data can be removed this way.');
      await store.remove(issueId);
      try {
        await jira.deleteIssueProperty(issueId, config.SUMMARY_PROPERTY_KEY);
      } catch (error) {
        if (log && typeof log.warn === 'function') log.warn('Differential: could not remove the mirrored summary', error && error.message);
      }
      return present(issueId, accountId, null);
    },
  };

  /** Runs an action and turns any failure into `{ ok: false, error }`. */
  async function run(name, request) {
    const action = actions[name];
    if (!action) return { ok: false, error: { code: CODES.NOT_FOUND, message: `Unknown action "${name}".` } };
    try {
      const issueId = issueIdOf(request.context);
      return await action({ issueId, accountId: request.context ? request.context.accountId : null, payload: request.payload || {} });
    } catch (error) {
      return { ok: false, error: toError(error, log) };
    }
  }

  return { run, actions };
}

module.exports = { createInvestigationService, issueIdOf, toError, AppError };

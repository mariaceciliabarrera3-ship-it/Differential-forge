'use strict';

const Resolver = require('@forge/resolver').default;
const { kvs } = require('@forge/kvs');

const { createStore } = require('./storage/store');
const { createJiraClient } = require('./jira/client');
const { createInvestigationService } = require('./services/investigation');
const { createProjectService } = require('./services/project');
const { createValidator } = require('./validator');

/*
 * Entry points.
 *
 * `handler` serves the issue panel and the project page through a resolver.
 * `validate` is the workflow validator. Both share the same store, so the
 * validator reads exactly the state the panel wrote.
 */

const store = createStore(kvs);
const jira = createJiraClient();
const investigations = createInvestigationService({ store, jira });
const projects = createProjectService({ store });

const PANEL_ACTIONS = [
  'getView',
  'bootstrap',
  'addHypothesis',
  'setFalsificationTest',
  'recordFalsification',
  'setHypothesisState',
  'setThreshold',
  'openRound',
  'cancelRound',
  'joinRound',
  'leaveRound',
  'submitAllocation',
  'addEvidence',
  'removeEvidence',
  'declareRootCause',
  'recordCollapse',
  'reopen',
  'listComments',
  'publishTrace',
  'listTransitions',
  'transitionIssue',
  'seedDemo',
  'removeDemo',
];

const resolver = new Resolver();
for (const action of PANEL_ACTIONS) {
  resolver.define(action, (request) => investigations.run(action, request));
}
resolver.define('getProjectMetrics', (request) => projects.metrics({ context: request.context, accountId: request.context ? request.context.accountId : null }));

const validate = createValidator({ store, jira });

module.exports = { handler: resolver.getDefinitions(), validate, actions: PANEL_ACTIONS };

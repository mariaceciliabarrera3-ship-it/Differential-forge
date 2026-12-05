'use strict';

const { JiraError } = require('../../src/jira/client');

/**
 * A deterministic context for the pure domain functions: a clock that advances
 * one second per call and sequential identifiers.
 */
function contextFactory(options = {}) {
  let clock = options.start === undefined ? Date.parse('2026-12-05T10:00:00.000Z') : options.start;
  let counter = 0;
  return (accountId = 'acc-1') => {
    clock += 1000;
    counter += 1;
    return {
      accountId,
      now: new Date(clock).toISOString(),
      newId: (prefix) => `${prefix}_${counter}`,
    };
  };
}

/** A stand-in for the Jira client, with a workflow that runs the validator on the transition. */
function createFakeJira({ validator = null, permissions = { canEdit: true, canResolve: true, canComment: true } } = {}) {
  const properties = new Map();
  const comments = [];
  const issues = new Map([
    ['10001', { id: '10001', key: 'OPS-1', summary: 'Checkout latency', project: { id: '10000', key: 'OPS' }, status: { name: 'Investigating', category: 'indeterminate' }, issueType: 'Incident' }],
  ]);
  const client = {
    properties,
    comments,
    issues,
    transitions: [{ id: '31', name: 'Resolve', to: { id: '5', name: 'Done', category: 'done' } }],
    transitionAttempts: 0,
    async getIssue(issueId) {
      const issue = issues.get(String(issueId));
      if (!issue) throw new JiraError(404, 'Jira could not find what was requested.');
      return structuredClone(issue);
    },
    async getMyPermissions() {
      if (client.permissionsError) throw client.permissionsError;
      return { ...permissions };
    },
    async setIssueProperty(issueId, key, value) {
      properties.set(`${issueId}:${key}`, structuredClone(value));
    },
    async deleteIssueProperty(issueId, key) {
      properties.delete(`${issueId}:${key}`);
    },
    async getIssueProperty(issueId, key) {
      if (client.propertyError) throw client.propertyError;
      const value = properties.get(`${issueId}:${key}`);
      return value === undefined ? null : structuredClone(value);
    },
    async listComments() {
      return [];
    },
    async addComment(issueId, adf) {
      const comment = { id: String(comments.length + 1), issueId, adf };
      comments.push(comment);
      return { id: comment.id };
    },
    async listTransitions() {
      return structuredClone(client.transitions);
    },
    async transitionIssue(issueId, transitionId) {
      client.transitionAttempts += 1;
      if (!client.transitions.some((transition) => transition.id === String(transitionId))) throw new JiraError(400, 'Jira rejected the request.');
      const active = client.validator || validator;
      if (active) {
        const outcome = await active({ issue: { id: String(issueId), key: 'OPS-1' }, transition: { to: { id: '5' } } });
        if (!outcome.result) throw new JiraError(400, outcome.errorMessage);
      }
      const issue = issues.get(String(issueId));
      issue.status = { name: 'Done', category: 'done' };
    },
  };
  return client;
}

const silentLog = { warn() {}, error() {}, info() {} };

module.exports = { contextFactory, createFakeJira, silentLog };

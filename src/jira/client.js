'use strict';

const { asApp, asUser, route } = require('@forge/api');
const { adfToText } = require('../core/adf');

/**
 * A thin Jira REST client. It only covers what Differential needs.
 *
 * Requests made on behalf of the person using the panel go through `asUser()`,
 * so Jira enforces that person's permissions. Requests made by the workflow
 * validator go through `asApp()`, because a validator runs without a user
 * context. The context object of a resolver is never used for authorisation.
 */

class JiraError extends Error {
  constructor(status, message, body) {
    super(message);
    this.name = 'JiraError';
    this.status = status;
    this.body = body;
  }
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

async function readBody(response) {
  let text = '';
  try {
    text = await response.text();
  } catch (error) {
    return null;
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    return text;
  }
}

function describe(status, body) {
  if (body && typeof body === 'object') {
    if (Array.isArray(body.errorMessages) && body.errorMessages.length) return body.errorMessages.join(' ');
    if (typeof body.message === 'string' && body.message) return body.message;
  }
  if (status === 403) return 'You do not have permission to do that in Jira.';
  if (status === 404) return 'Jira could not find what was requested.';
  if (status === 400) return 'Jira rejected the request.';
  return `Jira returned an error (${status}).`;
}

async function call(makeRequest) {
  let response;
  try {
    response = await makeRequest();
  } catch (error) {
    throw new JiraError(0, 'Jira could not be reached. Try again.', error);
  }
  const body = await readBody(response);
  if (!response.ok) throw new JiraError(response.status, describe(response.status, body), body);
  return body;
}

function createJiraClient(overrides = {}) {
  const app = overrides.asApp || asApp;
  const user = overrides.asUser || asUser;

  async function getIssue(issueId, options = {}) {
    const requester = options.as === 'app' ? app() : user();
    const body = await call(() => requester.requestJira(route`/rest/api/3/issue/${issueId}?fields=summary,project,status,issuetype`, { headers: { Accept: 'application/json' } }));
    return {
      id: String(body.id),
      key: body.key,
      summary: body.fields && body.fields.summary ? body.fields.summary : '',
      project: {
        id: body.fields && body.fields.project ? String(body.fields.project.id) : null,
        key: body.fields && body.fields.project ? body.fields.project.key : null,
      },
      status: {
        name: body.fields && body.fields.status ? body.fields.status.name : null,
        category: body.fields && body.fields.status && body.fields.status.statusCategory ? body.fields.status.statusCategory.key : null,
      },
      issueType: body.fields && body.fields.issuetype ? body.fields.issuetype.name : null,
    };
  }

  /** What the current user may do with this issue, according to Jira. */
  async function getMyPermissions(issueId) {
    const requester = user();
    const body = await call(() =>
      requester.requestJira(route`/rest/api/3/mypermissions?issueId=${issueId}&permissions=EDIT_ISSUES,RESOLVE_ISSUES,ADD_COMMENTS`, { headers: { Accept: 'application/json' } }));
    const permissions = (body && body.permissions) || {};
    const has = (key) => Boolean(permissions[key] && permissions[key].havePermission);
    return { canEdit: has('EDIT_ISSUES'), canResolve: has('RESOLVE_ISSUES'), canComment: has('ADD_COMMENTS') };
  }

  /** Mirrors the read-only summary into an issue property, as the current user. */
  async function setIssueProperty(issueId, propertyKey, value) {
    const requester = user();
    await call(() => requester.requestJira(route`/rest/api/3/issue/${issueId}/properties/${propertyKey}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(value) }));
  }

  /** Removes the mirrored summary, as the current user. */
  async function deleteIssueProperty(issueId, propertyKey) {
    const requester = user();
    await call(() => requester.requestJira(route`/rest/api/3/issue/${issueId}/properties/${propertyKey}`, { method: 'DELETE', headers: { Accept: 'application/json' } }));
  }

  /** Reads an issue property as the app. Returns `null` when it is not set. */
  async function getIssueProperty(issueId, propertyKey) {
    const requester = app();
    let response;
    try {
      response = await requester.requestJira(route`/rest/api/3/issue/${issueId}/properties/${propertyKey}`, { headers: { Accept: 'application/json' } });
    } catch (error) {
      throw new JiraError(0, 'Jira could not be reached. Try again.', error);
    }
    if (response.status === 404) return null;
    const body = await readBody(response);
    if (!response.ok) throw new JiraError(response.status, describe(response.status, body), body);
    return body && body.value !== undefined ? body.value : null;
  }

  async function listComments(issueId, issueKey, limit = 50) {
    const requester = user();
    const body = await call(() => requester.requestJira(route`/rest/api/3/issue/${issueId}/comment?maxResults=${limit}&orderBy=-created`, { headers: { Accept: 'application/json' } }));
    const comments = (body && body.comments) || [];
    return comments.map((comment) => ({
      id: String(comment.id),
      authorId: comment.author ? comment.author.accountId : null,
      created: comment.created,
      preview: adfToText(comment.body, 160),
      url: `/browse/${issueKey}?focusedCommentId=${comment.id}`,
    }));
  }

  async function addComment(issueId, adf) {
    const requester = user();
    const body = await call(() => requester.requestJira(route`/rest/api/3/issue/${issueId}/comment`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ body: adf }) }));
    return { id: body && body.id ? String(body.id) : null };
  }

  async function listTransitions(issueId) {
    const requester = user();
    const body = await call(() => requester.requestJira(route`/rest/api/3/issue/${issueId}/transitions`, { headers: { Accept: 'application/json' } }));
    const transitions = (body && body.transitions) || [];
    return transitions.map((transition) => ({
      id: String(transition.id),
      name: transition.name,
      to: transition.to
        ? { id: String(transition.to.id), name: transition.to.name, category: transition.to.statusCategory ? transition.to.statusCategory.key : null }
        : null,
    }));
  }

  /** Moves the issue. A workflow validator that returns `false` makes this fail with 400. */
  async function transitionIssue(issueId, transitionId) {
    const requester = user();
    await call(() =>
      requester.requestJira(route`/rest/api/3/issue/${issueId}/transitions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ transition: { id: String(transitionId) } }) }));
  }

  return { getIssue, getMyPermissions, setIssueProperty, deleteIssueProperty, getIssueProperty, listComments, addComment, listTransitions, transitionIssue };
}

module.exports = { createJiraClient, JiraError };

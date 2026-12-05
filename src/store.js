'use strict';

const crypto = require('node:crypto');
const { WhereConditions } = require('@forge/kvs');
const config = require('../config');
const { stableStringify } = require('../core/stable');
const { busy, internal, notFound } = require('../core/errors');

/**
 * Storage for investigations.
 *
 * The storage API has no conditional update: a `set` overwrites whatever is
 * there. To keep concurrent changes from losing each other, every mutation
 * runs inside a short lock:
 *
 *   1. take the lock of the issue with a `set` that uses
 *      `keyPolicy: 'FAIL_IF_EXISTS'`, which only succeeds when nobody holds it;
 *   2. read the current state, apply the pure mutation and write the result;
 *   3. release the lock, but only if it is still ours.
 *
 * The lock carries a time to live, so a writer that dies cannot block the
 * issue for ever. A writer that finds the lock taken waits and tries again,
 * and gives up with a "busy" error after a bounded number of attempts.
 *
 * The client is injected so that tests can run against an in-memory double.
 */

const LOCK_TTL_SECONDS = 30;
const RETRY_BASE_MS = 30;
const RETRY_MAX_MS = 250;
const { beginsWith } = WhereConditions;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Exponential backoff with jitter, so that waiting writers do not wake together. */
function backoff(attempt) {
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (attempt - 1)) * (0.5 + Math.random());
}

function isRateLimited(error) {
  if (!error) return false;
  if (error.code === 'RATE_LIMIT_EXCEEDED') return true;
  return Boolean(error.responseDetails && error.responseDetails.status === 429);
}

function normalise(value) {
  return value === undefined || value === null ? null : value;
}

/** A rate limit is retried by the caller; any other storage failure is an internal error. */
function storageFailure(error) {
  return isRateLimited(error) ? error : internal('The investigation could not be saved. Try again.');
}

function sameState(left, right) {
  return stableStringify(normalise(left)) === stableStringify(normalise(right));
}

function createStore(client) {
  if (!client) throw new Error('createStore requires a KVS client');

  const stateKey = (issueId) => `${config.STATE_KEY_PREFIX}${issueId}`;
  const lockKey = (issueId) => `${config.STATE_KEY_PREFIX}lock:${issueId}`;
  const metaKey = (issueId) => `${config.META_KEY_PREFIX}${issueId}`;

  async function load(issueId) {
    return normalise(await client.get(stateKey(issueId)));
  }

  async function loadMeta(issueId) {
    return normalise(await client.get(metaKey(issueId)));
  }

  async function acquire(issueId, token) {
    try {
      await client.set(lockKey(issueId), { token, at: Date.now() }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: LOCK_TTL_SECONDS, unit: 'SECONDS' } });
      return true;
    } catch (error) {
      if (isRateLimited(error)) throw error;
      return false;
    }
  }

  async function release(issueId, token) {
    try {
      const current = await client.get(lockKey(issueId));
      if (current && current.token === token) await client.delete(lockKey(issueId));
    } catch (error) {
      // The lock expires on its own.
    }
  }

  /**
   * Applies `mutator` to the investigation of an issue.
   *
   * `mutator(state)` must return `{ state, value }`, where `state` is the new
   * state (or `null` to leave the stored state untouched) and `value` is any
   * result to hand back to the caller. When `create` is false, a missing
   * investigation is an error.
   */
  async function mutate(issueId, options, mutator) {
    const create = Boolean(options && options.create);
    const attempts = (options && options.attempts) || config.MAX_WRITE_ATTEMPTS;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const token = crypto.randomUUID();
      let held;
      try {
        held = await acquire(issueId, token);
      } catch (error) {
        if (attempt === attempts) throw busy('The storage service is busy. Try again in a moment.');
        await sleep(backoff(attempt));
        continue;
      }
      if (!held) {
        if (attempt === attempts) break;
        await sleep(backoff(attempt));
        continue;
      }

      try {
        let current;
        try {
          current = await load(issueId);
        } catch (error) {
          throw storageFailure(error);
        }
        if (current === null && !create) throw notFound('There is no Differential investigation on this issue yet.');
        const outcome = await mutator(current);
        if (outcome.state === null || outcome.state === undefined) return { state: current, value: outcome.value, attempts: attempt };
        try {
          await client.set(stateKey(issueId), outcome.state);
        } catch (error) {
          throw storageFailure(error);
        }
        return { state: outcome.state, value: outcome.value, attempts: attempt };
      } catch (error) {
        if (!isRateLimited(error)) throw error;
        if (attempt === attempts) throw busy('The storage service is busy. Try again in a moment.');
      } finally {
        await release(issueId, token);
      }
      await sleep(backoff(attempt));
    }
    throw busy('Someone else is changing this investigation at the same time. Try again.');
  }

  async function saveMeta(issueId, meta) {
    await client.set(metaKey(issueId), meta);
  }

  /**
   * Lists the compact index documents of every investigation. The query is
   * eventually consistent, so a document written a moment ago may be missing.
   */
  async function listMeta() {
    const results = [];
    let cursor;
    do {
      let query = client.query().where('key', beginsWith(config.META_KEY_PREFIX)).limit(config.META_PAGE_SIZE);
      if (cursor) query = query.cursor(cursor);
      const page = await query.getMany();
      for (const item of page.results || []) if (item && item.value) results.push(item.value);
      cursor = page.nextCursor;
    } while (cursor && results.length < config.MAX_INVESTIGATIONS_SCANNED);
    return results;
  }

  async function remove(issueId) {
    await client.delete(stateKey(issueId));
    await client.delete(metaKey(issueId));
  }

  return { load, loadMeta, mutate, saveMeta, listMeta, remove, lockKey };
}

module.exports = { createStore, sameState, isRateLimited };

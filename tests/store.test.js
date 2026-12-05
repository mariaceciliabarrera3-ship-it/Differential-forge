'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../src/config');
const { createStore, sameState, isRateLimited } = require('../src/storage/store');
const { MemoryKvs, rateLimitError } = require('./helpers/memory-kvs');

const STATE_KEY = `${config.STATE_KEY_PREFIX}10001`;

/** A pure mutation that appends one item to a list. */
function appender(item) {
  return (state) => {
    const items = state ? state.items : [];
    return { state: { items: [...items, item] }, value: item };
  };
}

function setup() {
  const kvs = new MemoryKvs();
  return { kvs, store: createStore(kvs) };
}

/** A client that fails chosen `set` calls with a rate-limit error. */
function flaky(kvs, failOn) {
  let calls = 0;
  return {
    get: (key) => kvs.get(key),
    delete: (key) => kvs.delete(key),
    query: () => kvs.query(),
    set: async (key, value, options) => {
      calls += 1;
      if (failOn(calls, key)) throw rateLimitError();
      return kvs.set(key, value, options);
    },
  };
}

test('a missing investigation is an error unless the mutation may create it', async () => {
  const { store } = setup();
  assert.equal(await store.load('10001'), null);
  await assert.rejects(() => store.mutate('10001', null, appender('a')), (error) => error.code === 'NOT_FOUND');

  const outcome = await store.mutate('10001', { create: true }, appender('a'));
  assert.deepEqual(outcome.state, { items: ['a'] });
  assert.equal(outcome.value, 'a');
  assert.equal(outcome.attempts, 1);
  assert.deepEqual(await store.load('10001'), { items: ['a'] });
});

test('a mutation that changes nothing does not write the state', async () => {
  const { kvs, store } = setup();
  const outcome = await store.mutate('10001', { create: true }, () => ({ state: null, value: 'untouched' }));
  assert.equal(outcome.state, null);
  assert.equal(outcome.value, 'untouched');
  assert.equal(kvs.data.size, 0, 'nothing is stored, and the lock is released');
});

test('stored values are isolated copies', async () => {
  const { store } = setup();
  const outcome = await store.mutate('10001', { create: true }, appender('a'));
  outcome.state.items.push('mutated outside');
  assert.deepEqual(await store.load('10001'), { items: ['a'] });
  const loaded = await store.load('10001');
  loaded.items.push('mutated after load');
  assert.deepEqual(await store.load('10001'), { items: ['a'] });
});

test('the mutation is applied to the state as it is when the lock is taken', async () => {
  const { kvs, store } = setup();
  await store.mutate('10001', { create: true }, appender('seed'));
  kvs.beforeNextSet = async (key) => {
    if (key === store.lockKey('10001')) await kvs.set(STATE_KEY, { items: ['seed', 'other writer'] });
  };
  const outcome = await store.mutate('10001', null, appender('mine'));
  assert.equal(outcome.attempts, 1);
  assert.deepEqual(outcome.state.items, ['seed', 'other writer', 'mine']);
  assert.deepEqual((await store.load('10001')).items, ['seed', 'other writer', 'mine']);
});

test('a writer that finds the lock taken waits and then applies on top', async () => {
  const { kvs, store } = setup();
  await store.mutate('10001', { create: true }, appender('seed'));
  let second;
  kvs.afterNextSet = async (key) => {
    if (key === store.lockKey('10001')) second = store.mutate('10001', null, appender('second'));
  };
  const first = await store.mutate('10001', null, appender('first'));
  assert.equal(first.attempts, 1);
  const secondOutcome = await second;
  assert.ok(secondOutcome.attempts >= 2, `the second writer waited (${secondOutcome.attempts} attempts)`);
  assert.deepEqual((await store.load('10001')).items, ['seed', 'first', 'second']);
  assert.equal(kvs.data.has(store.lockKey('10001')), false);
});

test('concurrent mutations do not lose updates', async () => {
  const { kvs, store } = setup();
  const items = Array.from({ length: 8 }, (unused, index) => `item-${index}`);
  await Promise.all(items.map((item) => store.mutate('10001', { create: true }, appender(item))));
  const stored = await store.load('10001');
  assert.equal(stored.items.length, items.length);
  assert.deepEqual(stored.items.slice().sort(), items.slice().sort());
  assert.equal(kvs.data.size, 1, 'only the state remains');
});

test('a rate-limited write is retried, and gives up with a busy error', async () => {
  const { kvs } = setup();
  const onLock = createStore(flaky(kvs, (calls) => calls === 1));
  const outcome = await onLock.mutate('10001', { create: true }, appender('a'));
  assert.equal(outcome.attempts, 2);
  assert.deepEqual(outcome.state, { items: ['a'] });

  const onState = createStore(flaky(kvs, (calls) => calls === 2));
  const retried = await onState.mutate('10001', null, appender('b'));
  assert.equal(retried.attempts, 2);
  assert.deepEqual((await kvs.get(STATE_KEY)).items, ['a', 'b']);
  assert.equal(kvs.data.has(onState.lockKey('10001')), false, 'the lock is released after a failed attempt');

  const failing = createStore(flaky(kvs, () => true));
  await assert.rejects(() => failing.mutate('10001', { create: true }, appender('c'), { attempts: 2 }), (error) => error.code === 'BUSY' && /storage service is busy/.test(error.message));
});

test('a storage failure that is not a rate limit is reported as an internal error', async () => {
  const { kvs } = setup();
  const failing = createStore({
    get: (key) => kvs.get(key),
    delete: (key) => kvs.delete(key),
    set: async (key, value, options) => {
      if (key === `${config.STATE_KEY_PREFIX}10001`) throw new Error('storage unavailable');
      return kvs.set(key, value, options);
    },
  });
  await assert.rejects(() => failing.mutate('10001', { create: true }, appender('a')), (error) => error.code === 'INTERNAL' && /could not be saved/.test(error.message));
  assert.equal(kvs.data.has(failing.lockKey('10001')), false);
});

test('sustained contention ends in a busy error', async () => {
  const { kvs } = setup();
  const contended = createStore({
    get: (key) => kvs.get(key),
    delete: (key) => kvs.delete(key),
    set: async (key, value, options) => {
      if (options && options.keyPolicy === 'FAIL_IF_EXISTS') {
        const error = new Error('Key already exists');
        error.code = 'KEY_ALREADY_EXISTS';
        throw error;
      }
      return kvs.set(key, value, options);
    },
  });
  await assert.rejects(() => contended.mutate('10001', { create: true }, appender('mine'), { attempts: 3 }), (error) => error.code === 'BUSY' && /Someone else is changing/.test(error.message));
  assert.equal(await contended.load('10001'), null, 'nothing was written');
});

test('the lock is released when the mutation fails, and a lock that is no longer ours is left alone', async () => {
  const { kvs, store } = setup();
  await assert.rejects(() => store.mutate('10001', { create: true }, () => {
    throw new Error('boom');
  }), /boom/);
  assert.equal(kvs.data.size, 0);

  kvs.onAfterSet = async (key) => {
    if (key === STATE_KEY) await kvs.set(store.lockKey('10001'), { token: 'someone-else' }, { keyPolicy: 'OVERRIDE' });
  };
  await store.mutate('10001', { create: true }, appender('a'));
  assert.equal(kvs.data.get(store.lockKey('10001')).value.token, 'someone-else');
});

test('index documents are listed by prefix, in key order, across pages', async () => {
  const { kvs, store } = setup();
  for (let index = 0; index < 205; index += 1) {
    await kvs.set(`${config.META_KEY_PREFIX}${String(index).padStart(4, '0')}`, { issueId: String(index) });
  }
  await kvs.set(STATE_KEY, { items: [] });
  const metas = await store.listMeta();
  assert.equal(metas.length, 205);
  assert.equal(metas[0].issueId, '0');
  assert.equal(metas[204].issueId, '204');
  assert.equal(await store.loadMeta('9999'), null);
});

test('removing an investigation removes its index document', async () => {
  const { kvs, store } = setup();
  await store.mutate('10001', { create: true }, appender('a'));
  await store.saveMeta('10001', { issueId: '10001' });
  await store.remove('10001');
  assert.equal(await store.load('10001'), null);
  assert.equal(await store.loadMeta('10001'), null);
  assert.equal(kvs.data.size, 0);
});

test('states compare by value, whatever the order of their keys', () => {
  assert.equal(sameState({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 }), true);
  assert.equal(sameState({ a: 1 }, { a: 2 }), false);
  assert.equal(sameState(null, undefined), true);
  assert.equal(sameState(null, { a: 1 }), false);
  assert.equal(sameState({ a: undefined, b: 1 }, { b: 1 }), true);
});

test('rate limits are recognised by code and by status', () => {
  assert.equal(isRateLimited(rateLimitError()), true);
  assert.equal(isRateLimited({ responseDetails: { status: 429 } }), true);
  assert.equal(isRateLimited(new Error('nope')), false);
  assert.equal(isRateLimited(null), false);
});

test('the store needs a client', () => {
  assert.throws(() => createStore(), /requires a KVS client/);
});

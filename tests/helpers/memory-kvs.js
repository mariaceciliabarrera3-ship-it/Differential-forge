'use strict';

/**
 * An in-memory stand-in for `@forge/kvs` with the same guarantees the store
 * relies on: values are isolated copies, `set` with `returnValue: 'PREVIOUS'`
 * returns the replaced value atomically, and keys are queried in lexicographic
 * order. Tests can inject a competing write or a rate-limit error.
 */
class MemoryKvs {
  constructor() {
    this.data = new Map();
    this.beforeNextSet = null;
    this.afterNextSet = null;
    this.onAfterSet = null;
    this.failNextSet = null;
    this.setCalls = 0;
  }

  async get(key) {
    const entry = this.data.get(key);
    return entry ? structuredClone(entry.value) : undefined;
  }

  async set(key, value, options = {}) {
    this.setCalls += 1;
    if (this.failNextSet) {
      const error = this.failNextSet;
      this.failNextSet = null;
      throw error;
    }
    if (this.beforeNextSet) {
      const hook = this.beforeNextSet;
      this.beforeNextSet = null;
      await hook(key, value);
    }
    if (options && options.keyPolicy === 'FAIL_IF_EXISTS' && this.data.has(key)) {
      const error = new Error('Key already exists');
      error.code = 'KEY_ALREADY_EXISTS';
      throw error;
    }
    const previous = this.data.has(key) ? structuredClone(this.data.get(key).value) : undefined;
    this.data.set(key, { value: structuredClone(value) });
    if (options && options.returnValue === 'PREVIOUS') {
      return previous === undefined ? undefined : { key, value: previous };
    }
    if (this.afterNextSet) {
      const hook = this.afterNextSet;
      this.afterNextSet = null;
      await hook(key, value);
    }
    if (this.onAfterSet) await this.onAfterSet(key, value);
    return undefined;
  }

  async delete(key) {
    this.data.delete(key);
  }

  query() {
    const self = this;
    const state = { prefix: null, limit: 100, cursor: null };
    const builder = {
      where(property, condition) {
        if (property === 'key' && condition && condition.condition === 'BEGINS_WITH') state.prefix = condition.values[0];
        return builder;
      },
      limit(limit) {
        state.limit = limit;
        return builder;
      },
      cursor(cursor) {
        state.cursor = cursor;
        return builder;
      },
      async getMany() {
        const keys = [...self.data.keys()].filter((key) => !state.prefix || key.startsWith(state.prefix)).sort();
        const start = state.cursor ? keys.findIndex((key) => key > state.cursor) : 0;
        const page = start < 0 ? [] : keys.slice(start, start + state.limit);
        const results = page.map((key) => ({ key, value: structuredClone(self.data.get(key).value) }));
        const nextCursor = start >= 0 && start + state.limit < keys.length ? page[page.length - 1] : undefined;
        return { results, nextCursor };
      },
    };
    return builder;
  }
}

function rateLimitError() {
  const error = new Error('Rate limit exceeded');
  error.code = 'RATE_LIMIT_EXCEEDED';
  error.responseDetails = { status: 429 };
  return error;
}

module.exports = { MemoryKvs, rateLimitError };

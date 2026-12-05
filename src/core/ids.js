'use strict';

const crypto = require('node:crypto');

/** Returns an identifier such as `hyp_3f1c2a9b7d4e5f60`. */
function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

module.exports = { newId };

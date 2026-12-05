'use strict';

/**
 * Product constants. Everything here is a design decision of the product, not a
 * measured value, unless the comment says otherwise.
 */
const config = Object.freeze({
  SCHEMA_VERSION: 1,

  // Credibility allocation
  POINTS_PER_PARTICIPANT: 100,
  MIN_HYPOTHESES_FOR_ROUND: 2,
  MAX_HYPOTHESES: 12,
  MAX_ROUNDS: 20,

  // Entropy gate. The default is a product default, not a calibrated value:
  // the threshold has to be calibrated per team (see docs/VALIDATION.md).
  DEFAULT_THRESHOLD: 0.75,
  MIN_THRESHOLD: 0.05,
  MAX_THRESHOLD: 0.95,

  // Text limits
  MAX_STATEMENT_LENGTH: 400,
  MAX_TEST_LENGTH: 600,
  MAX_NOTE_LENGTH: 1000,
  MAX_REASONS_LENGTH: 2000,
  MAX_EVIDENCE_LABEL_LENGTH: 240,
  MAX_EVIDENCE_REF_LENGTH: 500,
  MAX_EVIDENCE_ITEMS: 200,
  MIN_COLLAPSE_REASONS_LENGTH: 20,

  // Storage
  STATE_KEY_PREFIX: 'investigation:',
  META_KEY_PREFIX: 'investigation-meta:',
  SUMMARY_PROPERTY_KEY: 'differential.summary',
  MAX_WRITE_ATTEMPTS: 12,
  META_PAGE_SIZE: 100,
  MAX_INVESTIGATIONS_SCANNED: 1000,

  // Privacy. When false, nobody sees another person's allocation, not even
  // after the round closes; the team sees the aggregate and the range.
  REVEAL_INDIVIDUAL_ALLOCATIONS: false,

  // View limits
  AUDIT_LIMIT: 400,
  AUDIT_VIEW_LIMIT: 80,
  EVIDENCE_SOURCE_LIMIT: 50,
});

module.exports = config;

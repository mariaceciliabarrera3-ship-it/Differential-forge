'use strict';

const CODES = Object.freeze({
  VALIDATION: 'VALIDATION',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  BUSY: 'BUSY',
  INTERNAL: 'INTERNAL',
});

/** An error whose message is safe to show to the user. */
class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}

const validation = (message) => new AppError(CODES.VALIDATION, message);
const forbidden = (message) => new AppError(CODES.FORBIDDEN, message);
const notFound = (message) => new AppError(CODES.NOT_FOUND, message);
const conflict = (message) => new AppError(CODES.CONFLICT, message);
const busy = (message) => new AppError(CODES.BUSY, message);
const internal = (message) => new AppError(CODES.INTERNAL, message);

function isAppError(error) {
  return error instanceof AppError;
}

module.exports = { AppError, CODES, validation, forbidden, notFound, conflict, busy, internal, isAppError };

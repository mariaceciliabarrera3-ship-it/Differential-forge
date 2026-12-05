'use strict';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 0.623 -> "62%". Returns an em dash when the value is not a number. */
function percent(share, digits = 0) {
  if (!isNumber(share)) return '—';
  return `${(share * 100).toFixed(digits)}%`;
}

/** 0.6234 -> "0.62". Returns an em dash when the value is not a number. */
function fixed(value, digits = 2) {
  if (!isNumber(value)) return '—';
  return value.toFixed(digits);
}

/** ISO 8601 -> "3 Dec 2026, 14:05 UTC". */
function dateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const day = date.getUTCDate();
  const month = MONTHS[date.getUTCMonth()];
  const year = date.getUTCFullYear();
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hours}:${minutes} UTC`;
}

function truncate(text, maxLength) {
  const value = typeof text === 'string' ? text : '';
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

function plural(count, singular, pluralForm) {
  return count === 1 ? singular : pluralForm || `${singular}s`;
}

/** 3.5 -> "3.5 hours"; 50 -> "50 minutes". */
function durationHours(hours) {
  if (!isNumber(hours)) return '—';
  if (hours < 1) return `${Math.round(hours * 60)} minutes`;
  if (hours < 48) return `${hours.toFixed(1)} hours`;
  return `${(hours / 24).toFixed(1)} days`;
}

module.exports = { percent, fixed, dateTime, truncate, plural, durationHours };

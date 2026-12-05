const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

export function percent(share, digits = 0) {
  return isNumber(share) ? `${(share * 100).toFixed(digits)}%` : '—';
}

export function fixed(value, digits = 2) {
  return isNumber(value) ? value.toFixed(digits) : '—';
}

export function dateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${hours}:${minutes} UTC`;
}

export function durationHours(hours) {
  if (!isNumber(hours)) return '—';
  if (hours < 1) return `${Math.round(hours * 60)} minutes`;
  if (hours < 48) return `${hours.toFixed(1)} hours`;
  return `${(hours / 24).toFixed(1)} days`;
}

export function plural(count, singular, pluralForm) {
  return count === 1 ? singular : pluralForm || `${singular}s`;
}

export function truncate(text, maxLength) {
  const value = typeof text === 'string' ? text : '';
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

/** The value of a Select option, whatever shape the component passes to `onChange`. */
export function optionValue(event) {
  if (!event) return '';
  if (Array.isArray(event)) return event.map(optionValue);
  if (event.target && event.target.value !== undefined) return event.target.value;
  return event.value === undefined ? '' : event.value;
}

export function isDemoAccount(accountId) {
  return typeof accountId === 'string' && accountId.startsWith('demo:');
}

export function demoName(accountId) {
  const name = String(accountId || '').slice(5);
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Demo';
}

/** An even split of `total` points over `count` hypotheses, with the remainder on the first ones. */
export function evenSplit(count, total) {
  if (count <= 0) return [];
  const base = Math.floor(total / count);
  const remainder = total - base * count;
  return Array.from({ length: count }, (unused, index) => (index < remainder ? base + 1 : base));
}

export const HYPOTHESIS_STATE_LABEL = {
  open: 'Open',
  rejected: 'Rejected',
  confirmed: 'Confirmed',
};

export const FALSIFICATION_LABEL = {
  not_attempted: 'Not attempted',
  attempted: 'Attempted',
  result: 'Result',
};

export const EVIDENCE_KIND_LABEL = {
  comment: 'Comment',
  attachment: 'Attachment',
  commit: 'Commit',
  deployment: 'Deployment',
  link: 'Link',
  other: 'Other',
};

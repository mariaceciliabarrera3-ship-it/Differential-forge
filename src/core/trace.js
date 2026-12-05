'use strict';

const { closedRounds, findHypothesis, hypothesisLabel } = require('./selectors');
const { CLOSURE_DECISION } = require('./gate');
const { percent, fixed, dateTime, plural, durationHours } = require('./format');
const { doc, heading, paragraph, bulletList, rule, text, strong } = require('./adf');

function hoursBetween(fromIso, toIso) {
  const from = new Date(fromIso).getTime();
  const to = new Date(toIso).getTime();
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return null;
  return (to - from) / 3600000;
}

/**
 * The postmortem trace: how the distribution moved, which evidence the
 * investigators marked as influential, and whether the first hypothesis turned
 * out to be the cause. It only uses closed rounds.
 */
function buildTrace(state) {
  const closed = closedRounds(state);

  const rounds = closed.map((round) => {
    const result = round.result;
    return {
      number: round.number,
      openedAt: round.openedAt,
      closedAt: round.closedAt,
      participants: result.participants,
      entropy: result.entropy,
      concentration: result.concentration,
      leaderId: result.leaderId,
      leaderLabel: result.leaderId ? hypothesisLabel(state, result.leaderId) : null,
      tiedLeaderLabels: result.tiedLeaderIds.map((id) => hypothesisLabel(state, id)),
      distribution: round.hypothesisIds.map((id) => ({ id, label: hypothesisLabel(state, id), share: result.distribution[id] })),
    };
  });

  const movement = state.hypotheses.map((hypothesis) => ({
    id: hypothesis.id,
    label: hypothesis.label,
    statement: hypothesis.statement,
    shares: closed.map((round) => (round.hypothesisIds.includes(hypothesis.id) ? round.result.distribution[hypothesis.id] : null)),
  }));

  const seen = new Set();
  const influential = [];
  for (const round of closed) {
    for (const participant of Object.values(round.participants)) {
      if (!participant.submission) continue;
      for (const evidenceId of participant.submission.influentialEvidence) {
        const key = `${round.number}:${evidenceId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const item = state.evidence.find((entry) => entry.id === evidenceId) || null;
        influential.push({
          roundNumber: round.number,
          evidenceId,
          label: item ? item.label : '(removed)',
          kind: item ? item.kind : null,
          direction: item ? item.direction : null,
          hypothesisLabel: item ? hypothesisLabel(state, item.hypothesisId) : null,
        });
      }
    }
  }

  const first = closed.length ? closed[0] : null;
  const firstLeaderId = first ? first.result.leaderId || first.result.tiedLeaderIds[0] || null : null;
  const firstLeader = firstLeaderId ? findHypothesis(state, firstLeaderId) : null;
  const closure = state.closure;
  const cause = closure && closure.decision === CLOSURE_DECISION.ROOT_CAUSE ? findHypothesis(state, closure.hypothesisId) : null;
  const firstHypothesisWasCause = firstLeader && cause ? firstLeader.id === cause.id : null;

  return {
    rounds,
    movement,
    influential,
    firstLeader: firstLeader
      ? { id: firstLeader.id, label: firstLeader.label, statement: firstLeader.statement, share: first.result.distribution[firstLeader.id], tied: first.result.leaderId === null }
      : null,
    cause: cause ? { id: cause.id, label: cause.label, statement: cause.statement } : null,
    firstHypothesisWasCause,
    closure: closure
      ? {
          decision: closure.decision,
          reasons: closure.reasons,
          decidedAt: closure.decidedAt,
          hypothesisLabel: closure.hypothesisId ? hypothesisLabel(state, closure.hypothesisId) : null,
        }
      : null,
    hoursToClosure: closure && first ? hoursBetween(first.openedAt, closure.decidedAt) : null,
    threshold: state.threshold,
  };
}

function escapeTableCell(value) {
  return String(value).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function leaderText(round) {
  return round.leaderLabel
    ? `${round.leaderLabel} ${percent(round.concentration)}`
    : `tie ${round.tiedLeaderLabels.join('/')} ${percent(round.concentration)}`;
}

function firstHypothesisSentence(trace) {
  if (!trace.firstLeader) return 'No first round is on record.';
  const head = `The first-round leader was ${trace.firstLeader.label} (${percent(trace.firstLeader.share)}${trace.firstLeader.tied ? ', tied' : ''}).`;
  if (trace.firstHypothesisWasCause === null) return `${head} No root cause has been declared.`;
  return `${head} It ${trace.firstHypothesisWasCause ? 'was' : 'was not'} declared as the cause.`;
}

/** The trace as Markdown, for a postmortem page or an export. */
function traceToMarkdown(state, options = {}) {
  const trace = buildTrace(state);
  const issueKey = options.issueKey || '';
  const lines = [];
  lines.push(`## Differential trace${issueKey ? ` — ${issueKey}` : ''}`, '');

  if (trace.closure) {
    if (trace.closure.decision === CLOSURE_DECISION.ROOT_CAUSE) {
      lines.push(`**Closure:** root cause declared — ${trace.closure.hypothesisLabel} (${dateTime(trace.closure.decidedAt)}).`);
    } else {
      lines.push(`**Closure:** collapse under uncertainty (${dateTime(trace.closure.decidedAt)}).`);
    }
    if (trace.closure.reasons) lines.push('', `**Reasons:** ${trace.closure.reasons}`);
  } else {
    lines.push('**Closure:** not recorded yet.');
  }

  lines.push('', '### How the distribution moved', '');
  if (!trace.rounds.length) {
    lines.push('No round has been closed yet.');
  } else {
    lines.push(`| Hypothesis | ${trace.rounds.map((round) => `T${round.number} (${round.participants})`).join(' | ')} |`);
    lines.push(`| --- | ${trace.rounds.map(() => '---').join(' | ')} |`);
    for (const row of trace.movement) {
      const cells = row.shares.map((share) => (share === null ? '—' : percent(share)));
      lines.push(`| ${row.label} ${escapeTableCell(row.statement)} | ${cells.join(' | ')} |`);
    }
    lines.push('');
    lines.push(`Entropy by round: ${trace.rounds.map((round) => `T${round.number} ${fixed(round.entropy)}`).join(' → ')} (threshold ${fixed(trace.threshold)}).`);
    lines.push(`Leader by round: ${trace.rounds.map((round) => `T${round.number} ${leaderText(round)}`).join(' → ')}.`);
  }

  lines.push('', '### Evidence that investigators marked as influential', '');
  if (!trace.influential.length) {
    lines.push('None recorded.');
  } else {
    for (const item of trace.influential) {
      lines.push(`- T${item.roundNumber}: "${item.label}" (${item.direction} ${item.hypothesisLabel}).`);
    }
  }

  lines.push('', '### The first hypothesis', '', firstHypothesisSentence(trace));
  if (trace.hoursToClosure !== null) {
    lines.push('', `Time from the first round to the closure decision: ${durationHours(trace.hoursToClosure)}.`);
  }

  lines.push('', '### What this trace does not say', '');
  lines.push('- The distribution is the team’s recorded allocation of credibility. It is not a probability of truth.');
  lines.push('- Entropy is an operational measure of how spread out the allocation is. It is not a measure of the team’s real uncertainty.');
  lines.push('- The gate records a process. It does not show that the root cause is correct.');
  return lines.join('\n');
}

/** The same trace as an Atlassian Document Format document, for a Jira comment. */
function traceToAdf(state, options = {}) {
  const trace = buildTrace(state);
  const issueKey = options.issueKey || '';
  const content = [];

  content.push(heading(2, text(`Differential trace${issueKey ? ` — ${issueKey}` : ''}`)));

  if (trace.closure) {
    const when = dateTime(trace.closure.decidedAt);
    if (trace.closure.decision === CLOSURE_DECISION.ROOT_CAUSE) {
      content.push(paragraph(text('Closure: ', [strong()]), text(`root cause declared — ${trace.closure.hypothesisLabel} (${when}).`)));
    } else {
      content.push(paragraph(text('Closure: ', [strong()]), text(`collapse under uncertainty (${when}).`)));
    }
    if (trace.closure.reasons) content.push(paragraph(text('Reasons: ', [strong()]), text(trace.closure.reasons)));
  } else {
    content.push(paragraph(text('Closure: ', [strong()]), text('not recorded yet.')));
  }

  content.push(heading(3, text('How the distribution moved')));
  if (!trace.rounds.length) {
    content.push(paragraph(text('No round has been closed yet.')));
  } else {
    for (const round of trace.rounds) {
      const shares = round.distribution.map((entry) => `${entry.label} ${percent(entry.share)}`).join(', ');
      content.push(
        paragraph(
          text(`T${round.number} (${round.participants} ${plural(round.participants, 'participant')}, ${dateTime(round.closedAt)}): `, [strong()]),
          text(`${shares}. Entropy ${fixed(round.entropy)}. Leader ${leaderText(round)}.`),
        ),
      );
    }
    content.push(paragraph(text(`Threshold: ${fixed(trace.threshold)}.`)));
  }

  content.push(heading(3, text('Evidence that investigators marked as influential')));
  if (!trace.influential.length) {
    content.push(paragraph(text('None recorded.')));
  } else {
    content.push(bulletList(trace.influential.map((item) => [text(`T${item.roundNumber}: "${item.label}" (${item.direction} ${item.hypothesisLabel}).`)])));
  }

  content.push(heading(3, text('The first hypothesis')));
  content.push(paragraph(text(firstHypothesisSentence(trace))));
  if (trace.hoursToClosure !== null) {
    content.push(paragraph(text(`Time from the first round to the closure decision: ${durationHours(trace.hoursToClosure)}.`)));
  }

  content.push(rule());
  content.push(
    bulletList([
      [text('The distribution is the team’s recorded allocation of credibility. It is not a probability of truth.')],
      [text('Entropy is an operational measure of how spread out the allocation is. It is not a measure of the team’s real uncertainty.')],
      [text('The gate records a process. It does not show that the root cause is correct.')],
    ]),
  );

  return doc(...content);
}

module.exports = { buildTrace, traceToMarkdown, traceToAdf };

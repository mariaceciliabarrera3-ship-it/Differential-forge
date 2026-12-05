import React from 'react';
import { Button, CodeBlock, DynamicTable, Inline, Link, List, ListItem, Lozenge, SectionMessage, Stack, Text } from '@forge/react';
import { Card } from './Shared';
import { dateTime, durationHours, fixed, percent, truncate } from '../format';

function firstHypothesisSentence(trace) {
  if (!trace.firstLeader) return 'No first round is on record.';
  const head = `The first-round leader was ${trace.firstLeader.label} (${percent(trace.firstLeader.share)}${trace.firstLeader.tied ? ', tied' : ''}).`;
  if (trace.firstHypothesisWasCause === null) return `${head} No root cause has been declared.`;
  return `${head} It ${trace.firstHypothesisWasCause ? 'was' : 'was not'} declared as the cause.`;
}

function MovementTable({ trace }) {
  const head = {
    cells: [
      { key: 'hypothesis', content: 'Hypothesis' },
      ...trace.rounds.map((round) => ({ key: `t${round.number}`, content: `T${round.number} (${round.participants})` })),
    ],
  };
  const rows = trace.movement.map((row) => ({
    key: row.id,
    cells: [
      { key: 'hypothesis', content: `${row.label} — ${truncate(row.statement, 90)}` },
      ...row.shares.map((share, index) => ({ key: `t${index + 1}`, content: share === null ? '—' : percent(share) })),
    ],
  }));
  return <DynamicTable head={head} rows={rows} label="How the distribution moved" />;
}

export function TraceTab({ view, busy, act }) {
  const trace = view.trace;
  const issueKey = view.issue ? view.issue.key : '';
  const canPublish = view.permissions.canComment && Boolean(view.closure);

  return (
    <Stack space="space.200">
      <Card>
        <Text weight="semibold">The credibility trace</Text>
        <Text size="small" color="color.text.subtle">
          This is what goes into the postmortem: how the team’s distribution moved, which evidence the investigators marked as
          influential, and whether the first hypothesis turned out to be the cause.
        </Text>
        {trace.rounds.length === 0 ? (
          <Text color="color.text.subtle">No round has been closed yet.</Text>
        ) : (
          <Stack space="space.150">
            <MovementTable trace={trace} />
            <Text size="small">
              Entropy by round: {trace.rounds.map((round) => `T${round.number} ${fixed(round.entropy)}`).join(' → ')} (threshold{' '}
              {fixed(trace.threshold)}).
            </Text>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text weight="semibold">The first hypothesis</Text>
              {trace.firstHypothesisWasCause === null ? null : (
                <Lozenge appearance={trace.firstHypothesisWasCause ? 'warning' : 'success'}>
                  {trace.firstHypothesisWasCause ? 'First hypothesis was the cause' : 'First hypothesis was not the cause'}
                </Lozenge>
              )}
            </Inline>
            <Text size="small">{firstHypothesisSentence(trace)}</Text>
            {trace.hoursToClosure !== null ? (
              <Text size="small">Time from the first round to the closure decision: {durationHours(trace.hoursToClosure)}.</Text>
            ) : null}
          </Stack>
        )}
      </Card>

      <Card>
        <Text weight="semibold">Evidence that investigators marked as influential</Text>
        {trace.influential.length === 0 ? (
          <Text size="small" color="color.text.subtle">
            None recorded.
          </Text>
        ) : (
          <List type="unordered">
            {trace.influential.map((item) => (
              <ListItem key={`${item.roundNumber}-${item.evidenceId}`}>
                <Text size="small">
                  T{item.roundNumber}: “{item.label}” ({item.direction} {item.hypothesisLabel})
                </Text>
              </ListItem>
            ))}
          </List>
        )}
      </Card>

      <Card>
        <Text weight="semibold">Publish to the postmortem</Text>
        <Text size="small" color="color.text.subtle">
          Publishing adds the trace as a comment on this issue. It requires a closure decision.
        </Text>
        {view.postmortem ? (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance="success">Published</Lozenge>
            <Text size="small">{dateTime(view.postmortem.publishedAt)}</Text>
            {view.postmortem.commentId && issueKey ? (
              <Link href={`/browse/${issueKey}?focusedCommentId=${view.postmortem.commentId}`} openNewTab>
                Open the comment
              </Link>
            ) : null}
          </Inline>
        ) : null}
        <Inline>
          <Button appearance="primary" isDisabled={busy || !canPublish} onClick={() => act('publishTrace', {}, 'The trace was published as a comment.')}>
            {view.postmortem ? 'Publish again' : 'Publish the trace as a comment'}
          </Button>
        </Inline>
        {!view.closure ? (
          <Text size="small" color="color.text.subtle">
            Record a closure decision first.
          </Text>
        ) : null}
      </Card>

      <Card>
        <Text weight="semibold">What this trace does not say</Text>
        <List type="unordered">
          <ListItem>
            <Text size="small">The distribution is the team’s recorded allocation of credibility. It is not a probability of truth.</Text>
          </ListItem>
          <ListItem>
            <Text size="small">Entropy measures how spread out the allocation is. It is not a measure of the team’s real uncertainty.</Text>
          </ListItem>
          <ListItem>
            <Text size="small">The gate records a process. It does not show that the root cause is correct.</Text>
          </ListItem>
        </List>
      </Card>

      <Card>
        <Text weight="semibold">Markdown</Text>
        <CodeBlock text={trace.markdown} language="markdown" shouldWrapLongLines />
      </Card>

      {!view.closure && trace.rounds.length ? (
        <SectionMessage appearance="information">
          <Text size="small">The trace is incomplete until a closure decision is recorded.</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

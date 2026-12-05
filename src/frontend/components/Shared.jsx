import React from 'react';
import { Box, Inline, Lozenge, ProgressBar, Stack, Text, User } from '@forge/react';
import { percent, fixed, isDemoAccount, demoName, truncate } from '../format';

/** A padded surface. UI Kit's Box only takes background and padding, so layout lives in Stack and Inline. */
export function Card({ children, tone = 'neutral', testId }) {
  return (
    <Box backgroundColor={`color.background.${tone}`} padding="space.200" testId={testId}>
      <Stack space="space.100">{children}</Stack>
    </Box>
  );
}

/** A person, or a plain label for the fictional participants of the demo data. */
export function Person({ accountId }) {
  if (!accountId) return <Text size="small">Unknown</Text>;
  if (isDemoAccount(accountId)) return <Text size="small">{demoName(accountId)} (demo participant)</Text>;
  return <User accountId={accountId} />;
}

export function HypothesisState({ state }) {
  const appearance = state === 'confirmed' ? 'success' : state === 'rejected' ? 'removed' : 'default';
  const label = state === 'confirmed' ? 'Confirmed' : state === 'rejected' ? 'Rejected' : 'Open';
  return <Lozenge appearance={appearance}>{label}</Lozenge>;
}

export function FalsificationStatus({ falsification }) {
  const { status, outcome } = falsification || {};
  if (status === 'result') {
    if (outcome === 'supports') return <Lozenge appearance="success">Result: supports</Lozenge>;
    if (outcome === 'refutes') return <Lozenge appearance="danger">Result: refutes</Lozenge>;
    return <Lozenge appearance="warning">Result: inconclusive</Lozenge>;
  }
  if (status === 'attempted') return <Lozenge appearance="inprogress">Attempted</Lozenge>;
  return <Lozenge appearance="default">Not attempted</Lozenge>;
}

/**
 * The team's distribution in one closed round: the share of credibility on each
 * hypothesis, the range of the individual shares, entropy and concentration.
 */
export function Distribution({ round, hypothesesById, threshold }) {
  const result = round.result;
  if (!result) return null;
  return (
    <Stack space="space.150">
      {round.hypothesisIds.map((id) => {
        const hypothesis = hypothesesById[id] || { label: '?', statement: '' };
        const share = result.distribution[id];
        const stats = round.stats ? round.stats[id] : null;
        return (
          <Stack key={id} space="space.050">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge isBold>{hypothesis.label}</Lozenge>
              <Text weight="semibold">{percent(share)}</Text>
              {result.leaderId === id ? <Lozenge appearance="success">Leads</Lozenge> : null}
              {result.tiedLeaderIds.length > 1 && result.tiedLeaderIds.includes(id) ? <Lozenge appearance="warning">Tied</Lozenge> : null}
            </Inline>
            <ProgressBar value={share} ariaLabel={`${hypothesis.label} share of credibility`} />
            <Text size="small" color="color.text.subtle">
              {truncate(hypothesis.statement, 140)}
            </Text>
            {stats ? (
              <Text size="small" color="color.text.subtlest">
                Individual shares ranged from {percent(stats.min)} to {percent(stats.max)}; {stats.nonZero} of {round.participants}{' '}
                {round.participants === 1 ? 'person' : 'people'} gave it points.
              </Text>
            ) : null}
          </Stack>
        );
      })}
      <Inline space="space.200" shouldWrap>
        <Text size="small">
          Entropy <Text weight="semibold">{fixed(result.entropy)}</Text> (threshold {fixed(threshold)})
        </Text>
        <Text size="small">
          Concentration <Text weight="semibold">{percent(result.concentration)}</Text>
        </Text>
        <Text size="small">
          {result.participants} {result.participants === 1 ? 'participant' : 'participants'}
        </Text>
      </Inline>
      <Text size="small" color="color.text.subtlest">
        Entropy is 0 when all of the team’s credibility is on one hypothesis and 1 when it is spread evenly. It measures how spread out
        the recorded allocation is, not how uncertain the team really is.
      </Text>
    </Stack>
  );
}

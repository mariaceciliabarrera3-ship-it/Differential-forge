import React, { useState } from 'react';
import { Button, Checkbox, DynamicTable, Inline, Lozenge, Range, SectionMessage, Stack, Text, Textfield } from '@forge/react';
import { Card, Distribution, Person } from './Shared';
import { dateTime, evenSplit, fixed, percent, truncate } from '../format';

function ParticipantList({ round }) {
  return (
    <Stack space="space.050">
      {round.participantList.map((participant) => (
        <Inline key={participant.accountId} space="space.100" alignBlock="center" shouldWrap>
          <Person accountId={participant.accountId} />
          <Lozenge appearance={participant.submitted ? 'success' : 'default'}>{participant.submitted ? 'Submitted' : 'Joined'}</Lozenge>
        </Inline>
      ))}
      {round.participantList.length === 0 ? <Text size="small" color="color.text.subtle">Nobody has joined yet.</Text> : null}
    </Stack>
  );
}

function AllocationForm({ round, view, busy, act }) {
  const target = view.limits.pointsPerParticipant;
  const ids = round.hypothesisIds;
  const even = evenSplit(ids.length, target);
  const initial = {};
  ids.forEach((id, index) => {
    initial[id] = round.mySubmission ? round.mySubmission.points[id] || 0 : even[index];
  });
  const [points, setPoints] = useState(initial);
  const [influential, setInfluential] = useState(round.mySubmission ? round.mySubmission.influentialEvidence : []);

  const total = ids.reduce((sum, id) => sum + (Number(points[id]) || 0), 0);
  const remaining = target - total;
  const byId = Object.fromEntries(view.hypotheses.map((hypothesis) => [hypothesis.id, hypothesis]));

  function set(id, raw) {
    const value = Math.max(0, Math.min(target, Math.round(Number(raw) || 0)));
    setPoints((current) => ({ ...current, [id]: value }));
  }

  function toggle(evidenceId, checked) {
    setInfluential((current) => (checked ? [...current, evidenceId] : current.filter((id) => id !== evidenceId)));
  }

  async function submit() {
    const clean = {};
    for (const id of ids) clean[id] = Number(points[id]) || 0;
    await act('submitAllocation', { roundId: round.id, points: clean, influentialEvidence: influential });
  }

  const evidence = view.evidence.filter((item) => ids.includes(item.hypothesisId));

  return (
    <Stack space="space.150">
      {ids.map((id) => (
        <Stack key={id} space="space.050">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text weight="semibold">{byId[id] ? byId[id].label : '?'}</Text>
            <Text size="small">{byId[id] ? byId[id].statement : ''}</Text>
          </Inline>
          <Inline space="space.150" alignBlock="center" grow="fill">
            <Range min={0} max={target} step={1} value={Number(points[id]) || 0} onChange={(value) => set(id, value)} />
            <Textfield
              type="number"
              min={0}
              max={target}
              value={String(points[id] === undefined ? 0 : points[id])}
              onChange={(event) => set(id, event.target.value)}
              width="small"
            />
          </Inline>
        </Stack>
      ))}

      <Inline space="space.150" alignBlock="center" shouldWrap>
        <Text weight="semibold">
          Total: {total} of {target}
        </Text>
        <Text size="small" color={remaining === 0 ? 'color.text.success' : remaining > 0 ? 'color.text.subtle' : 'color.text.danger'}>
          {remaining === 0 ? 'All points assigned.' : remaining > 0 ? `${remaining} left to assign.` : `${Math.abs(remaining)} over the limit.`}
        </Text>
        <Button appearance="subtle" isDisabled={busy} onClick={() => setPoints(Object.fromEntries(ids.map((id, index) => [id, even[index]])))}>
          Reset to even split
        </Button>
      </Inline>

      {evidence.length ? (
        <Stack space="space.050">
          <Text weight="semibold">Which evidence most influenced your allocation? (optional)</Text>
          {evidence.slice(0, 12).map((item) => (
            <Checkbox
              key={item.id}
              label={`${item.direction === 'for' ? 'For' : 'Against'} ${byId[item.hypothesisId] ? byId[item.hypothesisId].label : '?'}: ${truncate(item.label, 110)}`}
              isChecked={influential.includes(item.id)}
              onChange={(event) => toggle(item.id, Boolean(event.target.checked))}
            />
          ))}
          {evidence.length > 12 ? <Text size="small" color="color.text.subtle">Only the first 12 items are listed here.</Text> : null}
        </Stack>
      ) : null}

      <Inline space="space.100">
        <Button appearance="primary" isDisabled={busy || remaining !== 0} onClick={submit}>
          {round.mySubmission ? 'Update my allocation' : 'Submit my allocation'}
        </Button>
        {remaining !== 0 ? (
          <Text size="small" color="color.text.subtle">
            The allocation has to total exactly {target} points.
          </Text>
        ) : null}
      </Inline>
    </Stack>
  );
}

function OpenRound({ round, view, busy, act }) {
  const joined = round.participantList.some((participant) => participant.accountId === view.me);
  return (
    <Stack space="space.200">
      <SectionMessage appearance="information" title={`Round ${round.number} is open`}>
        <Text size="small">
          Allocations are blind. Until the round closes, nobody sees another person’s points or the team’s distribution, and the round
          closes when every participant has submitted. You can change your allocation until then.
        </Text>
      </SectionMessage>

      <Card>
        <Inline space="space.150" alignBlock="center" shouldWrap>
          <Text weight="semibold">Participants</Text>
          <Text size="small" color="color.text.subtle">
            {round.submitted} of {round.participants} submitted
          </Text>
          {!joined && view.permissions.canEdit && !view.closure ? (
            <Button appearance="subtle" isDisabled={busy} onClick={() => act('joinRound', { roundId: round.id })}>
              Join round
            </Button>
          ) : null}
        </Inline>
        <ParticipantList round={round} />
      </Card>

      {view.permissions.canEdit && !view.closure ? (
        <Card>
          <Text weight="semibold">Your allocation</Text>
          <Text size="small" color="color.text.subtle">
            Give each hypothesis the credibility you would put on it if you had to bet. {view.limits.pointsPerParticipant} points in
            total.
          </Text>
          <AllocationForm key={round.id} round={round} view={view} busy={busy} act={act} />
        </Card>
      ) : (
        <Text color="color.text.subtle">You cannot submit an allocation on this issue.</Text>
      )}

      {round.submitted === 0 && view.permissions.canEdit && !view.closure ? (
        <Inline>
          <Button appearance="subtle" isDisabled={busy} onClick={() => act('cancelRound', { roundId: round.id })}>
            Cancel this round
          </Button>
        </Inline>
      ) : null}
    </Stack>
  );
}

function ClosedRound({ round, view }) {
  const byId = Object.fromEntries(view.hypotheses.map((hypothesis) => [hypothesis.id, hypothesis]));
  return (
    <Card>
      <Inline space="space.150" alignBlock="center" shouldWrap>
        <Text weight="semibold">Round {round.number}</Text>
        <Text size="small" color="color.text.subtle">
          Closed {dateTime(round.closedAt)}
        </Text>
        {round.participants < 2 ? <Lozenge appearance="warning">Single participant</Lozenge> : null}
      </Inline>
      <Distribution round={round} hypothesesById={byId} threshold={view.threshold} />
    </Card>
  );
}

function RoundHistory({ rounds }) {
  if (rounds.length < 2) return null;
  const head = {
    cells: [
      { key: 'round', content: 'Round' },
      { key: 'participants', content: 'Participants' },
      { key: 'entropy', content: 'Entropy' },
      { key: 'leader', content: 'Leader' },
      { key: 'closed', content: 'Closed' },
    ],
  };
  const rows = rounds
    .slice()
    .reverse()
    .map((round) => ({
      key: round.id,
      cells: [
        { key: 'round', content: `Round ${round.number}` },
        { key: 'participants', content: String(round.participants) },
        { key: 'entropy', content: fixed(round.result.entropy) },
        {
          key: 'leader',
          content: round.result.leaderId
            ? `${round.result.tiedLeaderIds.join(', ')} ${percent(round.result.concentration)}`
            : `Tie ${percent(round.result.concentration)}`,
        },
        { key: 'closed', content: dateTime(round.closedAt) },
      ],
    }));
  return (
    <Card>
      <Text weight="semibold">Earlier rounds</Text>
      <DynamicTable head={head} rows={rows} label="Closed rounds" />
    </Card>
  );
}

function ThresholdEditor({ view, busy, act }) {
  const [value, setValue] = useState(String(view.threshold));
  const locked = view.thresholdLocked || Boolean(view.closure) || !view.permissions.canEdit;
  const numeric = Number(value);
  const valid = Number.isFinite(numeric) && numeric >= view.limits.minThreshold && numeric <= view.limits.maxThreshold;
  return (
    <Card>
      <Text weight="semibold">Entropy threshold</Text>
      <Text size="small" color="color.text.subtle">
        The gate opens when entropy is below this value. It is a team setting and is fixed once the first round has been opened, so that
        it cannot be moved to make a round pass. The default ({view.limits.defaultThreshold}) is a product default, not a calibrated
        value.
      </Text>
      <Inline space="space.100" alignBlock="center">
        <Textfield
          type="number"
          min={view.limits.minThreshold}
          max={view.limits.maxThreshold}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          isDisabled={locked}
          width="small"
        />
        <Button
          appearance="subtle"
          isDisabled={locked || busy || !valid || numeric === view.threshold}
          onClick={() => act('setThreshold', { threshold: numeric })}
        >
          Save threshold
        </Button>
        {view.thresholdLocked ? (
          <Text size="small" color="color.text.subtle">
            Fixed after the first round.
          </Text>
        ) : null}
      </Inline>
    </Card>
  );
}

export function RoundTab({ view, busy, act }) {
  const openHypotheses = view.hypotheses.filter((hypothesis) => hypothesis.state === 'open').length;
  const canOpen = view.permissions.canEdit && !view.closure && openHypotheses >= view.limits.minHypothesesForRound;
  const latest = view.rounds.length ? view.rounds[view.rounds.length - 1] : null;

  return (
    <Stack space="space.200">
      {view.openRound ? (
        <OpenRound round={view.openRound} view={view} busy={busy} act={act} />
      ) : (
        <Card>
          <Text weight="semibold">No round is open</Text>
          <Text size="small" color="color.text.subtle">
            A round is a blind elicitation: each participant allocates {view.limits.pointsPerParticipant} points across the open
            hypotheses, and the round closes when everyone has submitted.
          </Text>
          {view.closure ? (
            <Text size="small" color="color.text.subtle">
              The investigation is closed. Reopen it to run another round.
            </Text>
          ) : (
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Button appearance="primary" isDisabled={busy || !canOpen} onClick={() => act('openRound', {})}>
                Open round {view.rounds.length + 1}
              </Button>
              {!canOpen && view.permissions.canEdit ? (
                <Text size="small" color="color.text.subtle">
                  {openHypotheses < view.limits.minHypothesesForRound
                    ? `At least ${view.limits.minHypothesesForRound} open hypotheses are needed; there ${openHypotheses === 1 ? 'is' : 'are'} ${openHypotheses}.`
                    : ''}
                </Text>
              ) : null}
            </Inline>
          )}
        </Card>
      )}

      {latest ? <ClosedRound round={latest} view={view} /> : null}
      <RoundHistory rounds={view.rounds} />
      <ThresholdEditor view={view} busy={busy} act={act} />
    </Stack>
  );
}

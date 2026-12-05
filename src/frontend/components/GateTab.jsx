import React, { useState } from 'react';
import { Button, Inline, Lozenge, RadioGroup, SectionMessage, Select, Stack, Text, TextArea } from '@forge/react';
import { Card, Person } from './Shared';
import { call } from '../api';
import { dateTime, fixed, optionValue, percent } from '../format';

function Checks({ gate }) {
  return (
    <Stack space="space.100">
      {gate.checks.map((check) => (
        <Stack key={check.id} space="space.025">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={check.passes ? 'success' : 'danger'}>{check.passes ? 'Pass' : 'Blocked'}</Lozenge>
            <Text weight="semibold">{check.label}</Text>
          </Inline>
          <Text size="small" color="color.text.subtle">
            {check.detail}
          </Text>
        </Stack>
      ))}
    </Stack>
  );
}

function ClosureForm({ view, busy, act }) {
  const gate = view.gate;
  const [decision, setDecision] = useState(gate.passes ? 'root_cause' : 'collapse_under_uncertainty');
  const [reasons, setReasons] = useState('');
  const canEdit = view.permissions.canEdit;
  const options = [
    { label: `Declare a root cause${gate.leaderLabel ? `: ${gate.leaderLabel}` : ''}`, value: 'root_cause', isDisabled: !gate.passes },
    { label: 'Record a collapse under uncertainty', value: 'collapse_under_uncertainty' },
  ];
  const collapseReady = reasons.trim().length >= view.limits.minCollapseReasonsLength;

  return (
    <Card>
      <Text weight="semibold">Record the closure decision</Text>
      <RadioGroup options={options} value={decision} onChange={(event) => setDecision(optionValue(event))} />
      <TextArea
        value={reasons}
        onChange={(event) => setReasons(event.target.value)}
        placeholder={
          decision === 'root_cause'
            ? 'Why is this the cause? (optional)'
            : 'Why is the team closing without a cause? What would settle it? (required)'
        }
        minimumRows={3}
        isDisabled={!canEdit}
      />
      <Inline space="space.100" shouldWrap>
        {decision === 'root_cause' ? (
          <Button
            appearance="primary"
            isDisabled={busy || !canEdit || !gate.passes}
            onClick={() => act('declareRootCause', { reasons })}
          >
            Declare root cause
          </Button>
        ) : (
          <Button appearance="primary" isDisabled={busy || !canEdit || !collapseReady} onClick={() => act('recordCollapse', { reasons })}>
            Record collapse under uncertainty
          </Button>
        )}
      </Inline>
      {decision === 'root_cause' && !gate.passes ? (
        <Text size="small" color="color.text.danger">
          The gate is not satisfied, so a root cause cannot be declared.
        </Text>
      ) : null}
      {decision === 'collapse_under_uncertainty' && !collapseReady ? (
        <Text size="small" color="color.text.subtle">
          The reasons have to be at least {view.limits.minCollapseReasonsLength} characters.
        </Text>
      ) : null}
    </Card>
  );
}

function ClosureSummary({ view, busy, act }) {
  const closure = view.closure;
  const snapshot = closure.snapshot || {};
  const isRootCause = closure.decision === 'root_cause';
  return (
    <Stack space="space.150">
      <SectionMessage appearance={isRootCause ? 'success' : 'warning'} title={isRootCause ? 'Root cause declared' : 'Collapse under uncertainty'}>
        <Stack space="space.050">
          <Text size="small">
            {isRootCause ? `The team declared ${view.gate.leaderLabel || 'the leading hypothesis'} as the root cause.` : 'The team closed the investigation without declaring a cause.'}
          </Text>
          {closure.reasons ? <Text size="small">Reasons: {closure.reasons}</Text> : null}
          <Text size="small" color="color.text.subtle">
            Decided {dateTime(closure.decidedAt)} · round {snapshot.roundNumber} · entropy {fixed(snapshot.entropy)} · threshold{' '}
            {fixed(snapshot.threshold)} · concentration {percent(snapshot.concentration)}
          </Text>
        </Stack>
      </SectionMessage>

      {!view.closureStatus.valid ? (
        <SectionMessage appearance="error" title="The closure decision no longer holds">
          <Stack space="space.050">
            {view.closureStatus.problems.map((problem) => (
              <Text key={problem} size="small">
                {problem}
              </Text>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}

      <Card>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtle">
            Decided by
          </Text>
          <Person accountId={closure.decidedBy} />
        </Inline>
        {view.permissions.canEdit ? (
          <Inline>
            <Button appearance="subtle" isDisabled={busy} onClick={() => act('reopen', { reason: 'Reopened from the panel.' })}>
              Reopen the investigation
            </Button>
          </Inline>
        ) : null}
      </Card>
    </Stack>
  );
}

function TransitionTester({ view, busy, act }) {
  const [transitions, setTransitions] = useState(null);
  const [transitionId, setTransitionId] = useState('');
  const [loadError, setLoadError] = useState(null);

  async function load() {
    setLoadError(null);
    const response = await call('listTransitions');
    if (response && response.ok) setTransitions(response.transitions);
    else setLoadError(response && response.error ? response.error.message : 'The transitions could not be loaded.');
  }

  const options = (transitions || []).map((transition) => ({
    value: transition.id,
    label: `${transition.name}${transition.to ? ` → ${transition.to.name}` : ''}`,
  }));

  return (
    <Card>
      <Text weight="semibold">Try a transition</Text>
      <Text size="small" color="color.text.subtle">
        The workflow validator runs on the transition it is attached to. Use this to see what happens: without a closure decision that
        still holds, Jira refuses the transition and shows the validator’s message.
      </Text>
      <Inline space="space.100" shouldWrap>
        <Button appearance="subtle" isDisabled={busy} onClick={load}>
          Load transitions
        </Button>
        {transitions ? (
          <Select
            inputId="gate-transition"
            options={options}
            value={options.find((option) => option.value === transitionId) || null}
            onChange={(option) => setTransitionId(optionValue(option))}
            placeholder={options.length ? 'Choose a transition' : 'No transitions are available'}
            isSearchable={false}
            isDisabled={options.length === 0}
          />
        ) : null}
        <Button appearance="primary" isDisabled={busy || !transitionId} onClick={() => act('transitionIssue', { transitionId })}>
          Run transition
        </Button>
      </Inline>
      {loadError ? (
        <Text size="small" color="color.text.danger">
          {loadError}
        </Text>
      ) : null}
      {transitions && options.length === 0 ? (
        <Text size="small" color="color.text.subtle">
          This issue has no available transitions for you.
        </Text>
      ) : null}
    </Card>
  );
}

export function GateTab({ view, busy, act }) {
  const gate = view.gate;
  return (
    <Stack space="space.200">
      <Card>
        <Inline space="space.150" alignBlock="center" shouldWrap>
          <Text weight="semibold">The gate</Text>
          <Lozenge appearance={gate.passes ? 'success' : 'danger'}>{gate.passes ? 'Open for a root cause' : 'Closed'}</Lozenge>
        </Inline>
        <Text size="small" color="color.text.subtle">
          A root cause can be declared only when every condition below holds. The gate records a process: it does not show that the
          root cause is correct.
        </Text>
        <Checks gate={gate} />
      </Card>

      {gate.warnings.map((warning) => (
        <SectionMessage key={warning} appearance="warning">
          <Text size="small">{warning}</Text>
        </SectionMessage>
      ))}

      {view.closure ? <ClosureSummary view={view} busy={busy} act={act} /> : <ClosureForm view={view} busy={busy} act={act} />}

      <TransitionTester view={view} busy={busy} act={act} />
    </Stack>
  );
}

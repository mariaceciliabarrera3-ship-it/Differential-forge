import React, { useState } from 'react';
import { Button, Inline, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, RadioGroup, Stack, Text, TextArea } from '@forge/react';
import { Card, FalsificationStatus, HypothesisState, Person } from './Shared';
import { percent, optionValue } from '../format';

const OUTCOME_OPTIONS = [
  { label: 'Supports it: the attempt did not refute the hypothesis', value: 'supports' },
  { label: 'Refutes it: the attempt contradicts the hypothesis', value: 'refutes' },
  { label: 'Inconclusive: the attempt did not settle it', value: 'inconclusive' },
];

function ResultModal({ hypothesis, busy, onClose, onSave }) {
  const [outcome, setOutcome] = useState(hypothesis.falsification.outcome || 'supports');
  const [note, setNote] = useState(hypothesis.falsification.note || '');
  return (
    <Modal onClose={onClose} width="medium">
      <ModalHeader>
        <ModalTitle>Record the falsification result for {hypothesis.label}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <Stack space="space.150">
          <Text size="small" color="color.text.subtle">
            Test: {hypothesis.falsification.test || 'No test was recorded.'}
          </Text>
          <Text weight="semibold">What did the attempt show?</Text>
          <RadioGroup options={OUTCOME_OPTIONS} value={outcome} onChange={(event) => setOutcome(optionValue(event))} />
          <Text weight="semibold">What was observed?</Text>
          <TextArea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="For example: pool raised from 50 to 200; p99 latency unchanged."
            minimumRows={3}
          />
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Inline space="space.100">
          <Button appearance="primary" isDisabled={busy} onClick={() => onSave(outcome, note)}>
            Save result
          </Button>
          <Button appearance="subtle" onClick={onClose}>
            Cancel
          </Button>
        </Inline>
      </ModalFooter>
    </Modal>
  );
}

function HypothesisCard({ hypothesis, view, busy, act, onAddEvidence }) {
  const [editingTest, setEditingTest] = useState(false);
  const [test, setTest] = useState(hypothesis.falsification.test || '');
  const [resultOpen, setResultOpen] = useState(false);

  const canEdit = view.permissions.canEdit && !view.closure;
  const roundOpen = Boolean(view.openRound);
  const latest = view.rounds.length ? view.rounds[view.rounds.length - 1] : null;
  const inLatest = latest && latest.hypothesisIds.includes(hypothesis.id);
  const share = inLatest ? latest.result.distribution[hypothesis.id] : null;
  const falsification = hypothesis.falsification;

  async function saveTest() {
    const response = await act('setFalsificationTest', { hypothesisId: hypothesis.id, test });
    if (response && response.ok) setEditingTest(false);
  }

  return (
    <Card testId={`hypothesis-${hypothesis.label}`}>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text weight="bold">{hypothesis.label}</Text>
        <HypothesisState state={hypothesis.state} />
        {share !== null ? <Text size="small">{percent(share)} of the team’s credibility in round {latest.number}</Text> : null}
      </Inline>
      <Text>{hypothesis.statement}</Text>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text size="small" color="color.text.subtle">
          Proposed by
        </Text>
        <Person accountId={hypothesis.authorId} />
        <Text size="small" color="color.text.subtle">
          · {hypothesis.evidence.for} for, {hypothesis.evidence.against} against
        </Text>
      </Inline>

      <Card tone="input">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text weight="semibold">Falsification test</Text>
          <FalsificationStatus falsification={falsification} />
        </Inline>
        {editingTest ? (
          <Stack space="space.100">
            <TextArea
              value={test}
              onChange={(event) => setTest(event.target.value)}
              placeholder="What would you observe if this hypothesis were false?"
              minimumRows={2}
            />
            <Inline space="space.100">
              <Button appearance="primary" isDisabled={busy || !test.trim()} onClick={saveTest}>
                Save test
              </Button>
              <Button
                appearance="subtle"
                onClick={() => {
                  setTest(falsification.test || '');
                  setEditingTest(false);
                }}
              >
                Cancel
              </Button>
            </Inline>
          </Stack>
        ) : (
          <Text size="small">{falsification.test || 'No test recorded yet. A hypothesis without a test cannot pass the gate.'}</Text>
        )}
        {falsification.note ? (
          <Text size="small" color="color.text.subtle">
            Observed: {falsification.note}
          </Text>
        ) : null}
        {canEdit ? (
          <Inline space="space.100" shouldWrap>
            {!editingTest ? (
              <Button appearance="subtle" isDisabled={busy} onClick={() => setEditingTest(true)}>
                {falsification.test ? 'Edit test' : 'Add test'}
              </Button>
            ) : null}
            {falsification.status === 'not_attempted' ? (
              <Button
                appearance="default"
                isDisabled={busy}
                onClick={() => act('recordFalsification', { hypothesisId: hypothesis.id, status: 'attempted' })}
              >
                Mark attempted
              </Button>
            ) : null}
            {falsification.status !== 'not_attempted' ? (
              <Button appearance="default" isDisabled={busy} onClick={() => setResultOpen(true)}>
                {falsification.status === 'result' ? 'Correct the result' : 'Record result'}
              </Button>
            ) : null}
            {hypothesis.state === 'open' ? (
              <Button
                appearance="subtle"
                isDisabled={busy || roundOpen}
                onClick={() => act('setHypothesisState', { hypothesisId: hypothesis.id, state: 'rejected' })}
              >
                Reject
              </Button>
            ) : null}
            {hypothesis.state === 'rejected' ? (
              <Button
                appearance="subtle"
                isDisabled={busy || roundOpen}
                onClick={() => act('setHypothesisState', { hypothesisId: hypothesis.id, state: 'open' })}
              >
                Reopen
              </Button>
            ) : null}
            <Button appearance="subtle" isDisabled={busy} onClick={() => onAddEvidence(hypothesis.id)}>
              Add evidence
            </Button>
          </Inline>
        ) : null}
      </Card>

      {resultOpen ? (
        <ResultModal
          hypothesis={hypothesis}
          busy={busy}
          onClose={() => setResultOpen(false)}
          onSave={async (outcome, note) => {
            const response = await act('recordFalsification', { hypothesisId: hypothesis.id, status: 'result', outcome, note });
            if (response && response.ok) setResultOpen(false);
          }}
        />
      ) : null}
    </Card>
  );
}

function AddHypothesis({ view, busy, act }) {
  const [statement, setStatement] = useState('');
  const [test, setTest] = useState('');
  const roundOpen = Boolean(view.openRound);
  const disabled = !view.permissions.canEdit || Boolean(view.closure) || roundOpen || view.hypotheses.length >= view.limits.maxHypotheses;

  async function add() {
    const response = await act('addHypothesis', { statement, falsificationTest: test });
    if (response && response.ok) {
      setStatement('');
      setTest('');
    }
  }

  return (
    <Card>
      <Text weight="semibold">Add a hypothesis</Text>
      <Text size="small" color="color.text.subtle">
        Write it as a falsifiable statement: something that could turn out to be wrong.
      </Text>
      <TextArea
        value={statement}
        onChange={(event) => setStatement(event.target.value)}
        placeholder="For example: the connection pool is exhausted after the configuration change."
        minimumRows={2}
        isDisabled={disabled}
      />
      <TextArea
        value={test}
        onChange={(event) => setTest(event.target.value)}
        placeholder="Falsification test (optional now, required before the gate): what would you observe if it were false?"
        minimumRows={2}
        isDisabled={disabled}
      />
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={disabled || busy || !statement.trim()} onClick={add}>
          Add hypothesis
        </Button>
        {roundOpen ? (
          <Text size="small" color="color.text.subtle">
            Close the open round first.
          </Text>
        ) : null}
      </Inline>
    </Card>
  );
}

export function HypothesesTab({ view, busy, act, onAddEvidence }) {
  return (
    <Stack space="space.200">
      {view.hypotheses.length === 0 ? (
        <Text color="color.text.subtle">No hypotheses yet. Add at least two to open a round.</Text>
      ) : null}
      {view.hypotheses.map((hypothesis) => (
        <HypothesisCard key={hypothesis.id} hypothesis={hypothesis} view={view} busy={busy} act={act} onAddEvidence={onAddEvidence} />
      ))}
      <AddHypothesis view={view} busy={busy} act={act} />
    </Stack>
  );
}

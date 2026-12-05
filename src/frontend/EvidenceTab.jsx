import React, { useEffect, useState } from 'react';
import { Button, DynamicTable, Inline, Link, Lozenge, RadioGroup, Select, Stack, Text, Textfield } from '@forge/react';
import { Card, Person } from './Shared';
import { call } from '../api';
import { dateTime, EVIDENCE_KIND_LABEL, optionValue, truncate } from '../format';

const DIRECTION_OPTIONS = [
  { label: 'For the hypothesis', value: 'for' },
  { label: 'Against the hypothesis', value: 'against' },
];

const KIND_OPTIONS = Object.entries(EVIDENCE_KIND_LABEL).map(([value, label]) => ({ value, label }));

function Reference({ value }) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value) || value.startsWith('/')) {
    return (
      <Link href={value} openNewTab>
        {truncate(value, 60)}
      </Link>
    );
  }
  return <Text size="small">{value}</Text>;
}

function AddEvidence({ view, busy, act, preselected }) {
  const [hypothesisId, setHypothesisId] = useState(preselected || '');
  const [direction, setDirection] = useState('for');
  const [kind, setKind] = useState('other');
  const [label, setLabel] = useState('');
  const [ref, setRef] = useState('');
  const [comments, setComments] = useState(null);
  const [commentId, setCommentId] = useState('');
  const [commentError, setCommentError] = useState(null);

  useEffect(() => {
    if (preselected) setHypothesisId(preselected);
  }, [preselected]);

  const options = view.hypotheses.map((hypothesis) => ({ value: hypothesis.id, label: `${hypothesis.label} — ${truncate(hypothesis.statement, 90)}` }));
  const selected = options.find((option) => option.value === hypothesisId) || null;
  const canAdd = view.permissions.canEdit && view.hypotheses.length > 0;

  async function loadComments() {
    setCommentError(null);
    const response = await call('listComments', { limit: 50 });
    if (response && response.ok) setComments(response.comments);
    else setCommentError(response && response.error ? response.error.message : 'The comments could not be loaded.');
  }

  function pickComment(value) {
    setCommentId(value);
    const comment = (comments || []).find((item) => item.id === value);
    if (comment) {
      setKind('comment');
      setLabel(truncate(comment.preview || 'Comment', view.limits.maxEvidenceLabelLength));
      setRef(comment.url);
    }
  }

  async function add() {
    const response = await act('addEvidence', { hypothesisId, direction, kind, label, ref });
    if (response && response.ok) {
      setLabel('');
      setRef('');
      setCommentId('');
    }
  }

  return (
    <Card>
      <Text weight="semibold">Add evidence</Text>
      <Text size="small" color="color.text.subtle">
        Record what you observed, for or against a hypothesis. Evidence can be added at any time, including after the closure.
      </Text>
      <Select
        inputId="evidence-hypothesis"
        options={options}
        value={selected}
        onChange={(option) => setHypothesisId(optionValue(option))}
        placeholder="Hypothesis"
        isSearchable={false}
        isDisabled={!canAdd}
      />
      <RadioGroup options={DIRECTION_OPTIONS} value={direction} onChange={(event) => setDirection(optionValue(event))} />
      <Select
        inputId="evidence-kind"
        options={KIND_OPTIONS}
        value={KIND_OPTIONS.find((option) => option.value === kind) || null}
        onChange={(option) => setKind(optionValue(option))}
        isSearchable={false}
        isDisabled={!canAdd}
      />
      <Textfield
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        placeholder="What was observed?"
        isDisabled={!canAdd}
      />
      <Textfield
        value={ref}
        onChange={(event) => setRef(event.target.value)}
        placeholder="Reference: link, commit, deployment (optional)"
        isDisabled={!canAdd}
      />
      <Inline space="space.100" shouldWrap>
        <Button appearance="primary" isDisabled={busy || !canAdd || !hypothesisId || !label.trim()} onClick={add}>
          Add evidence
        </Button>
        <Button appearance="subtle" isDisabled={!canAdd || busy} onClick={loadComments}>
          Fill from a comment
        </Button>
      </Inline>
      {commentError ? (
        <Text size="small" color="color.text.danger">
          {commentError}
        </Text>
      ) : null}
      {comments ? (
        <Select
          inputId="evidence-comment"
          options={comments.map((comment) => ({ value: comment.id, label: `${truncate(comment.preview || '(no text)', 90)} — ${dateTime(comment.created)}` }))}
          value={comments.map((comment) => ({ value: comment.id, label: truncate(comment.preview || '(no text)', 90) })).find((option) => option.value === commentId) || null}
          onChange={(option) => pickComment(optionValue(option))}
          placeholder={comments.length ? 'Choose a comment' : 'This issue has no comments'}
          isSearchable={false}
          isDisabled={comments.length === 0}
        />
      ) : null}
    </Card>
  );
}

function EvidenceTable({ view, busy, act }) {
  const byId = Object.fromEntries(view.hypotheses.map((hypothesis) => [hypothesis.id, hypothesis]));
  const head = {
    cells: [
      { key: 'hypothesis', content: 'Hypothesis' },
      { key: 'direction', content: 'Direction' },
      { key: 'evidence', content: 'Evidence' },
      { key: 'kind', content: 'Kind' },
      { key: 'by', content: 'Added by' },
      { key: 'when', content: 'Added' },
      { key: 'actions', content: '' },
    ],
  };
  const rows = view.evidence
    .slice()
    .reverse()
    .map((item) => ({
      key: item.id,
      cells: [
        { key: 'hypothesis', content: byId[item.hypothesisId] ? byId[item.hypothesisId].label : '?' },
        {
          key: 'direction',
          content: <Lozenge appearance={item.direction === 'for' ? 'success' : 'danger'}>{item.direction === 'for' ? 'For' : 'Against'}</Lozenge>,
        },
        {
          key: 'evidence',
          content: (
            <Stack space="space.025">
              <Text size="small">{item.label}</Text>
              <Reference value={item.ref} />
            </Stack>
          ),
        },
        { key: 'kind', content: EVIDENCE_KIND_LABEL[item.kind] || item.kind },
        { key: 'by', content: <Person accountId={item.addedBy} /> },
        { key: 'when', content: dateTime(item.addedAt) },
        {
          key: 'actions',
          content:
            item.addedBy === view.me && !view.closure ? (
              <Button appearance="subtle" isDisabled={busy} onClick={() => act('removeEvidence', { evidenceId: item.id })}>
                Remove
              </Button>
            ) : null,
        },
      ],
    }));
  return <DynamicTable head={head} rows={rows} label="Evidence" emptyView={<Text>No evidence recorded yet.</Text>} />;
}

export function EvidenceTab({ view, busy, act, preselected }) {
  return (
    <Stack space="space.200">
      <AddEvidence view={view} busy={busy} act={act} preselected={preselected} />
      <Card>
        <Text weight="semibold">Evidence × hypothesis</Text>
        <EvidenceTable view={view} busy={busy} act={act} />
      </Card>
    </Stack>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { DynamicTable, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { call } from './api';
import { Card } from './components/Shared';
import { durationHours, fixed, percent } from './format';

function Metric({ label, value, note }) {
  return (
    <Inline space="space.100" alignBlock="baseline" shouldWrap>
      <Text size="small" color="color.text.subtle">
        {label}
      </Text>
      <Text weight="bold">{value}</Text>
      {note ? (
        <Text size="small" color="color.text.subtlest">
          {note}
        </Text>
      ) : null}
    </Inline>
  );
}

function ProjectPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const response = await call('getProjectMetrics');
    if (response && response.ok) {
      setData(response);
      setError(null);
    } else {
      setError(response && response.error ? response.error.message : 'The metrics could not be loaded.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) return <Spinner size="medium" label="Loading the project metrics" />;
  if (!data) {
    return (
      <SectionMessage appearance="error" title="The metrics could not be loaded">
        <Text size="small">{error}</Text>
      </SectionMessage>
    );
  }

  const { metrics, project } = data;
  const me = metrics.me;
  const head = {
    cells: [
      { key: 'issue', content: 'Issue' },
      { key: 'status', content: 'Status' },
      { key: 'rounds', content: 'Rounds' },
      { key: 'entropy', content: 'Entropy' },
      { key: 'closure', content: 'Closure' },
      { key: 'first', content: 'First hypothesis' },
      { key: 'time', content: 'Time to closure' },
    ],
  };
  const rows = metrics.recent.map((row) => ({
    key: row.issueKey || row.updatedAt,
    cells: [
      { key: 'issue', content: row.issueKey || '—' },
      { key: 'status', content: row.demo ? 'Demo' : row.status === 'closed' ? 'Closed' : 'Open' },
      { key: 'rounds', content: String(row.rounds) },
      { key: 'entropy', content: fixed(row.entropy) },
      { key: 'closure', content: row.closure === 'root_cause' ? 'Root cause' : row.closure === 'collapse_under_uncertainty' ? 'Collapse' : '—' },
      {
        key: 'first',
        content: row.firstLeaderWasCause === null ? '—' : row.firstLeaderWasCause ? 'Was the cause' : 'Was not the cause',
      },
      { key: 'time', content: durationHours(row.hoursToClosure) },
    ],
  }));

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading as="h2" size="medium">
            Differential
          </Heading>
          <Lozenge appearance="default">{project.key || project.id}</Lozenge>
        </Inline>
        <Text size="small" color="color.text.subtle">
          What the team’s investigations look like over time. Demo investigations are listed but left out of the rates.
        </Text>
      </Stack>

      {error ? (
        <SectionMessage appearance="error">
          <Text size="small">{error}</Text>
        </SectionMessage>
      ) : null}

      <Card>
        <Text weight="semibold">Team</Text>
        <Metric label="Investigations" value={String(metrics.investigations)} note={`${metrics.open} open, ${metrics.closed} closed`} />
        <Metric
          label="Anchoring rate"
          value={percent(metrics.anchoring.rate)}
          note={`first hypothesis was the cause in ${metrics.anchoring.firstLeaderWasCause} of ${metrics.anchoring.eligible} investigations with a declared cause`}
        />
        <Metric label="Median time to closure" value={durationHours(metrics.timeToClosureHours.median)} note={`${metrics.timeToClosureHours.count} investigations`} />
        <Metric label="Collapse under uncertainty" value={percent(metrics.collapseRate)} note={`${metrics.collapses} of ${metrics.rootCauses + metrics.collapses} closures`} />
        <Metric label="Mean rounds per investigation" value={fixed(metrics.roundsPerInvestigation.mean, 1)} note={`${metrics.roundsPerInvestigation.count} with a closed round`} />
        <Text size="small" color="color.text.subtlest">
          The anchoring rate is a description of what the team did, not a measure of the quality of its investigations. A high rate
          means the first hypothesis usually survived; it does not say whether it was right.
        </Text>
      </Card>

      <Card>
        <Text weight="semibold">Your calibration</Text>
        <Text size="small" color="color.text.subtle">
          Only you see these numbers. Individual allocations are never shown to the rest of the team.
        </Text>
        <Metric label="Investigations you took part in" value={String(me.investigations)} />
        <Metric
          label="Your first-round credibility on the eventual cause"
          value={percent(me.firstRoundShareOnCause)}
          note={`${me.withDeclaredCause} investigations with a declared cause`}
        />
        <Metric label="Your last-round credibility on the eventual cause" value={percent(me.lastRoundShareOnCause)} />
        <Metric label="Your first-round top hypothesis was the cause" value={percent(me.firstRoundTopWasCause.rate)} note={`${me.firstRoundTopWasCause.count} of ${me.firstRoundTopWasCause.eligible}`} />
        <Metric label="Mean change between your first and last round" value={percent(me.meanMove)} note={`${me.withMove} investigations with two or more rounds`} />
        {me.investigations === 0 ? (
          <Text size="small" color="color.text.subtle">
            You have not submitted an allocation in a closed round of this project yet.
          </Text>
        ) : null}
      </Card>

      <Card>
        <Text weight="semibold">Recent investigations</Text>
        <DynamicTable head={head} rows={rows} label="Recent investigations" emptyView={<Text>No investigations yet.</Text>} />
      </Card>

      <SectionMessage appearance="information">
        <Text size="small">
          These figures come from an index that is updated whenever an investigation changes, and reads may lag by a few seconds. At
          most {metrics.scannedCap} investigations are scanned ({metrics.scanned} found).
        </Text>
      </SectionMessage>
    </Stack>
  );
}

ForgeReconciler.render(<ProjectPage />);

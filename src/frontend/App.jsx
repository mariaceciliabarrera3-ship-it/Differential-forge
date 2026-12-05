import React, { useCallback, useEffect, useState } from 'react';
import { Button, EmptyState, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text } from '@forge/react';
import { call } from './api';
import { HypothesesTab } from './components/HypothesesTab';
import { RoundTab } from './components/RoundTab';
import { EvidenceTab } from './components/EvidenceTab';
import { GateTab } from './components/GateTab';
import { TraceTab } from './components/TraceTab';
import { fixed, plural } from './format';

const TAB_HYPOTHESES = 0;
const TAB_EVIDENCE = 2;

function statusOf(view) {
  if (view.closure) {
    return view.closure.decision === 'root_cause'
      ? { label: 'Root cause declared', appearance: 'success' }
      : { label: 'Collapse under uncertainty', appearance: 'warning' };
  }
  if (view.openRound) return { label: `Round ${view.openRound.number} open`, appearance: 'inprogress' };
  return { label: 'Open', appearance: 'default' };
}

function summaryOf(view) {
  const parts = [`${view.hypotheses.length} ${plural(view.hypotheses.length, 'hypothesis', 'hypotheses')}`];
  parts.push(`${view.rounds.length} closed ${plural(view.rounds.length, 'round')}`);
  if (view.rounds.length) {
    const latest = view.rounds[view.rounds.length - 1];
    parts.push(`entropy ${fixed(latest.result.entropy)} (threshold ${fixed(view.threshold)})`);
  }
  parts.push(`gate ${view.gate.passes ? 'open' : 'closed'}`);
  return parts.join(' · ');
}

export function App() {
  const [view, setView] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [tab, setTab] = useState(TAB_HYPOTHESES);
  const [preselected, setPreselected] = useState('');

  const apply = useCallback((response) => {
    if (response && response.view) setView(response.view);
    if (response && response.ok) {
      setError(null);
      return true;
    }
    setError(response && response.error ? response.error : { message: 'The app did not answer.' });
    return false;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    apply(await call('getView'));
    setLoading(false);
  }, [apply]);

  useEffect(() => {
    load();
  }, [load]);

  const act = useCallback(
    async (action, payload, successMessage) => {
      setBusy(true);
      setNotice(null);
      const response = await call(action, payload);
      const ok = apply(response);
      if (ok && successMessage) setNotice(successMessage);
      setBusy(false);
      return response;
    },
    [apply],
  );

  if (loading && !view) return <Spinner size="medium" label="Loading the investigation" />;
  if (!view) {
    return (
      <SectionMessage appearance="error" title="The investigation could not be loaded">
        <Text size="small">{error ? error.message : 'Try reloading the panel.'}</Text>
      </SectionMessage>
    );
  }

  if (!view.exists) {
    return (
      <Stack space="space.200">
        <EmptyState
          header="Start a Differential investigation"
          description="Record competing hypotheses, elicit the team’s credibility blindly, and make the closure conditional on an attempted falsification."
          primaryAction={
            <Button appearance="primary" isDisabled={busy || !view.permissions.canEdit} onClick={() => act('bootstrap', {})}>
              Start the investigation
            </Button>
          }
          secondaryAction={
            <Button isDisabled={busy || !view.permissions.canEdit} onClick={() => act('seedDemo', {})}>
              Load demo data
            </Button>
          }
        />
        {error ? (
          <SectionMessage appearance="error" title="That did not work">
            <Text size="small">{error.message}</Text>
          </SectionMessage>
        ) : null}
      </Stack>
    );
  }

  const status = statusOf(view);
  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading as="h2" size="medium">
            Differential
          </Heading>
          <Lozenge appearance={status.appearance}>{status.label}</Lozenge>
          {view.demo ? <Lozenge appearance="discovery">Demo data</Lozenge> : null}
        </Inline>
        <Text size="small" color="color.text.subtle">
          {summaryOf(view)}
        </Text>
      </Stack>

      {view.demo ? (
        <SectionMessage appearance="information" title="This investigation uses demo data">
          <Stack space="space.050">
            <Text size="small">
              The values are illustrative. Remove the demo data before using this issue for a real investigation.
            </Text>
            <Inline>
              <Button appearance="subtle" isDisabled={busy || !view.permissions.canEdit} onClick={() => act('removeDemo', {})}>
                Remove demo data
              </Button>
            </Inline>
          </Stack>
        </SectionMessage>
      ) : null}

      {error ? (
        <SectionMessage appearance="error" title="That did not work">
          <Text size="small">{error.message}</Text>
        </SectionMessage>
      ) : null}
      {notice ? (
        <SectionMessage appearance="success">
          <Text size="small">{notice}</Text>
        </SectionMessage>
      ) : null}

      <Tabs
        selected={tab}
        onChange={(index) => setTab(index)}
        id="differential-tabs"
      >
        <TabList>
          <Tab>Hypotheses</Tab>
          <Tab>Round</Tab>
          <Tab>Evidence</Tab>
          <Tab>Gate</Tab>
          <Tab>Trace</Tab>
        </TabList>
        <TabPanel>
          <HypothesesTab
            view={view}
            busy={busy}
            act={act}
            onAddEvidence={(hypothesisId) => {
              setPreselected(hypothesisId);
              setTab(TAB_EVIDENCE);
            }}
          />
        </TabPanel>
        <TabPanel>
          <RoundTab view={view} busy={busy} act={act} />
        </TabPanel>
        <TabPanel>
          <EvidenceTab view={view} busy={busy} act={act} preselected={preselected} />
        </TabPanel>
        <TabPanel>
          <GateTab view={view} busy={busy} act={act} />
        </TabPanel>
        <TabPanel>
          <TraceTab view={view} busy={busy} act={act} />
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

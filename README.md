# Differential

A Forge app for Jira that keeps a team's **distribution of credibility** visible during an investigation, and makes the closure conditional on an attempted falsification.

Differential does not guess the cause. It records what the team believes, how much, and what it did to try to prove itself wrong. It is deterministic: there is no language model anywhere in the app.

- **Issue panel** (UI Kit): hypothesis board, blind allocation of 100 points per investigator, evidence for and against, a falsification test per hypothesis, the gate, and the credibility trace.
- **Workflow validator**: blocks the transition that declares the root cause until a closure decision is recorded and still holds.
- **Project page** (UI Kit): anchoring rate, time to closure, collapse rate, and your own calibration.

## The problem

Investigations converge early. A first plausible explanation appears, the team looks for evidence that confirms it, and a root cause is declared with high confidence. In simulated interviews with 34 experienced investigators, confirmation bias appeared in about 30% of interviews and anchoring was common ([Thallapureddy et al., 2023](https://doi.org/10.1016/j.jsr.2023.07.012)). That is a signal from a small simulated study, not a measurement of what happens in every team.

Templates and "5 Whys" document the conclusion after it is reached. AI copilots rank likely causes, which can reinforce the anchoring if the top-ranked cause is adopted without testing.

## How it works

1. **Hypotheses.** Each hypothesis is a falsable statement with an author and a test: *what would you observe if this were false?*
2. **A round.** Each investigator allocates 100 points across the open hypotheses. Allocations are independent and blind: until the round closes, nobody sees another person's points or the team's distribution, and the audit log does not record the points either. The round closes when every participant has submitted.
3. **The aggregate.** When the round closes, the app shows the team's distribution, its Shannon entropy (0 = everything on one hypothesis, 1 = evenly spread), the concentration on the leading hypothesis, and the range of the individual shares without saying who held what.
4. **Evidence.** Comments, commits, deployments and links are recorded as evidence for or against a hypothesis. Investigators can mark the evidence that most influenced their allocation.
5. **The gate.** A root cause can be declared only when all of these hold:
   - a round has been closed and no round is open;
   - there is a single leading hypothesis, and it has not been rejected;
   - the leading hypothesis has a falsification test, the attempt was recorded, and the result does not refute it (an inconclusive result opens the gate with a warning);
   - entropy is below the team's threshold.

   Otherwise the team can record a **collapse under uncertainty** with reasons. Either decision is a closure decision.
6. **The trace.** The postmortem gets how the distribution moved, which evidence the investigators marked as influential, whether the first hypothesis turned out to be the cause, and how long it took.

The gate is a record of a process. It does not show that a root cause is correct, and the app does not claim that it does. Entropy here is an operational measure of how spread out the recorded allocation is, not a measure of the team's real uncertainty.

## Quick start

Requirements: Node.js 20 or later, the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/), and a Jira Cloud site with a **company-managed** project (the workflow validator is not available in team-managed projects).

```bash
npm install
forge register          # writes the app id into manifest.yml
forge deploy
forge install           # choose the site and the project
```

Then, in Jira:

1. Open an issue and start an investigation from the **Differential** panel, or load the demo data.
2. Add the **Differential gate** validator to the transition that declares the root cause (Project settings → Workflows → edit the transition → Validators → Add → Forge validator).

To run it locally while developing: `forge tunnel` and `forge deploy --environment development`.

### Trying it without a second account

**Load demo data** creates the checkout-latency example from the product brief with three fictional participants. The values are illustrative; the investigation is marked as demo data and can be removed with one click. From there you can declare the root cause, publish the trace as a comment, and run a transition to see the validator let it through. Before the closure decision, the same transition is refused with the validator's message.

## Project layout

```
manifest.yml                 modules, functions, resources, scopes
src/
  index.js                   resolver definitions and the validator entry point
  config.js                  product constants
  validator.js               workflow validator
  core/                      pure domain logic, no I/O
    state.js                 the investigation: hypotheses, rounds, evidence, closure
    math.js                  points validation, entropy, concentration, aggregation
    gate.js                  the gate and the closure status
    trace.js                 the credibility trace (Markdown and ADF)
    view.js                  what a person is allowed to see
    summary.js               the read-only mirror for the issue property
    metrics.js               project metrics and personal calibration
    demo.js                  the demo investigation
  storage/store.js           app storage, with a short lock per issue
  jira/client.js             the Jira REST calls the app needs
  services/                  connects the domain to storage and Jira
  frontend/                  UI Kit interface (issue panel and project page)
tests/                       node:test suites, no test framework
docs/VALIDATION.md           how to test whether this is worth using
```

The domain functions are pure: they take a state and return a new one. The view is built in one place (`core/view.js`), which is what keeps blindness a property of the code rather than of the interface: while a round is open, the result, the per-hypothesis range and other people's points are not in the payload that leaves the backend.

## Data and privacy

- The investigation is stored in the app's own storage, isolated per installation, under `investigation:<issueId>`. A compact index document under `investigation-meta:<issueId>` feeds the project page.
- A read-only summary is mirrored into the issue property `differential.summary`. It contains no individual allocation. The validator falls back to it if app storage cannot be reached.
- No allocation is attributed to a person other than its author. After a round closes, the panel shows the aggregate and, per hypothesis, the range of the shares and how many participants gave it more than zero. A configuration flag (`REVEAL_INDIVIDUAL_ALLOCATIONS` in `src/config.js`, off by default) would attribute allocations once a round is closed; it is off.
- The project page shows team metrics and, for the person who asks, their own calibration, computed from their own allocations in the 50 most recent investigations of the project.
- Comments are read only to fill in an evidence entry; the app stores the preview you choose and a link to the comment.
- App storage is deleted 28 days after the app is uninstalled. Removing an issue does not remove its investigation; there is no automatic cleanup in this version.

## Scopes

| Scope | Why |
|---|---|
| `read:jira-work` | read the issue, the workflow validator's input, and the mirrored property |
| `write:jira-work` | set the mirrored issue property, add the trace as a comment, run a transition from the panel |
| `storage:app` | store investigations |

Requests made on behalf of a person go through `asUser()`, so Jira enforces that person's permissions. The validator runs as the app.

## Tests

```bash
npm test
```

95 tests run on plain Node.js (`node --test`), with no test framework. They cover the allocation maths, the state machine, the gate and its validator, the trace, the storage protocol under contention and rate limits, the service layer end to end against an in-memory storage and a fake Jira, the metrics, and static checks of the manifest and the interface. Five development dependencies (`ajv`, `ajv-formats`, `yaml`, `@babel/parser`, `@forge/manifest`) are used only by the static checks: the manifest is validated against the schema shipped with `@forge/manifest`, and the interface is parsed with `@babel/parser`.

Not covered: the app has not been run against a live Forge runtime in this repository's history. The interface is checked statically (it parses, uses UI Kit components only, and every resolver function it calls exists); its behaviour in Jira needs a deployment.

## Design decisions and limits

- **The threshold is not calibrated.** The default (0.75) is a product default. It is fixed once the first round has been opened, so that it cannot be moved to make a round pass. See `docs/VALIDATION.md`.
- **A single participant can close a round.** The round then carries a warning, and the gate still opens. A team of one is a real case; the record shows what it was.
- **Falsification results are self-reported.** The app records that an attempt happened and what it showed. It cannot verify the attempt.
- **The validator fails closed.** If neither storage nor the mirrored property can be read, the transition is blocked with a message that says so.
- **The project page is eventually consistent.** It reads an index that is updated on every change and may lag by a few seconds; at most 1,000 investigations are scanned.
- **Not in this version:** export to Confluence, integration with commits and deployments, a Rovo agent, templates per incident type, and cleanup of investigations for deleted issues.

## Relationship to MPEC-U

The design borrows three ideas from the Modelo Probabilístico de Expectativa Contextual (MPEC-U): a distribution over states, an entropy that suggests when a system has converged, and collapse towards a dominant state. Here they are operational: the distribution is the team's allocation of credibility, the entropy is Shannon's entropy of that allocation, and the collapse is a declared root cause. None of the model's dynamics are implemented, and the entropy is not the model's H.

## License

MIT. See `LICENSE`.

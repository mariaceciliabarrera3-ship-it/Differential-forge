# Validation plan

The app is built; whether it is worth using is not established. This plan says how to find out, without the app, so that the result does not depend on the tool being right.

## What is uncertain

| Known | Uncertain |
|---|---|
| Premature convergence is documented in investigation research | How often the first hypothesis is wrong in real teams |
| No product in the searched scope keeps a team credibility distribution with a closure criterion | Whether teams accept blind elicitation and a gate |
| The mechanism is deterministic and needs no AI model | Whether the record has value in an audit or a review |
| Other projects build hypothesis boards with evidence | Whether the difference is large enough to justify a purchase |

## Pilot: a spreadsheet in 10 to 15 real incidents

Run the mechanism by hand for 10 to 15 incidents or deviations, with the team that normally investigates them. Do not change the team's process beyond the steps below.

For each incident, record:

1. The hypotheses, each with its author and a falsification test written before any evidence is gathered.
2. The first round: each investigator allocates 100 points across the hypotheses, independently, without seeing the others' numbers. Write them on separate rows of the sheet; do not show the totals until everyone has submitted.
3. The aggregate after the round: the share per hypothesis, the entropy, the concentration on the leader.
4. The evidence for and against each hypothesis as it arrives, and the falsification attempts with their results.
5. Later rounds, if the team runs them.
6. The closure: a root cause, or a collapse under uncertainty with reasons.
7. Whether the first-round leader turned out to be the cause, and the time from the first round to the closure decision.

### What to measure

- **Anchoring rate**: in how many investigations was the first-round leader the declared cause?
- **Time to closure**: hours from the first round to the closure decision.
- **Collapse rate**: how often did the team close without a cause?
- **Friction**: how long did the elicitation take, and did the team skip steps?

### Decision rule

- If the first hypothesis was wrong in **more than 30%** of the investigations, the recommendation to keep the mechanism stands.
- If it was wrong in **less than 15%**, the problem is not acute for this team and the gate is not worth its friction.
- Between 15% and 30%, the result is inconclusive; look at the interviews before deciding.

These thresholds are decisions, not measurements. They were set before the pilot so that the result cannot be read to fit a preference.

## Interviews: 5 quality or reliability leaders

Ask about the last investigation they led or reviewed:

1. Was there a moment when the team held two explanations with different levels of support?
2. Does any record of that moment exist?
3. What would an auditor or a reviewer ask for that the current record does not contain?
4. What would make a gate on the closure decision unacceptable?
5. Who would pay for this, and out of which budget?

## Calibrating the entropy threshold

The default threshold of 0.75 is a product default. To calibrate it for a team, use the pilot data: take the entropy of the round that preceded each closure decision, and choose the value that separates the investigations where the first hypothesis was wrong from those where it was not. If no value separates them, the threshold is not doing the work and the falsification requirement carries the gate on its own.

## What would falsify the approach

- Teams stop using the panel after two or three investigations.
- Investigators report that they allocate points to satisfy the gate rather than to record what they believe.
- The anchoring rate in the pilot is below 15%.
- The trace is never read in a postmortem or a review.

Any of these is a reason to stop, not a reason to adjust the threshold.

# AnonLimit frontend design

The interface is an original AnonLimit design built with the [Hallmark](https://github.com/nutlope/hallmark) design skill on its Cobalt theme: cool near-white paper ruled with hairlines, Familjen Grotesk heads over a body face cut from IBM Plex Sans, JetBrains Mono for machine values, keycap buttons and one cobalt signal. Every face is self-hosted, so the page makes no request to a third party while it demonstrates a privacy protocol.

## Design intent

The page has two jobs. It first shows what an evaluation run looks like, then hands the visitor a working lab where every claim can be checked against live backend evidence. Protocol state stays explicit and testable; the design never decorates a fact it cannot show.

Five principles guide the interface:

1. **Show the run before explaining it.** The hero draws the guided run as traffic: each presentation leaves the holder wallet as loose glyphs and resolves at the verifier line. Steps the visitor has completed run dense; pending ones stay faint.
2. **One signal.** Cobalt marks the next required action, the current step and focus. Nothing else competes with it.
3. **Keep authority visible.** Browser-local slots explain holder state; the evidence band separately reports the verifier and the independent Action Simulator.
4. **Say what happened.** Status text names acceptance, uncertainty, retry, receipt recovery, final failure and rejection. Each tone also has its own icon, so colour never carries meaning alone.
5. **State the boundary.** The assumptions section and the footer keep the simulated-cryptography limitation in the primary experience.

## Page structure

| Region             | Purpose                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| Bar                | The wordmark, anchors to the Demo Lab, Evidence and Assumptions, and the project note.              |
| Hero               | The headline, one sentence, the guided run's first action, and the run drawn as a live field.       |
| Three checks       | Bounded use, safe retry and privacy evidence, as a numbered list.                                   |
| Lab                | The guide (next action, nine steps, the keys) beside the holder wallet (the pass and its state).    |
| Evidence band      | Automatic analysis, the overall verdict, measured counts, claims, the trace, records and the audit. |
| Boundary and close | What the demo does and does not claim, then the per-pass issuance statement on graphite.            |

`apps/web/src/main.tsx` renders the page and owns all state; `features/landing/run-field.tsx` draws the hero field; `features/demo-lab/panels.tsx` and `insights-panel.tsx` render the evidence; `features/demo-lab/icons.tsx` is the one icon set. Styles live in `apps/web/src/styles/`: `tokens.css` (the theme and the shared scale), `base.css` (element defaults), `site.css` (the page) and `lab.css` (the lab and the evidence, at app scale).

## Visual foundations

All colour and type go through the tokens in [`tokens.css`](../apps/web/src/styles/tokens.css), written in OKLCH.

| Role                    | Token                                                 | Use                                                                 |
| ----------------------- | ----------------------------------------------------- | ------------------------------------------------------------------- |
| Paper and its steps     | `--color-paper`, `--color-paper-2`, `-3`              | The page, the evidence band, spent pass slots.                      |
| Ink                     | `--color-ink`, `--color-ink-2`, `--color-muted`       | Heads, body and labels.                                             |
| Hairlines               | `--color-rule`, `--color-rule-2`                      | Every edge and row division.                                        |
| Cobalt                  | `--color-accent` and its wash, edge and ink           | The next action, the current step, focus, completed run rows.       |
| Graphite                | `--color-graphite` and its ink and muted              | The protocol state line, the trace, the footer.                     |
| Field glyphs            | `--color-glyph-1` to `-4`, `--color-accent-deep`      | The hero field's density ramp.                                      |
| Success, caution, error | `--color-success`, `--color-caution`, `--color-error` | Check results and protocol tones, always beside a word and an icon. |

Type: Familjen Grotesk 500 and 600 for heads, labels and buttons; AnonLimit Text (IBM Plex Sans, subset and renamed as its licence asks of a modified version) 400 and 500 for body copy; JetBrains Mono for digests, references, receipts and protocol states. Labels are sentence case and untracked. Machine values the protocol writes in capitals (`OUTCOME_UNKNOWN`, `UNLINKABLE`, the protocol state line) stay as written and are set in mono at 16px or larger.

Inside the lab and the evidence the type scale steps at 1.2 from a 16px body; the section heads stay at page scale. Panels are cut on two opposite corners where the browser supports `corner-shape`, with an 8px radius elsewhere.

## Components and interaction

- **Keys:** buttons are keycaps with a real bottom edge that lift 1px on hover and sink on press. Exactly one key is cobalt at any moment: the action the guide names next.
- **Hero field:** a canvas of 8 by 16 cells, redrawn at 30 frames a second while visible, paused off screen and drawn once under reduced motion. The labelled rows beside it are real text in an ordered list.
- **Next action and steps:** the callout and the nine-step grid tell an evaluator what to press and why a later key is disabled.
- **Pass:** three keycap slots that sink and take a check as they are spent. The text beside them always states the count.
- **Protocol state:** a graphite line in mono with one tone icon; it is the canonical interaction status that the browser tests read.
- **Evidence:** a ruled report on the tinted band. Only the trace keeps a surface, on graphite, because it is machine output.
- **Status results:** an icon and a word (`Pass`, `Fail`, `Needs next step`, `Not run yet`); the overall verdict shows the backend's own value.

Keys disable when their action would conflict with the wallet state. An unresolved request blocks a new slot until the exact request is retried, and the fourth-use key enables only after all three local slots are spent. Demo-only keys disappear when demo mode is off.

## Responsive behavior

The interface supports a 320px minimum viewport with no page-level horizontal overflow. Under 60rem the hero, the lab and the evidence become one column; under 40rem the bar wraps its links onto a second line, the steps use two columns, and the record and audit tables restack each row as labelled lines so no column hides off-screen. The browser rehearsal checks a 390 by 844 viewport for overflow.

## Accessibility

Preserve these behaviors when changing the frontend:

- semantic landmarks, one heading level at a time, ordered steps, real tables with headers, buttons and links;
- the "Skip to demo controls" link;
- a 2px cobalt focus outline on every interactive element, shown instantly;
- keyboard activation of the whole guided run;
- `aria-live` updates for the next action, operation, insights and loading state, and a single `role="status"` region for the API connection;
- a word and an icon beside every state colour;
- disabled states that follow the protocol state machine; and
- reduced motion: no key travel, no spinner rotation, and a still field.

Run `pnpm test:e2e` after changes to layout, control names, focus behavior, status copy or responsive rules.

## Privacy-aware presentation

Frontend polish cannot weaken the protocol boundary. Keep credentials, opaque proofs, raw nullifiers, hidden slots and exact retry bodies inside the browser wallet. Do not expose them in rendered evidence, URLs, analytics, logs, screenshots or test attachments. Never present local slot counts as server truth; the evidence API and the independent Action Simulator supply the authoritative result. Fonts and icons ship with the app so the page reaches no third party.

## Extending the design

Reuse the tokens, the keys, the panel and the icon set before adding a visual primitive. The Hallmark stamp at the top of `site.css` and `lab.css` records the theme, the decisions and every copy change the redesign made; keep it accurate, and run Hallmark's `sloplint` against the running app after a visible change. Before submitting, verify the desktop and narrow layouts, keyboard focus order, reduced motion, loading and failure states, long receipt or digest strings, and the complete guided scenario in the [getting-started guide](getting-started.md).

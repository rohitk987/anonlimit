import type { EvidenceReport, ProtocolEvent } from "@anonlimit/contracts";
import { CheckIcon, CrossIcon, RetryIcon, StatusIcon } from "./icons.js";

interface EvidencePanelsProps {
  readonly evidence: EvidenceReport | null;
  readonly events: readonly ProtocolEvent[];
  readonly streamState: string;
}

const eventCopy: Record<ProtocolEvent["event"], string> = {
  CREDENTIAL_ISSUED: "Credential issued to wallet",
  PRESENTATION_RECEIVED: "Presentation received",
  PROOF_ACCEPTED: "Proof accepted",
  USE_ACCEPTED: "Use atomically reserved",
  ACTION_DISPATCH_STARTED: "Action dispatched",
  EXTERNAL_ACTION_COMMITTED: "External action committed",
  RECEIPT_STORED: "Receipt stored",
  ACK_DROPPED: "Acknowledgement intentionally dropped",
  RETRY_MATCHED: "Retry matched prior operation",
  CACHED_RECEIPT_RETURNED: "Cached receipt returned",
  NULLIFIER_CONFLICT: "Conflicting replay rejected",
  OVER_LIMIT_REJECTED: "Over-limit proof rejected",
  PRIVACY_AUDIT_COMPLETED: "Privacy audit completed",
  RETRY_IN_PROGRESS: "Retry is still processing",
  RETRY_RESOLVED: "Retry resolved",
  PRESENTATION_REJECTED: "Presentation rejected",
  USE_FAILED_FINAL: "Action failed finally",
  DEMO_RESET: "Demo run reset",
};

const statusCopy: Record<string, { readonly label: string; readonly title: string }> = {
  PASS: { label: "Pass", title: "This measured guarantee passed." },
  FAIL: { label: "Fail", title: "This measured guarantee failed." },
  INCOMPLETE: {
    label: "Needs next step",
    title: "Complete the next guided step before treating this as a result.",
  },
  NOT_RUN: { label: "Not run yet", title: "This guarantee has not been tested yet." },
};

function Status({ value }: { readonly value: string }) {
  const copy = statusCopy[value] ?? { label: value, title: value };
  return (
    <span className={`status status-${value.toLowerCase()}`} title={copy.title}>
      <StatusIcon value={value} />
      {copy.label}
    </span>
  );
}

function Metric({
  id,
  label,
  value,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: number | null;
}) {
  return (
    <div className="metric">
      <dt>{label}</dt>
      <dd data-testid={id}>{value === null ? "Not measured" : value}</dd>
    </div>
  );
}

export function EvidencePanels({ evidence, events, streamState }: EvidencePanelsProps) {
  if (!evidence) {
    return (
      <div className="evidence-panels">
        <section className="panel loading-panel" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <div>
            <p className="loading-panel__title">Loading backend evidence</p>
            <p className="muted">{streamState}</p>
          </div>
        </section>
        <AssumptionsPanel />
      </div>
    );
  }
  const checks = Object.entries(evidence.checks) as [
    keyof EvidenceReport["checks"],
    { status: string },
  ][];
  const checkLabel = (key: string) =>
    key
      .replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)
      .replace(/^./, (letter) => letter.toUpperCase());
  const lane = (event: ProtocolEvent["event"]) =>
    event === "CREDENTIAL_ISSUED"
      ? "issuer"
      : event === "EXTERNAL_ACTION_COMMITTED" || event === "ACTION_DISPATCH_STARTED"
        ? "action"
        : event === "PRESENTATION_RECEIVED" ||
            event === "PROOF_ACCEPTED" ||
            event === "USE_ACCEPTED" ||
            event === "OVER_LIMIT_REJECTED" ||
            event === "PRESENTATION_REJECTED"
          ? "verifier"
          : "wallet";
  return (
    <div className="evidence-panels">
      <section className="evidence-claims" aria-labelledby="evidence-title">
        <div className="evidence-claims__head">
          <div>
            <h2 id="evidence-title">Verify the three claims.</h2>
            <p className="evidence-claims__source">
              Live counts from verifier storage and the independent action service.{" "}
              <span className="stream-state">{streamState}</span>
            </p>
          </div>
          <div className="overall">
            <p className="overall__label">Overall</p>
            <strong
              className="overall__value"
              data-status={evidence.overall}
              data-testid="evidence-overall"
            >
              <StatusIcon value={evidence.overall} />
              {evidence.overall}
            </strong>
          </div>
        </div>
        <dl className="metrics">
          <Metric
            id="metric-committedUses"
            label="Accepted views"
            value={evidence.counts.committedUses}
          />
          <Metric
            id="metric-externalActions"
            label="Committed actions"
            value={evidence.counts.externalActions}
          />
          <Metric
            id="metric-retryUsageDelta"
            label="Extra views on retry"
            value={evidence.counts.retryUsageDelta}
          />
          <Metric
            id="metric-retryActionDelta"
            label="Extra actions on retry"
            value={evidence.counts.retryActionDelta}
          />
          <Metric
            id="metric-failedAttemptUses"
            label="Views from rejected attempts"
            value={evidence.counts.failedAttemptUses}
          />
          <Metric
            id="metric-storedHolderIdentities"
            label="Holder identities stored"
            value={evidence.counts.storedHolderIdentities}
          />
        </dl>
        <ul className="proof-claims" aria-label="Measured evaluation claims">
          <li>
            <h3>Bound</h3>
            <p className="proof-claims__figure">
              {evidence.counts.committedUses === null
                ? "Not measured"
                : `${evidence.counts.committedUses} of ${evidence.declaredLimit}`}
            </p>
            <p>Accepted views must stop at the declared limit.</p>
            <Status value={evidence.checks.boundedUse.status} />
          </li>
          <li>
            <h3>Retry cost</h3>
            <p className="proof-claims__figure">
              {evidence.counts.retryUsageDelta === null
                ? "Not measured"
                : `${evidence.counts.retryUsageDelta} extra`}
            </p>
            <p>The same request must add zero uses and actions.</p>
            <Status value={evidence.checks.retryIdempotency.status} />
          </li>
          <li>
            <h3>Fourth view</h3>
            <p className="proof-claims__figure">
              {evidence.checks.overLimitRejected.status === "PASS" ? "Blocked" : "Pending"}
            </p>
            <p>The boundary probe must leave the ledger unchanged.</p>
            <Status value={evidence.checks.overLimitRejected.status} />
          </li>
          <li>
            <h3>Identity storage</h3>
            <p className="proof-claims__figure">
              {evidence.counts.storedHolderIdentities ?? "Not measured"}
            </p>
            <p>The verifier should retain no holder identity.</p>
            <Status value={evidence.checks.noStableIdentity.status} />
          </li>
          <li>
            <h3>Linkability</h3>
            <p className="proof-claims__figure">
              {evidence.linkability.status === "PASS" ? "Unlinkable" : "Pending"}
            </p>
            <p>Distinct views must not share a stable identity.</p>
            <Status value={evidence.checks.distinctUseUnlinkability.status} />
          </li>
        </ul>
      </section>
      <div className="evidence-grid">
        <section
          className="panel panel--graphite protocol-trace"
          data-testid="protocol-trace"
          aria-labelledby="trace-title"
        >
          <div className="panel__head">
            <h3 id="trace-title">A safe protocol trace</h3>
            <p className="panel__count">{events.length} verified events</p>
          </div>
          <p className="lanes">
            <span>Issuer</span>
            <span>Holder wallet</span>
            <span>Verifier</span>
            <span>Action service</span>
          </p>
          <ol className="trace-list">
            {events.length === 0 ? (
              <li className="trace-list__empty">No events in this run yet.</li>
            ) : (
              events.slice(-18).map((event) => (
                <li
                  key={event.sequence}
                  className="trace-event"
                  data-lane={lane(event.event)}
                  data-kind={
                    event.event.includes("REJECT") || event.event === "NULLIFIER_CONFLICT"
                      ? "refused"
                      : event.event.includes("RETRY")
                        ? "retry"
                        : "done"
                  }
                >
                  <span className="trace-event__sequence">
                    {String(event.sequence).padStart(2, "0")}
                  </span>
                  {event.event.includes("REJECT") || event.event === "NULLIFIER_CONFLICT" ? (
                    <CrossIcon />
                  ) : event.event.includes("RETRY") ? (
                    <RetryIcon />
                  ) : (
                    <CheckIcon />
                  )}
                  <span className="trace-event__name">{eventCopy[event.event]}</span>
                  <span className="trace-event__deltas">
                    <span>{event.usageDelta ? `+${event.usageDelta} use` : "No use delta"}</span>
                    <span>
                      {event.actionDelta ? `+${event.actionDelta} action` : "No action delta"}
                    </span>
                  </span>
                </li>
              ))
            )}
          </ol>
        </section>
        <section className="panel evidence-table" aria-labelledby="table-title">
          <div className="panel__head">
            <h3 id="table-title">What the verifier retained</h3>
            <p className="panel__count">
              Run <code>{evidence.demoRunId.slice(0, 8)}</code>
            </p>
          </div>
          <p className="panel__lede">
            These are the safe records used to enforce one-time acceptance and recover a retry. They
            contain per-use references, not a holder ID or a credential-wide identity.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Use reference</th>
                  <th scope="col">Intent digest</th>
                  <th scope="col">State</th>
                  <th scope="col">Receipt</th>
                  <th scope="col">Action key</th>
                </tr>
              </thead>
              <tbody>
                {evidence.uses.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="table-empty">
                      No accepted uses yet.
                    </td>
                  </tr>
                ) : (
                  evidence.uses.map((use) => (
                    <tr key={use.maskedUseRef}>
                      <td data-label="Use reference">
                        <code>{use.maskedUseRef}</code>
                      </td>
                      <td data-label="Intent digest">
                        <code>{use.intentDigest.slice(0, 15)}…</code>
                      </td>
                      <td data-label="State">
                        <code>{use.status}</code>
                      </td>
                      <td data-label="Receipt">
                        {use.receiptId ? <code>{use.receiptId.slice(0, 8)}…</code> : "None"}
                      </td>
                      <td data-label="Action key">
                        <code>{use.actionKey.slice(0, 18)}…</code>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
        <section className="panel linkability-panel" aria-labelledby="linkability-title">
          <div className="panel__head">
            <h3 id="linkability-title">Which views can be linked?</h3>
            <Status value={evidence.linkability.status} />
          </div>
          {evidence.linkability.pairs.length === 0 ? (
            <p className="panel__lede">
              Complete the scenario, then run the audit. Different valid views should be{" "}
              <code>UNLINKABLE</code>; the exact retry should be recognized as <code>SAME_USE</code>
              .
            </p>
          ) : (
            <div className="table-wrap">
              <table className="matrix">
                <caption className="visually-hidden">Linkability comparison matrix</caption>
                <thead>
                  <tr>
                    <th scope="col">Comparison</th>
                    <th scope="col">Expected</th>
                    <th scope="col">Observed</th>
                  </tr>
                </thead>
                <tbody>
                  {evidence.linkability.pairs.map((pair, index) => (
                    <tr key={`${pair.leftUseRef}-${pair.rightUseRef}-${index}`}>
                      <td data-label="Comparison">
                        <code>{pair.leftUseRef.slice(-6)}</code> and{" "}
                        <code>{pair.rightUseRef.slice(-6)}</code>
                      </td>
                      <td data-label="Expected">
                        <code>{pair.expected}</code>
                      </td>
                      <td data-label="Observed">
                        <span className="matrix__observed">
                          <Status value={pair.result === pair.expected ? "PASS" : "FAIL"} />
                          <code>{pair.result}</code>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="panel invariant-panel" aria-labelledby="invariant-title">
          <div className="panel__head">
            <h3 id="invariant-title">Guarantees measured by the backend</h3>
            <p className="panel__count">Limit {evidence.declaredLimit}</p>
          </div>
          <ul className="check-list">
            {checks.map(([key, result]) => (
              <li key={key}>
                <span>{checkLabel(key)}</span>
                <Status value={result.status} />
              </li>
            ))}
          </ul>
        </section>
      </div>
      <AssumptionsPanel />
    </div>
  );
}

function AssumptionsPanel() {
  return (
    <section
      className="assumptions"
      id="assumptions"
      data-testid="assumptions"
      aria-labelledby="assumption-title"
    >
      <div className="assumptions__head">
        <h2 id="assumption-title">What this demo does, and does not, claim.</h2>
        <p className="assumptions__badge">RSA partially blind signatures</p>
      </div>
      <p className="assumptions__body">
        Each pass is three tokens the issuer signs blind, so it cannot recognize a token when it is
        spent, and each token is a fresh key, so two uses share nothing to link. The demo does not
        stop someone from obtaining another pass, and its keys and code are not audited for
        production.
      </p>
      <ul className="assumptions__list">
        <li>The issuer signs three tokens per pass</li>
        <li>Blind signing keeps uses unlinkable</li>
        <li>Browser wallet is holder-only</li>
        <li>Server stores safe evidence only</li>
      </ul>
    </section>
  );
}

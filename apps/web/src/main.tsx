import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { parseClientEnv } from "@anonlimit/config/client";
import { healthResponseSchema } from "@anonlimit/contracts/health";
import { ApiResponseError, createApiClient, createInsightsClient } from "./lib/api-client.js";
import { EvidencePanels } from "./features/demo-lab/panels.js";
import { useEvidence } from "./features/demo-lab/use-evidence.js";
import { InsightsPanel } from "./features/demo-lab/insights-panel.js";
import { useInsights } from "./features/demo-lab/use-insights.js";
import {
  armNextWalletDropAck,
  auditWalletUses,
  issueWalletCredential,
  loadWallet,
  performWalletUse,
  resetWalletDemo,
  retryLastWalletUse,
  resumePendingWalletUse,
  WalletOutcomeUnknownError,
  type WalletSnapshot,
} from "./features/wallet/wallet-service.js";
import { RunField, type RunFieldRow } from "./features/landing/run-field.js";
import {
  AlertIcon,
  CheckIcon,
  CrossIcon,
  PendingIcon,
  RetryIcon,
} from "./features/demo-lab/icons.js";
import "./styles/site.css";
import "./styles/lab.css";

const config = parseClientEnv(import.meta.env);

function App() {
  const client = useMemo(() => createApiClient(config.apiBaseUrl), []);
  const insightsClient = useMemo(() => createInsightsClient(config.apiBaseUrl), []);
  const [snapshot, setSnapshot] = useState<WalletSnapshot>({ credential: null, operation: null });
  const [connection, setConnection] = useState("Checking connection");
  const [message, setMessage] = useState("Issue a pass to begin.");
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [boundaryRejected, setBoundaryRejected] = useState(false);
  const [invalidatedInsightsRun, setInvalidatedInsightsRun] = useState<string | null>(null);
  const { evidence, events, streamState } = useEvidence(client, config.demoMode, refreshKey);
  const insights = useInsights(
    insightsClient,
    config.demoMode &&
      !busy &&
      streamState === "Live · verified API evidence" &&
      evidence?.demoRunId !== invalidatedInsightsRun,
    evidence?.demoRunId ?? null,
    refreshKey
  );

  useEffect(() => {
    let active = true;
    void loadWallet()
      .then(async (wallet) => {
        if (!active) return;
        setSnapshot(wallet);
        if (wallet.operation?.state === "OUTCOME_UNKNOWN") {
          setMessage(
            wallet.operation.dropAckArmed
              ? "Acknowledgement dropped. Retry the exact stored request safely."
              : "The response was lost. Retry the exact stored request safely."
          );
        } else if (wallet.operation?.state === "PENDING" && wallet.operation.useId) {
          setMessage("Recovered a pending operation. Completing it…");
          const resumed = await resumePendingWalletUse(client);
          if (active) {
            setSnapshot(resumed);
            setMessage(
              resumed.operation?.state === "SUCCEEDED"
                ? "Pending action completed."
                : resumed.operation?.state === "FAILED"
                  ? "The accepted action failed finally; its slot is retired."
                  : resumed.operation?.state === "OUTCOME_UNKNOWN"
                    ? "The delayed result is unknown. Retry the exact stored request safely."
                    : "Operation pending."
            );
          }
        } else if (wallet.operation?.state === "PENDING") {
          setMessage("A stored operation needs an exact retry.");
        } else if (wallet.credential) {
          setMessage(
            wallet.operation?.state === "SUCCEEDED"
              ? "External action committed."
              : "Pass ready in this browser wallet."
          );
        }
      })
      .catch(() => {
        if (active) setMessage("Browser wallet unavailable.");
      });
    void fetch(config.apiBaseUrl + "/health/ready", { credentials: "omit" })
      .then(async (response) => {
        const health = healthResponseSchema.parse(await response.json());
        if (!response.ok || health.status !== "ok") throw new Error("API_UNAVAILABLE");
        if (active) setConnection("API and database connected");
      })
      .catch(() => {
        if (active) setConnection("API unavailable. Check local services.");
      });
    return () => {
      active = false;
    };
  }, [client]);

  async function issue() {
    setBusy(true);
    setMessage("Requesting an anonymous pass…");
    try {
      const next = await issueWalletCredential(client);
      setSnapshot(next);
      setMessage("Pass ready in this browser wallet.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Issuance failed.");
    } finally {
      setBusy(false);
    }
  }

  async function resetDemo() {
    setBusy(true);
    setMessage("Resetting the demo run and local wallet…");
    try {
      const next = await resetWalletDemo(client);
      setSnapshot(next);
      setBoundaryRejected(false);
      setInvalidatedInsightsRun(evidence?.demoRunId ?? null);
      setRefreshKey((value) => value + 1);
      setMessage("Demo run reset. This browser wallet is clear; issue a new pass.");
    } catch {
      setMessage("Reset failed. The local wallet was kept.");
    } finally {
      setBusy(false);
    }
  }

  async function armDropAck() {
    setBusy(true);
    setMessage("Arming one acknowledgement drop…");
    try {
      const next = await armNextWalletDropAck(client);
      setSnapshot(next);
      setMessage("Fault armed for the next stored operation.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Fault control failed.");
    } finally {
      setBusy(false);
    }
  }

  async function useNext() {
    setBusy(true);
    setMessage("Creating a private presentation…");
    try {
      const next = await performWalletUse(client);
      setSnapshot(next);
      setMessage(
        next.operation?.state === "SUCCEEDED"
          ? "External action committed."
          : "Use accepted; waiting for receipt…"
      );
    } catch (error) {
      const retained = await loadWallet();
      setSnapshot(retained);
      setMessage(
        error instanceof WalletOutcomeUnknownError
          ? retained.operation?.dropAckArmed
            ? "Acknowledgement dropped. Outcome unknown; the same request is safe to retry."
            : "Response lost. Outcome unknown; the same request is safe to retry."
          : error instanceof Error
            ? error.message
            : "Use failed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function probeBoundary() {
    setBusy(true);
    setBoundaryRejected(false);
    setMessage("Presenting a token the issuer marked beyond the bound…");
    try {
      await client.attemptFourthUse();
      setMessage("Boundary check failed: the verifier did not reject the probe.");
    } catch (error) {
      if (
        error instanceof ApiResponseError &&
        error.status === 422 &&
        error.code === "PRESENTATION_REJECTED"
      ) {
        setBoundaryRejected(true);
        setMessage("Fourth-use probe rejected. Inspect the backend evidence for unchanged counts.");
      } else {
        setMessage("Boundary probe unavailable. Retry when the services are connected.");
      }
    } finally {
      setBusy(false);
      setRefreshKey((value) => value + 1);
    }
  }

  async function runAudit() {
    setBusy(true);
    setMessage("Auditing accepted presentations against the issuer’s public key…");
    try {
      const audit = await auditWalletUses(client);
      setMessage(
        audit.status === "PASS"
          ? "Pairwise audit passed. The invariant panel combines it with backend evidence."
          : `Audit ${audit.status}. Inspect the evidence and retry when the scenario is complete.`
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Audit unavailable. Please retry.");
    } finally {
      setBusy(false);
      setRefreshKey((value) => value + 1);
    }
  }

  async function retryLast() {
    setBusy(true);
    setMessage("Retrying the exact stored request…");
    try {
      const next = await retryLastWalletUse(client, (progress) => {
        setSnapshot(progress);
        setMessage(
          progress.operation?.retryResult?.code === "RETRY_IN_PROGRESS"
            ? "Retry matched the accepted use; its action is still pending."
            : "The stored request reached the verifier; its action is pending."
        );
      });
      setSnapshot(next);
      setMessage(
        next.operation?.state === "SUCCEEDED"
          ? next.operation.retryResult?.replayed
            ? "Retry matched. Original receipt recovered with zero extra use or action."
            : "The stored request was accepted once and its receipt was recovered."
          : next.operation?.state === "FAILED"
            ? "The accepted use reached a final action failure; its slot is retired."
            : "Retry matched the pending use."
      );
    } catch (error) {
      setMessage(
        error instanceof WalletOutcomeUnknownError
          ? "Acknowledgement is still uncertain. The stored request remains safe to retry."
          : error instanceof Error
            ? error.message
            : "Retry failed."
      );
      setSnapshot(await loadWallet());
    } finally {
      setBusy(false);
    }
  }

  const credential = snapshot.credential;
  const operation = snapshot.operation;
  const remaining = credential ? credential.policy.maxUses - credential.nextSlot : 0;
  const receipt = operation?.result?.status === "SUCCEEDED" ? operation.result.receipt : null;
  const unresolved = operation?.state === "PENDING" || operation?.state === "OUTCOME_UNKNOWN";
  const faultArmed = Boolean(credential?.preparedOperationId);
  const staleWallet = Boolean(
    credential && evidence && credential.demoRunId !== evidence.demoRunId
  );
  const controlsDisabled = busy || staleWallet;
  const tone = boundaryRejected
    ? "rejection"
    : operation?.state === "OUTCOME_UNKNOWN"
      ? "unknown"
      : operation?.retryResult?.replayed
        ? "retry"
        : operation?.state === "SUCCEEDED"
          ? "acceptance"
          : "neutral";
  const protocolState = boundaryRejected
    ? "FOURTH USE REJECTED · NO ACCEPTANCE"
    : operation?.state === "OUTCOME_UNKNOWN"
      ? operation.dropAckArmed
        ? "ACKNOWLEDGEMENT DROPPED · OUTCOME UNKNOWN"
        : "RESPONSE LOST · OUTCOME UNKNOWN"
      : operation?.retryResult?.replayed && operation.state === "SUCCEEDED"
        ? "RETRY MATCHED · RECEIPT RECOVERED"
        : operation?.retryResult && operation.state === "SUCCEEDED"
          ? "STORED REQUEST ACCEPTED · RECEIPT STORED"
          : operation?.state === "FAILED" && operation.result?.status === "FAILED_FINAL"
            ? "ACTION FAILED · SLOT RETIRED"
            : operation?.state === "FAILED"
              ? "REQUEST REJECTED · SLOT RETAINED"
              : faultArmed
                ? "FAULT ARMED · NEXT ACKNOWLEDGEMENT"
                : operation?.state === "PENDING"
                  ? "NEW ACCEPTANCE · PENDING"
                  : operation?.state === "SUCCEEDED"
                    ? "NEW ACCEPTANCE · RECEIPT STORED"
                    : "READY";

  const completedUses =
    evidence?.counts.committedUses ?? (credential ? credential.policy.maxUses - remaining : 0);
  const cleanRun = evidence
    ? evidence.counts.committedUses === 0 && evidence.counts.externalActions === 0
    : !credential;
  const retryProved =
    evidence?.checks.retryIdempotency.status === "PASS" ||
    Boolean(operation?.retryResult?.replayed);
  const boundaryProved = boundaryRejected || evidence?.checks.overLimitRejected.status === "PASS";
  const auditProved = evidence?.linkability.status === "PASS";
  const skippedRecovery = Boolean(
    credential && evidence && completedUses >= 2 && !retryProved && !unresolved
  );

  type GuideAction = "reset" | "issue" | "use" | "fault" | "retry" | "boundary" | "audit" | "done";
  const nextAction: {
    readonly action: GuideAction;
    readonly step: number;
    readonly title: string;
    readonly detail: string;
  } = staleWallet
    ? {
        action: "reset",
        step: 1,
        title: "Reset this evaluation",
        detail:
          "This wallet belongs to an older run. Reset first so the records and the browser pass agree.",
      }
    : skippedRecovery
      ? {
          action: "reset",
          step: 1,
          title: "Restart the guided path",
          detail:
            "The second view was used without the lost-response step. Reset to collect the retry proof.",
        }
      : !cleanRun && !credential
        ? {
            action: "reset",
            step: 1,
            title: "Reset this evaluation",
            detail: "Clear the previous run so the evaluator can see a clean 0-use starting point.",
          }
        : !credential
          ? {
              action: "issue",
              step: 2,
              title: "Issue a 3-view anonymous pass",
              detail:
                "The pass stays in this browser wallet. The verifier does not receive a holder identity.",
            }
          : unresolved
            ? {
                action: "retry",
                step: 6,
                title: "Retry the same request",
                detail:
                  "The response is uncertain. Retry the stored bytes; this must add 0 views and 0 actions.",
              }
            : completedUses === 0
              ? {
                  action: "use",
                  step: 3,
                  title: "View article 1 of 3",
                  detail: "Use the first hidden slot and wait for its stable action receipt.",
                }
              : completedUses === 1 && !retryProved && !faultArmed
                ? {
                    action: "fault",
                    step: 4,
                    title: "Simulate a lost response",
                    detail:
                      "Arm the test fault before the second view so the recovery behavior is visible.",
                  }
                : completedUses === 1 && !retryProved
                  ? {
                      action: "use",
                      step: 5,
                      title: "View article 2 of 3",
                      detail:
                        "The server will commit this view, then the acknowledgement will be hidden.",
                    }
                  : completedUses < 3
                    ? {
                        action: "use",
                        step: 7,
                        title: "View article 3 of 3",
                        detail:
                          "Use the final allowed slot. The local wallet should then show 0 of 3 remaining.",
                      }
                    : !boundaryProved
                      ? {
                          action: "boundary",
                          step: 8,
                          title: "Prove the fourth view is blocked",
                          detail:
                            "The verifier should reject this controlled probe with no new use or action.",
                        }
                      : !auditProved
                        ? {
                            action: "audit",
                            step: 9,
                            title: "Run the privacy audit",
                            detail:
                              "Confirm separate views are UNLINKABLE while the exact retry is SAME_USE.",
                          }
                        : {
                            action: "done",
                            step: 9,
                            title: "Evaluation complete",
                            detail:
                              "Three views, one safe retry, a blocked fourth view, and the privacy audit are all recorded.",
                          };

  const evaluationSteps = [
    {
      number: 1,
      title: "Reset",
      detail: "Start at zero",
      complete: !staleWallet && (cleanRun || Boolean(credential)) && !skippedRecovery,
    },
    { number: 2, title: "Issue pass", detail: "Get 3 slots", complete: Boolean(credential) },
    { number: 3, title: "View 1", detail: "Accept once", complete: completedUses >= 1 },
    {
      number: 4,
      title: "Lose response",
      detail: "Arm the fault",
      complete: faultArmed || retryProved,
    },
    { number: 5, title: "View 2", detail: "Commit the action", complete: completedUses >= 2 },
    { number: 6, title: "Retry safely", detail: "Add zero twice", complete: retryProved },
    { number: 7, title: "View 3", detail: "Exhaust the pass", complete: completedUses >= 3 },
    { number: 8, title: "Block view 4", detail: "Reject with no delta", complete: boundaryProved },
    { number: 9, title: "Audit", detail: "Show the proof", complete: auditProved },
  ];

  const plainResult = boundaryRejected
    ? {
        title: "The fourth view was blocked.",
        detail: "The verifier rejected the probe without adding a use, action, or receipt.",
      }
    : operation?.state === "OUTCOME_UNKNOWN"
      ? {
          title: "The view was committed, but its response was hidden.",
          detail: "Retry the same request. It cannot spend another view or create another action.",
        }
      : operation?.retryResult?.replayed
        ? {
            title: "The original result was recovered.",
            detail: "This exact retry added 0 uses and 0 actions; the original receipt is stable.",
          }
        : operation?.state === "SUCCEEDED"
          ? {
              title: "The view was accepted and the action committed.",
              detail: "One hidden slot produced one stable external action receipt.",
            }
          : {
              title: "Ready for the guided evaluation.",
              detail: "Follow the highlighted next action, then read the backend evidence below.",
            };

  const runRows = (
    [
      [3, "accepted"],
      [5, "lost"],
      [6, "retry"],
      [7, "accepted"],
      [8, "refused"],
    ] as const
  ).flatMap(([number, runTone]): RunFieldRow[] => {
    const step = evaluationSteps[number - 1];
    return step
      ? [{ use: step.title, outcome: step.detail, tone: runTone, done: step.complete }]
      : [];
  });
  const keyClass = (action: GuideAction) =>
    nextAction.action === action ? "key key--primary" : "key";
  const connectionState =
    connection === "API and database connected"
      ? "connected"
      : connection.startsWith("API unavailable")
        ? "unavailable"
        : "checking";

  return (
    <div className="page" id="overview">
      <a className="skip-link" href="#controls">
        Skip to demo controls
      </a>
      <header className="site-header">
        <nav className="site-nav container" aria-label="Main navigation">
          <a className="brand" href="#overview" aria-label="AnonLimit home">
            <svg className="brand__mark" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 17 9 6h6l5 11M7 12h10" stroke="currentColor" strokeWidth="1.8" />
              <circle cx="12" cy="18" r="1.5" fill="currentColor" />
            </svg>
            AnonLimit
          </a>
          <ul className="site-nav__links">
            <li>
              <a href="#demo">Demo Lab</a>
            </li>
            <li>
              <a href="#evidence">Evidence</a>
            </li>
            <li>
              <a href="#assumptions">Assumptions</a>
            </li>
          </ul>
          <p className="site-nav__note">An open protocol experiment</p>
        </nav>
      </header>
      <main>
        <section className="hero" aria-labelledby="hero-title">
          <div className="container hero__grid">
            <div className="hero__copy">
              <h1 id="hero-title">
                Three views.
                <br />
                No account.
              </h1>
              <p className="lead">
                One anonymous pass, three views, a lost response recovered, the fourth refused.
              </p>
              <div className="hero__actions">
                <a className="key key--primary" href="#controls">
                  Start the guided run
                </a>
                <a className="text-link" href="#assumptions">
                  Read the boundary
                </a>
              </div>
            </div>
            <RunField rows={runRows} />
          </div>
        </section>
        <section className="claims" aria-labelledby="claims-title">
          <div className="container claims__grid">
            <h2 id="claims-title">One pass. Three checks.</h2>
            <ol className="claims__list">
              <li>
                <h3>Bounded use</h3>
                <p>Views 1, 2, and 3 succeed.</p>
              </li>
              <li>
                <h3>Safe retry</h3>
                <p>A lost response costs nothing extra.</p>
              </li>
              <li>
                <h3>Privacy evidence</h3>
                <p>Distinct views stay unlinkable.</p>
              </li>
            </ol>
          </div>
        </section>
        <section className="lab" id="demo" aria-labelledby="demo-title">
          <div className="container">
            <div className="lab__head">
              <h2 id="demo-title">Try it. Retry it. See the proof.</h2>
              <p
                className="connection"
                role="status"
                data-testid="connection"
                data-state={connectionState}
              >
                {connectionState === "connected" ? (
                  <CheckIcon />
                ) : connectionState === "unavailable" ? (
                  <CrossIcon />
                ) : (
                  <PendingIcon />
                )}
                {connection}
              </p>
            </div>
            <div className="desk lab__grid">
              <section className="panel guide" id="controls" aria-labelledby="guide-title">
                <h3 id="guide-title">Follow the proof, one step at a time.</h3>
                <p className="panel__lede">
                  The highlighted action is the next required step. Every result below comes from
                  the backend or the supplied privacy audit.
                </p>
                <div className="next-action" data-testid="next-action" aria-live="polite">
                  <p className="next-action__title">
                    {nextAction.action === "done" ? nextAction.title : `Next: ${nextAction.title}`}
                  </p>
                  <p>{nextAction.detail}</p>
                </div>
                <ol className="steps" aria-label="Evaluation sequence">
                  {evaluationSteps.map((step) => {
                    const state = step.complete
                      ? "complete"
                      : nextAction.step === step.number
                        ? "current"
                        : "upcoming";
                    return (
                      <li
                        key={step.number}
                        data-state={state}
                        aria-current={state === "current" ? "step" : undefined}
                      >
                        <span className="steps__mark">
                          {step.complete ? <CheckIcon /> : step.number}
                        </span>
                        <span className="steps__text">
                          <strong>{step.title}</strong>
                          <small>{step.detail}</small>
                        </span>
                      </li>
                    );
                  })}
                </ol>
                {staleWallet ? (
                  <p className="guide__alert" role="alert">
                    This wallet belongs to an earlier demo run. Reset to start a consistent
                    scenario.
                  </p>
                ) : null}
                <div className="controls">
                  <div className="control" data-next={nextAction.action === "issue"}>
                    <button
                      className={keyClass("issue")}
                      type="button"
                      onClick={() => void issue()}
                      disabled={controlsDisabled || Boolean(credential) || unresolved}
                      aria-describedby="issue-help"
                      data-testid="issue-pass"
                    >
                      Issue a 3-view anonymous pass
                    </button>
                    <p id="issue-help">Creates one pass with three hidden, one-time slots.</p>
                  </div>
                  <div className="control" data-next={nextAction.action === "use"}>
                    <button
                      className={keyClass("use")}
                      type="button"
                      onClick={() => void useNext()}
                      disabled={controlsDisabled || !credential || remaining === 0 || unresolved}
                      aria-describedby="use-help"
                      data-testid="use-next-slot"
                    >
                      {credential && remaining > 0
                        ? `View article ${credential.policy.maxUses - remaining + 1} of ${credential.policy.maxUses}`
                        : "View next article"}
                    </button>
                    <p id="use-help">Consumes one available slot and waits for a stable receipt.</p>
                  </div>
                  {config.demoMode ? (
                    <div className="control" data-next={nextAction.action === "fault"}>
                      <button
                        className={keyClass("fault")}
                        type="button"
                        onClick={() => void armDropAck()}
                        disabled={
                          controlsDisabled ||
                          !credential ||
                          remaining === 0 ||
                          unresolved ||
                          faultArmed
                        }
                        aria-describedby="fault-help"
                        data-testid="drop-ack"
                      >
                        Simulate a lost response
                      </button>
                      <p id="fault-help">
                        The next accepted view still commits, but its response is hidden.
                      </p>
                    </div>
                  ) : null}
                  <div className="control" data-next={nextAction.action === "retry"}>
                    <button
                      className={keyClass("retry")}
                      type="button"
                      onClick={() => void retryLast()}
                      disabled={controlsDisabled || !unresolved}
                      aria-describedby="retry-help"
                      data-testid="retry-request"
                    >
                      Retry the same request
                    </button>
                    <p id="retry-help">
                      Recovers the original receipt without another view or action.
                    </p>
                  </div>
                  {config.demoMode ? (
                    <>
                      <div className="control" data-next={nextAction.action === "boundary"}>
                        <button
                          className={keyClass("boundary")}
                          type="button"
                          onClick={() => void probeBoundary()}
                          disabled={
                            controlsDisabled || !credential || remaining !== 0 || unresolved
                          }
                          aria-describedby="boundary-help"
                          data-testid="fourth-use"
                        >
                          Prove the fourth view is blocked
                        </button>
                        <p id="boundary-help">
                          Expected result: rejected with zero new uses or actions.
                        </p>
                      </div>
                      <div className="control" data-next={nextAction.action === "audit"}>
                        <button
                          className={keyClass("audit")}
                          type="button"
                          onClick={() => void runAudit()}
                          disabled={
                            controlsDisabled || !credential || remaining !== 0 || unresolved
                          }
                          aria-describedby="audit-help"
                          data-testid="privacy-audit"
                        >
                          Run the privacy audit
                        </button>
                        <p id="audit-help">Compares every distinct view and its exact retry.</p>
                      </div>
                      <div
                        className="control control--reset"
                        data-next={nextAction.action === "reset"}
                      >
                        <button
                          className={
                            nextAction.action === "reset" ? "key key--primary" : "key key--danger"
                          }
                          type="button"
                          onClick={() => void resetDemo()}
                          disabled={busy}
                          aria-describedby="reset-help"
                          data-testid="reset-demo"
                        >
                          Reset evaluation
                        </button>
                        <p id="reset-help">
                          Clears this demo run and the local browser pass after server confirmation.
                        </p>
                      </div>
                    </>
                  ) : null}
                </div>
                <p className="panel__foot">
                  Demo controls are test instruments. The evaluation pass itself is limited to one
                  issued credential and three allowed views.
                </p>
              </section>
              <section className="panel wallet" aria-labelledby="wallet-title" aria-busy={busy}>
                <h3 id="wallet-title">Your browser’s private pass</h3>
                <p className="panel__lede">
                  IndexedDB stores the pass, slots, and exact pending request on this browser. These
                  local slots are not the verifier’s counter.
                </p>
                <div className="pass" aria-hidden="true">
                  {[0, 1, 2].map((slot) => (
                    <span
                      className="pass__slot"
                      data-state={
                        !credential ? "empty" : slot < credential.nextSlot ? "used" : "ready"
                      }
                      key={slot}
                    >
                      {credential && slot < credential.nextSlot ? (
                        <CheckIcon />
                      ) : (
                        String(slot + 1).padStart(2, "0")
                      )}
                    </span>
                  ))}
                </div>
                <div className="plain-result" data-testid="plain-result">
                  <p className="plain-result__title">{plainResult.title}</p>
                  <p>{plainResult.detail}</p>
                </div>
                <p
                  className="protocol-state"
                  data-tone={tone}
                  data-testid="operation-status"
                  aria-live="polite"
                >
                  {tone === "acceptance" ? (
                    <CheckIcon />
                  ) : tone === "unknown" ? (
                    <AlertIcon />
                  ) : tone === "retry" ? (
                    <RetryIcon />
                  ) : tone === "rejection" ? (
                    <CrossIcon />
                  ) : (
                    <PendingIcon />
                  )}
                  {protocolState}
                </p>
                <dl className="wallet-facts">
                  <div>
                    <dt>Local slots</dt>
                    <dd>
                      <strong>{credential ? "Credential ready" : "No credential"}</strong>
                      <span>
                        {credential
                          ? `${remaining} of ${credential.policy.maxUses} uses available`
                          : "Issue a pass to create local slots."}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>Operation</dt>
                    <dd>
                      <strong className="machine">{operation?.state ?? "IDLE"}</strong>
                      <span aria-live="polite" data-testid="command-message">
                        {busy ? <span className="spinner" aria-hidden="true" /> : null}
                        {message}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>Latest receipt</dt>
                    <dd>
                      <strong>{receipt ? "COMMITTED" : "Awaiting action"}</strong>
                      <span data-testid="wallet-receipt">
                        {receipt ? (
                          <code>{receipt.receiptId}</code>
                        ) : (
                          "A stable action receipt will appear here."
                        )}
                      </span>
                    </dd>
                  </div>
                </dl>
              </section>
            </div>
          </div>
        </section>
        <section className="evidence" id="evidence" aria-label="Server evidence">
          <div className="container">
            {config.demoMode ? (
              <>
                <InsightsPanel {...insights} />
                <EvidencePanels evidence={evidence} events={events} streamState={streamState} />
              </>
            ) : (
              <section className="panel">
                <h2>Demo controls disabled</h2>
                <p>This environment exposes the holder wallet only.</p>
              </section>
            )}
          </div>
        </section>
      </main>
      <footer className="site-footer">
        <div className="container site-footer__grid">
          <p className="site-footer__statement">
            Three uses per anonymous pass. Issuance policy determines who can obtain another pass.
          </p>
          <a className="site-footer__brand" href="#overview">
            AnonLimit
          </a>
          <p className="site-footer__note">
            Built to make privacy understandable.
            <br />
            RSA blind-signed tokens.
          </p>
        </div>
      </footer>
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Application mount unavailable.");
createRoot(root).render(<App />);

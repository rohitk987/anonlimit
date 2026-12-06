# AnonLimit

**Limit the use. Leave the person unknown.**

AnonLimit issues one anonymous pass to a browser wallet, accepts exactly three uses, recovers a lost response without spending another use, and rejects a fourth, while the server stores no holder identity. A guided Demo Lab runs that scenario against the real stack and checks every claim against evidence the backend measures.

![The AnonLimit Demo Lab: the guided run drawn as traffic from the holder wallet to the verifier](docs/screenshots/demo-lab-hero.webp)

The project is a full system rather than a mock-up: a React wallet, a Fastify verifier, a leased outbox worker, an independent action service and PostgreSQL, with contract, integration, concurrency, privacy and browser test suites in CI. Its cryptography is deliberately simulated; see [the security boundary](#security-boundary).

The canonical repository is [github.com/rohitk987/anonlimit](https://github.com/rohitk987/anonlimit).

## What the demo proves

| Scenario                             | Observable result                                                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Three allowed uses                   | Three verifier acceptances produce three independently recorded external actions and stable receipts.                     |
| Lost acknowledgement                 | The browser retains the exact IndexedDB request and recovers the original result with zero additional use or action.      |
| Fourth-use boundary                  | An authenticated simulator probe reaches the real verifier and is rejected without ledger mutation.                       |
| Privacy evidence                     | Server views expose masked references and allowlisted events without holder identity, raw proof, or raw nullifier fields. |
| Linkability audit                    | Distinct accepted uses report `UNLINKABLE`; an exact retry reports `SAME_USE` under the simulated provider contract.      |
| Concurrent replay and worker failure | PostgreSQL uniqueness, leased outbox recovery, and stable action keys converge duplicate work on one effect.              |

The limit belongs to one issued pass. A real deployment still needs an issuance policy that decides who may receive another pass.

## How it works

```mermaid
flowchart LR
  wallet["Browser wallet<br/>IndexedDB"] -- "issue, then present one hidden slot" --> api["API<br/>issuer and verifier"]
  api -- "use, challenge, outbox item and safe event<br/>in one transaction" --> verifierdb[("PostgreSQL<br/>verifier schema")]
  worker["Worker<br/>leased outbox"] -- "claims due work" --> verifierdb
  worker -- "stable action key" --> action["Action Simulator<br/>private"]
  action --> actiondb[("PostgreSQL<br/>action schema")]
  api -- "evidence, events, audit" --> lab["Demo Lab"]
  action -- "sanitized receipts" --> api
```

- **One commit consumes one use.** The verifier accepts a presentation, consumes its challenge and writes the outbox item and safe event in one transaction; PostgreSQL uniqueness, not a browser counter, enforces the bound.
- **Retries are free by construction.** The wallet saves the exact request before sending it. An identical replay resolves to the original use and receipt with zero extra uses, actions or outbox rows; twenty concurrent copies of one presentation converge on a single effect.
- **Effects happen once.** The worker leases outbox rows, survives crashes before and after delivery, and the Action Simulator deduplicates by a stable action key.
- **Evidence is derived, not asserted.** Invariant checks run over sanitized database views and the action service's own receipts; a missing measurement reports `INCOMPLETE`, never a pass.
- **Privacy is tested.** Strict schemas and logging allowlists keep proofs, nullifiers and holder data out of responses, events and logs, and a scanner checks rows, logs and the built browser bundle for leaked markers.

## Run locally

You need Node.js **24.x**, pnpm **11.19.0**, and a healthy Docker engine with Compose and Linux containers.

```powershell
git clone https://github.com/rohitk987/anonlimit.git
cd anonlimit
pnpm install --frozen-lockfile
pnpm setup:env
docker compose config --quiet
docker compose build api
docker compose up -d --no-build --wait --wait-timeout 120
pnpm wait:services
```

`pnpm setup:env` generates ignored local configuration and issuer material, and refuses to overwrite an existing `.env`. All application services share the image built through `api`, so Compose can start the complete stack with `--no-build`.

Open [http://localhost:5173](http://localhost:5173). Use the `localhost` hostname so the browser origin matches the generated CORS configuration. The public API exposes [liveness](http://localhost:4000/health/live) and [database readiness](http://localhost:4000/health/ready). PostgreSQL, the worker, and the Action Simulator remain private; only the web and API ports bind to loopback.

The full setup, development workflow, and troubleshooting guide is in [docs/getting-started.md](docs/getting-started.md).

## Follow the Demo Lab

1. Reset the demo run and issue an anonymous pass.
2. Use the first slot and wait for its receipt.
3. Arm an acknowledgement drop, use the second slot, and optionally refresh while its outcome is unknown.
4. Retry the exact stored request and confirm both retry deltas remain zero.
5. Use the third slot, then attempt the controlled fourth-use probe.
6. Run the privacy audit and inspect the evidence, trace, invariants, and linkability matrix.

Every control sends real protocol requests. The wallet card reports browser-local IndexedDB state; the evidence workspace reports sanitized server state. See [docs/demo-script.md](docs/demo-script.md) for the timed narration.

## Verify the release

With the Compose stack running, the complete quality gate is:

```powershell
pnpm exec playwright install chromium
pnpm check:release
pnpm audit:privacy
```

Install Chromium once on a clean host. `pnpm check:release` then runs formatting, linting, strict type checks, unit tests, contract tests, the complete integration suite, privacy tests, the production build, and Playwright. `pnpm audit:privacy` separately scans the generated browser assets and local secret markers without printing their values.

The release rehearsal owns startup and cleanup:

```powershell
pnpm release:rehearsal
```

It performs this sequence:

1. Validate the Compose configuration.
2. Build the shared application image once through `docker compose build api`.
3. Stop any prior project stack and start all services with `--no-build --wait`.
4. Check readiness, run `check:release`, run `audit:privacy`, and run the synchronized race soak.
5. Stop containers and remove orphans in a final cleanup while preserving the PostgreSQL volume.

The soak reads `GOLDEN_SOAK_RUNS`, accepts 1 through 100, and defaults to **100** when it is unset. Push and pull-request CI skips the soak; a manual workflow run can enable its ten-scenario version with the `run_soak` input. To shorten a local rehearsal in PowerShell:

```powershell
$env:GOLDEN_SOAK_RUNS = "10"
pnpm release:rehearsal
Remove-Item Env:GOLDEN_SOAK_RUNS
```

Phase 10's recorded G10 evidence includes the full release gate, two browser rehearsals, the concurrent race and worker recovery matrix, a 10-run CI repetition, and a separate 100-of-100 final soak. See [docs/phase-10-release.md](docs/phase-10-release.md) for the exact record.

## Interface

| The guided run                                                                                 | The evidence                                                                                                      |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| ![The lab: the next action, nine steps and the spent pass](docs/screenshots/demo-lab-run.webp) | ![The evidence: the verdict, measured counts, claims, trace and records](docs/screenshots/demo-lab-evidence.webp) |

The interface was redesigned with the [Hallmark](https://github.com/nutlope/hallmark) design skill on its Cobalt theme: hairline-ruled paper, keycap controls, one cobalt signal for the next required action, and the guided run drawn in the hero as an ASCII field of the protocol's own traffic. Fonts are self-hosted, so the page makes no third-party request. Keyboard paths, visible focus, reduced motion, live status text and phone layouts are part of the contract; see [docs/frontend-design.md](docs/frontend-design.md) before changing it. The screenshots come from the web app rendered against a local stand-in API whose evidence matches the browser rehearsal's final state.

## Workspace

| Location                 | Responsibility                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `apps/web`               | React/Vite holder wallet and guided evidence experience.                               |
| `apps/api`               | Fastify issuance, verification, evidence, events, audit, demo-fault, and reset routes. |
| `apps/worker`            | Private leased outbox delivery and atomic receipt completion.                          |
| `apps/action-simulator`  | Private idempotent action, reset, and sanitized evidence service.                      |
| `packages/contracts`     | Strict public and internal schemas plus safe-field allowlists.                         |
| `packages/domain`        | Policy, canonicalization, retry, state, key, and evidence rules.                       |
| `packages/crypto`        | Browser holder and server-side simulated opaque-provider adapters.                     |
| `packages/db`            | Role-specific repositories, durable acceptance, evidence views, seeds, and migrations. |
| `packages/config`        | Separate validated browser and server configuration.                                   |
| `packages/observability` | Log-field allowlists, including child logger bindings.                                 |
| `packages/testing`       | Test-only fixtures, scanners, synchronization, and golden scenarios.                   |

## Documentation

- [Getting started](docs/getting-started.md)
- [Frontend design](docs/frontend-design.md)
- [Demo narration](docs/demo-script.md)
- [Phase 10 release record](docs/phase-10-release.md)
- [Threat model and limitations](docs/threat-model.md)
- [Architecture](architecture.md)
- [Product requirements](prd.md)
- [Implementation phases](phases.md)
- [Protocol rules](rules.md)

## Security boundary

AnonLimit uses a deterministic simulated opaque provider. It does not provide production zero-knowledge cryptography or prove that an issuer cannot recognize a holder. Production use requires reviewed cryptography, issuer-key management, administrator authentication, rate limiting, monitoring, TLS, and a defined pass-issuance policy. The [crypto boundary](packages/crypto/README.md) and [threat model](docs/threat-model.md) describe these limitations in detail.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, privacy guardrails, validation commands, and pull-request expectations.

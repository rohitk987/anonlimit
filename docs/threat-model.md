# AnonLimit threat model and limitations

AnonLimit is a bounded-use protocol demonstration. The protected asset is the right to perform at
most three actions for one issued anonymous pass. The system must also protect receipt integrity,
prevent duplicate external effects, and avoid persisting holder identity, credential-wide
identifiers, raw proofs, or raw nullifiers.

## Trust boundaries

- The browser wallet holds the token keys, the issuer's signatures, the hidden slot and the exact
  retry bytes in IndexedDB. These values are intentionally outside verifier persistence and worker
  traffic.
- The issuer holds the RSA signing key and sees only blinded token messages. It keeps no record of
  what it signed, so it cannot recognise a token when the token is spent.
- The API verifies a presentation with the issuer's public key: the token signature under the
  pass's metadata, the possession proof and the challenge. It derives protected lookup values in
  request memory and commits usage and recovery work in one PostgreSQL transaction.
- PostgreSQL is authoritative for uniqueness, consumed challenges, outbox leases, receipts, and
  protocol evidence. Separate roles limit API, worker, and Action Simulator access.
- The worker is a private delivery process. It receives only an allowlisted action, protected keys,
  digests, and run/use references. The Action Simulator is a separate private destination that
  deduplicates by action key.

## Threats and mitigations

| Threat                                                  | Mitigation                                                                                                                                                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A caller submits the same presentation concurrently     | Named PostgreSQL uniqueness constraints, transaction rollback, and winner lookup converge every caller on one use.                                                                                              |
| A worker exits before or after an external commit       | Durable outbox leases expire and are reclaimed; the Action Simulator returns the original receipt for the same action key.                                                                                      |
| A request times out and is retried                      | The exact operation, nullifier, and intent resolve the existing use before freshness checks; retry deltas stay zero.                                                                                            |
| A caller changes action content under an existing key   | The Action Simulator compares the payload digest and returns an integrity conflict.                                                                                                                             |
| A fourth use is attempted                               | The issuer signs exactly three tokens per pass; a forged token fails signature verification and a spent one conflicts in the ledger. The demo probe's issuer-marked "beyond" token is refused with zero deltas. |
| A token is replayed for a different action              | The nullifier is unique per token and scope; reuse with another intent is refused as a conflict before any action.                                                                                              |
| A token is moved to another run, scope or policy        | The issuer signs under public metadata naming the scope, policy digest and run; under any other metadata the signature does not verify.                                                                         |
| The issuer tries to link a use to an issuance           | Blind signing: the issuer saw only blinded values, and each token is an independent key, so its transcript carries nothing to match.                                                                            |
| A service is restarted during a demo                    | Migrations and seed are short-lived Compose jobs; readiness gates application startup and the database remains authoritative.                                                                                   |
| Logs or evidence accidentally reveal sensitive material | Strict schemas, allowlisted serializers, masked references, outbox restrictions, browser-bundle checks, and the forbidden-data scanner fail closed.                                                             |
| A demo control is exposed in a normal deployment        | Demo-only routes require `DEMO_MODE=true`; the non-demo route suite verifies they are absent or rejected.                                                                                                       |

## Deliberate limitations

Passes are issued with RSA partially blind signatures (draft-irtf-cfrg-partially-blind-rsa, an IRTF
work in progress), checked against the draft's published test vectors; see the
[crypto package](../packages/crypto/README.md). The implementation has not had an independent
security review. Public operations use JavaScript `BigInt` arithmetic, which is not constant time
but handles only public values; the issuer's private operation runs in OpenSSL. A production
deployment still needs operational key management and rotation, authenticated administrators, rate
limits, monitoring, and an eligibility rule for who may receive another pass. Unlinkability covers
what the issuer and verifier can see, not network metadata or timing.

The browser wallet is private to the browser profile, so clearing storage or moving to another
profile loses local recovery material. Server-side state still prevents a replay from creating a
second use when the exact operation values are available. A compromised browser can read its own
credential, and a compromised operator can observe operational metadata; this demonstration does
not claim protection against those endpoints.

The full release procedure is documented in [README.md](../README.md), [the demo script](demo-script.md),
and the cumulative requirements in [rules.md](../rules.md).

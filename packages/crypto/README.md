# Token crypto: RSA partially blind signatures

A pass is a set of one-time tokens. The issuer signs them blind, with
[RSA partially blind signatures](https://datatracker.ietf.org/doc/draft-irtf-cfrg-partially-blind-rsa/)
(draft-irtf-cfrg-partially-blind-rsa-02, the `RSAPBSSA-SHA384-PSS-Randomized` variant). The
public metadata binds every token to the pass's quota scope, policy digest and demo run. Each token
certifies a fresh P-256 key, and a use proves possession of that key over the presentation context.
The verifier needs only the issuer's public key.

Only `@anonlimit/crypto/holder` is browser-safe. Package export conditions block the issuer,
verifier and audit entrypoints when a browser condition is active.

| Entrypoint                   | Runtime | Responsibility                                                                                                                   |
| ---------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `@anonlimit/crypto/holder`   | Browser | Make one token key per use, blind the token messages, finalize and check the issuer's signatures, and present one token per use. |
| `@anonlimit/crypto/issuer`   | Server  | Check the policy, then blind-sign exactly `maxUses` token messages under the pass's metadata.                                    |
| `@anonlimit/crypto/verifier` | Server  | Recompute every binding, check the token signature and the possession proof, and protect persistent lookup keys.                 |
| `@anonlimit/crypto/audit`    | Server  | Re-verify two accepted presentations and report `SAME_USE` or `UNLINKABLE`; also the demo's beyond-the-bound probe.              |

## The protocol

**Issuer key.** A 2048-bit RSA modulus over two safe primes, as the partially blind construction
requires, so every metadata-derived exponent `e'` is invertible. `pnpm setup:env` generates it; the
issuer refuses to start with any other key.

**Issuance.** The wallet reads the issuer's public key, the policy and the active run from
`GET /v1/issuer/policies/:id/versions/:version`. For each allowed use it generates a P-256 key and
forms the message `{"domain":"AnonLimit/token/v1","key":<public key>}`, behind a random 32-byte
prefix. It then blinds each message under the metadata
`{"domain":"AnonLimit/pass/v1","scope","policyDigest","demoRunId","bound":"within"}` and posts
only the blinded values to `POST /v1/issuer/credentials`. The issuer checks the count, signs each
value under the same metadata it derives from the active run, and returns the blind signatures.
The wallet unblinds them and keeps a token only if its signature verifies. It never stores anything
the issuer could use to recognise a token later. A demo reset between the two requests changes the
metadata, so finalization fails and the wallet starts again.

**Presentation.** For one hidden slot, the wallet sends the token's public key, prefix and
signature, plus an ECDSA signature by the token key over `{"domain":"AnonLimit/presentation/v1",
"nullifier","proofContext"}`. The proof context binds the policy, scope, intent, run, challenge ID,
nonce and expiry. The nullifier is `SHA-256({"domain":"AnonLimit/nullifier/v1","scope","key"})`:
the same for every presentation of one token and unrelated across tokens.

**Verification.** The verifier treats its policy, active run, challenge record, operation ID and
intent digest as authoritative. It recomputes the binding, then:

1. recomputes the nullifier from the token key;
2. verifies the issuer's signature under the metadata for this scope, policy and run;
3. verifies the possession proof over the context.

Every failure collapses into `PRESENTATION_REJECTED`. The database then consumes the protected
nullifier atomically with the use, so a token is accepted once. An exact retry returns the original
result, and a token reused for a different intent is refused as a conflict.

**The bound.** The issuer signs exactly `maxUses` tokens per pass and keeps no record of them. A
fourth use would need a fourth signature (refused at verification) or a spent token (refused by the
ledger). For the demo, the boundary probe runs the issuer's blind signing once under the metadata
`bound: "beyond"`, which ordinary issuance never uses. The verifier authenticates that token and
refuses it, and only in demo mode records the private diagnostic `BOUND_EXCEEDED`. The public
response is still `PRESENTATION_REJECTED`.

**Audit.** The auditor re-verifies two accepted presentations, ignoring freshness because an
accepted proof may have expired. It reports `SAME_USE` when their nullifiers match and `UNLINKABLE`
otherwise. Blind signing is what makes that second answer meaningful: the issuer saw only blinded
values, so its transcript cannot connect a token to a pass, and two tokens of one pass are
independent keys.

## Checks

`tests/contract/opaque-crypto-provider.test.ts` runs the draft's four published test vectors
through key derivation, blinding, the issuer's signing path and finalization. It also checks each
signature with OpenSSL's independent RSASSA-PSS verifier under the derived key. The same file covers
issuance counts, run changes, forged signatures, every binding, envelope tampering, token copying,
the beyond-the-bound diagnostic and the audit.

## Assumptions and limits

- The limit applies to one issued pass, not to a person. The issuer signs a pass for any request;
  deciding who may receive another pass needs an eligibility rule outside this package.
- Unlinkability covers what the issuer and verifier can see. It does not hide network metadata,
  timing or the browser from traffic analysis.
- Public operations use JavaScript `BigInt` arithmetic, which is not constant time. They handle
  only public values. The issuer's private operation runs in OpenSSL's constant-time, blinded RSA
  through `node:crypto`, and every blind signature is checked against `e'` before it is returned.
- Copying a wallet copies the same tokens. It does not raise the allowance, but every copy can
  compete to spend them.
- Key rotation, revocation, hardware-backed key storage and a security review are outside this
  demo. The draft is an IRTF work in progress, so the construction may still change.

Ledger and Action Simulator HMAC keys must be independently generated. No secret is embedded in
browser code. During verification, raw proofs and nullifiers are request-memory data; durable
acceptance persists only the protected nullifier lookup key and then discards the raw values.

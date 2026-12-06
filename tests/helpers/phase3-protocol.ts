import { readFileSync } from "node:fs";
import {
  issuanceResponseSchema,
  issuerParametersResponseSchema,
  type Action,
  type ChallengeResponse,
  type IssuanceRequest,
  type IssuanceResponse,
  type Policy,
  type Presentation,
} from "@anonlimit/contracts";
import { createTokenHolder } from "@anonlimit/crypto/holder";

export const PHASE3_NOW = Date.parse("2026-09-05T18:00:00.000Z");
export const PHASE3_LEDGER_KEY = "22".repeat(32);
export const PHASE3_ACTION_KEY = "33".repeat(32);

export interface PbrsaDraftVector {
  readonly msg: string;
  readonly info: string;
  readonly p: string;
  readonly q: string;
  readonly d: string;
  readonly e: string;
  readonly n: string;
  readonly eprime: string;
  readonly r: string;
  readonly salt: string;
  readonly blind_msg: string;
  readonly blind_sig: string;
  readonly sig: string;
}

/** The partially blind RSA draft's published vectors; their key is the tests' issuer key. */
export const PBRSA_DRAFT_VECTORS = (
  JSON.parse(
    readFileSync(new URL("../fixtures/pbrsa-draft-vectors.json", import.meta.url), "utf8")
  ) as { readonly vectors: readonly PbrsaDraftVector[] }
).vectors;

function base64url(value: bigint): string {
  const hex = value.toString(16);
  return Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex").toString("base64url");
}

function inverse(a: bigint, m: bigint): bigint {
  let [oldR, r, oldS, s] = [a % m, m, 1n, 0n];
  while (r !== 0n) {
    const quotient = oldR / r;
    [oldR, r] = [r, oldR - quotient * r];
    [oldS, s] = [s, oldS - quotient * s];
  }
  return ((oldS % m) + m) % m;
}

function testIssuerKey(): Readonly<Record<string, string>> {
  const vector = PBRSA_DRAFT_VECTORS[0];
  if (!vector) throw new Error("TEST_VECTORS_MISSING");
  const [n, e, d, p, q] = [vector.n, vector.e, vector.d, vector.p, vector.q].map((hex) =>
    BigInt(`0x${hex}`)
  ) as [bigint, bigint, bigint, bigint, bigint];
  return Object.freeze({
    kty: "RSA",
    n: base64url(n),
    e: base64url(e),
    d: base64url(d),
    p: base64url(p),
    q: base64url(q),
    dp: base64url(d % (p - 1n)),
    dq: base64url(d % (q - 1n)),
    qi: base64url(inverse(q, p)),
  });
}

/** A published 2048-bit test key over two safe primes, from the draft's vectors. */
export const PHASE3_ISSUER_KEY = testIssuerKey();

export const PHASE3_POLICY: Policy = Object.freeze({
  id: "anon-demo",
  version: 1,
  issuerKeyId: "demo-issuer-v1",
  audience: "demo-service",
  maxUses: 3,
  quotaWindowId: "hackathon-demo",
  status: "ACTIVE",
  validFrom: "2026-01-01T00:00:00.000Z",
  validUntil: "2036-01-01T00:00:00.000Z",
});

export const PHASE3_ACTION: Action = Object.freeze({
  type: "REDEEM_DEMO_BENEFIT",
  payload: Object.freeze({ benefitCode: "HACKATHON" }),
});

const holder = createTokenHolder();

/**
 * Blind issuance through any transport: fetch the issuer parameters, blind three tokens, ask the
 * issuer to sign them, then finalize locally. Each callback returns the response's JSON body.
 */
export async function obtainPhase3Credential(transport: {
  readonly parameters: () => Promise<unknown>;
  readonly issue: (request: IssuanceRequest) => Promise<unknown>;
}): Promise<{ readonly credential: string; readonly issuance: IssuanceResponse }> {
  const parameters = issuerParametersResponseSchema.parse(await transport.parameters());
  const prepared = await holder.prepareIssuance(parameters);
  const issuance = issuanceResponseSchema.parse(
    await transport.issue({
      protocolVersion: "AnonLimit/v1",
      policyId: parameters.policy.id,
      policyVersion: parameters.policy.version,
      blindedHolderRequest: prepared.blindedHolderRequest,
    })
  );
  return { credential: await prepared.finalize(issuance), issuance };
}

export function createPhase3Presentation(input: {
  readonly credential: string;
  readonly challenge: ChallengeResponse;
  readonly operationId: string;
  readonly hiddenSlot?: number;
  readonly action?: Action;
}): Promise<Presentation> {
  return holder.createPresentation({
    credential: input.credential,
    challenge: input.challenge,
    operationId: input.operationId,
    hiddenSlot: input.hiddenSlot ?? 0,
    action: input.action ?? PHASE3_ACTION,
  });
}

/** Changes one character inside the possession proof, keeping a well-formed envelope. */
export function tamperOpaqueProof(presentation: Presentation): Presentation {
  const decoded: unknown = JSON.parse(
    Buffer.from(presentation.opaqueProof, "base64url").toString("utf8")
  );
  if (
    !decoded ||
    typeof decoded !== "object" ||
    !("proof" in decoded) ||
    typeof decoded.proof !== "string" ||
    decoded.proof.length < 20
  )
    throw new Error("TEST_PROOF_ENVELOPE_INVALID");
  const proof = decoded.proof;
  const replacement = proof[10] === "A" ? "B" : "A";
  const opaqueProof = Buffer.from(
    JSON.stringify({ ...decoded, proof: proof.slice(0, 10) + replacement + proof.slice(11) })
  ).toString("base64url");
  return { ...presentation, opaqueProof };
}

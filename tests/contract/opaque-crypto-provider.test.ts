import {
  constants,
  createPublicKey,
  generateKeyPairSync,
  verify as nodeVerify,
  webcrypto,
} from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  challengeResponseSchema,
  type Action,
  type ChallengeResponse,
  type IssuanceResponse,
  type Policy,
  type Presentation,
} from "@anonlimit/contracts";
import {
  canonicalJson,
  computeIntentDigest,
  computePolicyDigest,
  computeScopeHash,
} from "@anonlimit/domain";
import { createTokenHolder, sha256Hex } from "@anonlimit/crypto/holder";
import { createBlindRsaIssuer } from "@anonlimit/crypto/issuer";
import {
  createBlindRsaVerifier,
  createLookupProtection,
  type IssuerPublicParameters,
  type VerificationInput,
} from "@anonlimit/crypto/verifier";
import { createBoundTestAdapter, createTokenAuditor } from "@anonlimit/crypto/audit";
import { PBRSA_DRAFT_VECTORS, PHASE3_ISSUER_KEY } from "../helpers/phase3-protocol.js";
import {
  blind,
  bytesToInt,
  derivePublicKey,
  finalize,
  intToBytes,
  metadataMessage,
  modInverse,
  modPow,
  verify,
} from "../../packages/crypto/src/holder/rsa-pbssa.js";
import { createIssuerSigner } from "../../packages/crypto/src/provider/signer.js";

const now = Date.parse("2026-09-05T12:00:00.000Z");
const runId = "00000000-0000-4000-8000-000000000001";
const otherRunId = "00000000-0000-4000-8000-000000000002";
const operationIds = [
  "00000000-0000-4000-8000-000000000010",
  "00000000-0000-4000-8000-000000000011",
  "00000000-0000-4000-8000-000000000012",
  "00000000-0000-4000-8000-000000000013",
] as const;
const challengeIds = [
  "00000000-0000-4000-8000-000000000020",
  "00000000-0000-4000-8000-000000000021",
  "00000000-0000-4000-8000-000000000022",
  "00000000-0000-4000-8000-000000000023",
] as const;
const action: Action = {
  type: "REDEEM_DEMO_BENEFIT",
  payload: { benefitCode: "HACKATHON" },
};
const policy: Policy = {
  id: "anon-demo",
  version: 1,
  issuerKeyId: "demo-issuer-v1",
  audience: "demo-service",
  maxUses: 3,
  quotaWindowId: "hackathon-demo",
  status: "ACTIVE",
  validFrom: "2026-09-05T00:00:00.000Z",
  validUntil: "2026-09-06T00:00:00.000Z",
};

const hex = (value: string) => Uint8Array.from(Buffer.from(value, "hex"));
const hexOf = (value: Uint8Array) => Buffer.from(value).toString("hex");
function randomHex(bytes = 32): string {
  return Buffer.from(webcrypto.getRandomValues(new Uint8Array(bytes))).toString("hex");
}
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing test fixture value");
  return value;
}
function decode(value: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
}
function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
/** Replaces one character in the middle of a base64url field, keeping its length and alphabet. */
function flipField(envelope: string, field: string): string {
  const decoded = decode(envelope);
  const value = String(decoded[field]);
  const replacement = value[12] === "A" ? "B" : "A";
  return encode({ ...decoded, [field]: value.slice(0, 12) + replacement + value.slice(13) });
}

async function intentDigest(operationId: string, selectedAction: Action): Promise<string> {
  return computeIntentDigest(
    {
      protocolVersion: "AnonLimit/v1",
      operationId,
      method: "POST",
      resource: "/v1/verifier/presentations",
      action: selectedAction,
    },
    sha256Hex
  );
}
async function challenge(
  selectedPolicy: Policy,
  index: number,
  overrides: Partial<ChallengeResponse> = {}
): Promise<ChallengeResponse> {
  return challengeResponseSchema.parse({
    challengeId: challengeIds[index],
    nonce: (index + 1).toString(16).repeat(64),
    policyDigest: await computePolicyDigest(selectedPolicy, sha256Hex),
    expiresAt: "2026-09-05T12:05:00.000Z",
    ...overrides,
  });
}
async function verificationInput(input: {
  readonly selectedPolicy?: Policy;
  readonly selectedRunId?: string;
  readonly selectedAction?: Action;
  readonly operationId: string;
  readonly challenge: ChallengeResponse;
  readonly presentation: Presentation;
  readonly publicParameters: IssuerPublicParameters;
}): Promise<VerificationInput> {
  return {
    policy: input.selectedPolicy ?? policy,
    demoRunId: input.selectedRunId ?? runId,
    issuerPublicParameters: input.publicParameters,
    challenge: input.challenge,
    expectedOperationId: input.operationId,
    expectedIntentDigest: await intentDigest(input.operationId, input.selectedAction ?? action),
    presentation: input.presentation,
  };
}

async function fixture() {
  const issuer = createBlindRsaIssuer({
    issuerKeyId: policy.issuerKeyId,
    privateKey: PHASE3_ISSUER_KEY,
    now: () => now,
  });
  const holder = createTokenHolder();
  const parameters = {
    protocolVersion: "AnonLimit/v1" as const,
    demoRunId: runId,
    policy,
    issuer: issuer.issuerKey,
  };
  const prepared = await holder.prepareIssuance(parameters);
  const issued: IssuanceResponse = await issuer.issueAnonymousCredential({
    policy,
    demoRunId: runId,
    blindedHolderRequest: prepared.blindedHolderRequest,
  });
  const credential = await prepared.finalize(issued);
  const verifier = createBlindRsaVerifier({
    publicParameters: issuer.publicParameters,
    now: () => now,
  });
  return { issuer, holder, parameters, prepared, issued, credential, verifier };
}

async function present(
  holder: ReturnType<typeof createTokenHolder>,
  credential: string,
  hiddenSlot: number,
  index = hiddenSlot
): Promise<{ readonly presentation: Presentation; readonly challenge: ChallengeResponse }> {
  const current = await challenge(policy, index);
  const presentation = await holder.createPresentation({
    credential,
    hiddenSlot,
    operationId: required(operationIds[index]),
    action,
    challenge: current,
  });
  return { presentation, challenge: current };
}

describe("RSA partially blind token provider contract", () => {
  it("reproduces every published RSAPBSSA test vector, checked again by OpenSSL", async () => {
    expect(PBRSA_DRAFT_VECTORS).toHaveLength(4);
    for (const vector of PBRSA_DRAFT_VECTORS) {
      const key = { n: bytesToInt(hex(vector.n)), e: bytesToInt(hex(vector.e)) };
      const [p, q] = [bytesToInt(hex(vector.p)), bytesToInt(hex(vector.q))];
      const message = hex(vector.msg);
      const info = hex(vector.info);
      const derived = await derivePublicKey(key, info);
      expect(hexOf(intToBytes(derived.e, 128))).toBe(vector.eprime);
      const { blindMessage, inverse } = await blind(key, message, info, {
        salt: hex(vector.salt),
        r: bytesToInt(hex(vector.r)),
      });
      expect(hexOf(blindMessage)).toBe(vector.blind_msg);
      const privateExponent = required(modInverse(derived.e, (p - 1n) * (q - 1n)) ?? undefined);
      const blindSignature = intToBytes(
        modPow(bytesToInt(blindMessage), privateExponent, key.n),
        256
      );
      expect(hexOf(blindSignature)).toBe(vector.blind_sig);
      const signature = await finalize(key, message, info, blindSignature, inverse);
      expect(hexOf(signature)).toBe(vector.sig);
      expect(await verify(key, message, info, signature)).toBe(true);
      expect(await verify(key, message, Uint8Array.from([...info, 0]), signature)).toBe(false);
      // An independent RSASSA-PSS implementation accepts it under the metadata-derived key.
      const derivedKey = createPublicKey({
        key: {
          kty: "RSA",
          n: Buffer.from(hex(vector.n)).toString("base64url"),
          e: Buffer.from(intToBytes(derived.e, 128)).toString("base64url"),
        },
        format: "jwk",
      });
      expect(
        nodeVerify(
          "sha384",
          metadataMessage(info, message),
          { key: derivedKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 },
          signature
        )
      ).toBe(true);
    }
  });

  it("signs the draft's blinded messages in the issuer's constant-time OpenSSL path", async () => {
    const signer = createIssuerSigner({
      issuerKeyId: policy.issuerKeyId,
      privateKey: PHASE3_ISSUER_KEY,
    });
    for (const vector of PBRSA_DRAFT_VECTORS)
      expect(hexOf(await signer.blindSign(hex(vector.blind_msg), hex(vector.info)))).toBe(
        vector.blind_sig
      );
    const { issuer } = await fixture();
    expect(issuer.issuerKey).toEqual({
      keyId: policy.issuerKeyId,
      algorithm: "RSAPBSSA-SHA384-PSS-Randomized",
      modulus: signer.publicParameters.modulus,
      publicExponent: "AQAB",
    });
    await expect(signer.blindSign(new Uint8Array(256), new Uint8Array())).rejects.toThrow(
      "SIGNING_FAILURE"
    );
  });

  it("issues exactly L blind-signed tokens that verify with stable, distinct nullifiers", async () => {
    const { holder, credential, verifier, issuer } = await fixture();
    const nullifiers = new Set<string>();
    for (let slot = 0; slot < policy.maxUses; slot++) {
      const { presentation, challenge: current } = await present(holder, credential, slot);
      const again = await present(holder, credential, slot);
      expect(again.presentation.nullifier).toBe(presentation.nullifier);
      expect(presentation.nullifier).toMatch(/^[a-f0-9]{64}$/);
      nullifiers.add(presentation.nullifier);
      await expect(
        verifier.verifyPresentation(
          await verificationInput({
            operationId: required(operationIds[slot]),
            challenge: current,
            presentation,
            publicParameters: issuer.publicParameters,
          })
        )
      ).resolves.toEqual({ valid: true, diagnosticCode: "VERIFIED" });
    }
    expect(nullifiers.size).toBe(policy.maxUses);
    await expect(present(holder, credential, policy.maxUses)).rejects.toThrow(
      "PRESENTATION_REJECTED"
    );
  });

  it("shows the issuer only blinded values and signs exactly maxUses of them", async () => {
    const { issuer, holder, parameters, prepared, issued, credential } = await fixture();
    const tokens = decode(credential).tokens as { key: string; prefix: string }[];
    const request = decode(prepared.blindedHolderRequest);
    expect(Object.keys(request).sort()).toEqual(["blindMessages", "version"]);
    expect(request.blindMessages).toHaveLength(policy.maxUses);
    for (const token of tokens) {
      expect(prepared.blindedHolderRequest).not.toContain(token.key);
      expect(JSON.stringify(request)).not.toContain(token.key);
      expect(JSON.stringify(request)).not.toContain(token.prefix);
      expect(JSON.stringify(decode(issued.blindSignatures))).not.toContain(token.key);
    }
    const tooFew = encode({
      version: "pbrsa-tokens/v1",
      blindMessages: (request.blindMessages as string[]).slice(0, 2),
    });
    await expect(
      issuer.issueAnonymousCredential({ policy, demoRunId: runId, blindedHolderRequest: tooFew })
    ).rejects.toThrow("ISSUANCE_FAILED");
    await expect(
      issuer.issueAnonymousCredential({
        policy: { ...policy, maxUses: 4 },
        demoRunId: runId,
        blindedHolderRequest: prepared.blindedHolderRequest,
      })
    ).rejects.toThrow("ISSUANCE_FAILED");
    const zero = encode({
      version: "pbrsa-tokens/v1",
      blindMessages: ["A".repeat(342), "A".repeat(342), "A".repeat(342)],
    });
    await expect(
      issuer.issueAnonymousCredential({ policy, demoRunId: runId, blindedHolderRequest: zero })
    ).rejects.toThrow("ISSUANCE_FAILED");
    // A second pass is fully independent of the first.
    const second = await holder.prepareIssuance(parameters);
    expect(second.blindedHolderRequest).not.toBe(prepared.blindedHolderRequest);
  });

  it("refuses to finalize a forged signature or one made for another run", async () => {
    const { issuer, holder, parameters } = await fixture();
    const forged = await holder.prepareIssuance(parameters);
    const signed = await issuer.issueAnonymousCredential({
      policy,
      demoRunId: runId,
      blindedHolderRequest: forged.blindedHolderRequest,
    });
    await expect(
      forged.finalize({
        ...signed,
        blindSignatures: encode({
          ...decode(signed.blindSignatures),
          blindSignatures: (decode(signed.blindSignatures).blindSignatures as string[]).map(
            (value, index) => (index === 1 ? value.slice(0, 12) + "AAAA" + value.slice(16) : value)
          ),
        }),
      })
    ).rejects.toThrow();
    const stale = await holder.prepareIssuance(parameters);
    const resigned = await issuer.issueAnonymousCredential({
      policy,
      demoRunId: otherRunId,
      blindedHolderRequest: stale.blindedHolderRequest,
    });
    await expect(stale.finalize(resigned)).rejects.toThrow("ISSUANCE_RUN_CHANGED");
    // Even if a response claimed the old run, a signature under other metadata cannot finalize.
    const relabelled = await holder.prepareIssuance(parameters);
    const signedElsewhere = await issuer.issueAnonymousCredential({
      policy,
      demoRunId: otherRunId,
      blindedHolderRequest: relabelled.blindedHolderRequest,
    });
    await expect(relabelled.finalize({ ...signedElsewhere, demoRunId: runId })).rejects.toThrow(
      "PBRSA_INVALID_SIGNATURE"
    );
    const once = await holder.prepareIssuance(parameters);
    const response = await issuer.issueAnonymousCredential({
      policy,
      demoRunId: runId,
      blindedHolderRequest: once.blindedHolderRequest,
    });
    await once.finalize(response);
    await expect(once.finalize(response)).rejects.toThrow("ISSUANCE_FAILED");
  });

  it("privately diagnoses only an authentic token the issuer marked beyond the bound", async () => {
    const { issuer } = await fixture();
    const probe = createBoundTestAdapter({
      issuerKeyId: policy.issuerKeyId,
      privateKey: PHASE3_ISSUER_KEY,
      now: () => now,
    });
    const current = await challenge(policy, 3);
    const presentation = await probe.createOutOfRangePresentation({
      policy,
      demoRunId: runId,
      operationId: operationIds[3],
      action,
      challenge: current,
    });
    const input = await verificationInput({
      operationId: operationIds[3],
      challenge: current,
      presentation,
      publicParameters: issuer.publicParameters,
    });
    const demo = createBlindRsaVerifier({
      publicParameters: issuer.publicParameters,
      demoMode: true,
      now: () => now,
    });
    const strict = createBlindRsaVerifier({
      publicParameters: issuer.publicParameters,
      now: () => now,
    });
    await expect(demo.verifyPresentation(input)).resolves.toEqual({
      valid: false,
      diagnosticCode: "BOUND_EXCEEDED",
    });
    await expect(strict.verifyPresentation(input)).resolves.toEqual({
      valid: false,
      diagnosticCode: "PRESENTATION_REJECTED",
    });
    // Relabelled "within", the same signature no longer matches its metadata.
    const relabelled = {
      ...input,
      presentation: {
        ...presentation,
        opaqueProof: encode({ ...decode(presentation.opaqueProof), bound: "within" }),
      },
    };
    await expect(demo.verifyPresentation(relabelled)).resolves.toEqual({
      valid: false,
      diagnosticCode: "PRESENTATION_REJECTED",
    });
    const forged = {
      ...input,
      presentation: {
        ...presentation,
        opaqueProof: flipField(presentation.opaqueProof, "signature"),
      },
    };
    await expect(demo.verifyPresentation(forged)).resolves.toEqual({
      valid: false,
      diagnosticCode: "PRESENTATION_REJECTED",
    });
  });

  it("binds proofs to policy, audience, run, operation, action, and challenge", async () => {
    const { holder, credential, verifier, issuer } = await fixture();
    const { presentation, challenge: current } = await present(holder, credential, 0);
    const original = await verificationInput({
      operationId: operationIds[0],
      challenge: current,
      presentation,
      publicParameters: issuer.publicParameters,
    });
    await expect(verifier.verifyPresentation(original)).resolves.toMatchObject({ valid: true });
    const changedPolicy = { ...policy, quotaWindowId: "another-window" };
    const variants: VerificationInput[] = [
      { ...original, policy: changedPolicy },
      { ...original, demoRunId: otherRunId },
      { ...original, presentation: { ...presentation, audience: "another-service" } },
      { ...original, expectedOperationId: operationIds[1] },
      {
        ...original,
        expectedIntentDigest: await intentDigest(operationIds[0], {
          type: "REDEEM_DEMO_BENEFIT",
          payload: { benefitCode: "WORKSHOP" },
        }),
      },
      { ...original, challenge: await challenge(policy, 0, { nonce: "f".repeat(64) }) },
      { ...original, presentation: { ...presentation, nonce: "f".repeat(64) } },
      { ...original, presentation: { ...presentation, nullifier: "0".repeat(64) } },
      {
        ...original,
        issuerPublicParameters: { ...original.issuerPublicParameters, issuerKeyId: "other-key" },
      },
    ];
    for (const variant of variants)
      await expect(verifier.verifyPresentation(variant)).resolves.toEqual({
        valid: false,
        diagnosticCode: "PRESENTATION_REJECTED",
      });
  });

  it("rejects expired inputs and every tested envelope alteration", async () => {
    const { holder, credential, verifier, issuer } = await fixture();
    const { presentation, challenge: current } = await present(holder, credential, 0);
    const original = await verificationInput({
      operationId: operationIds[0],
      challenge: current,
      presentation,
      publicParameters: issuer.publicParameters,
    });
    const late = createBlindRsaVerifier({
      publicParameters: issuer.publicParameters,
      now: () => Date.parse("2026-09-05T12:06:00.000Z"),
    });
    await expect(late.verifyPresentation(original)).resolves.toMatchObject({ valid: false });
    await expect(
      verifier.verifyPresentation({ ...original, policy: { ...policy, status: "DISABLED" } })
    ).resolves.toMatchObject({ valid: false });
    for (const field of ["key", "prefix", "signature", "proof"]) {
      const altered = {
        ...original,
        presentation: { ...presentation, opaqueProof: flipField(presentation.opaqueProof, field) },
      };
      await expect(verifier.verifyPresentation(altered)).resolves.toEqual({
        valid: false,
        diagnosticCode: "PRESENTATION_REJECTED",
      });
    }
    const unknownField = {
      ...original,
      presentation: {
        ...presentation,
        opaqueProof: encode({ ...decode(presentation.opaqueProof), slot: 0 }),
      },
    };
    await expect(verifier.verifyPresentation(unknownField)).resolves.toMatchObject({
      valid: false,
    });
  });

  it("copies and token reordering cannot increase the credential's nullifier set", async () => {
    const { holder, credential, verifier, issuer } = await fixture();
    const decoded = decode(credential);
    const tokens = decoded.tokens as Record<string, string>[];
    const nullifiers = async (value: string) =>
      new Set(
        await Promise.all(
          [0, 1, 2].map(async (slot) => (await present(holder, value, slot)).presentation.nullifier)
        )
      );
    const original = await nullifiers(credential);
    const reordered = encode({ ...decoded, tokens: [...tokens].reverse() });
    expect(await nullifiers(reordered)).toEqual(original);
    const duplicated = encode({ ...decoded, tokens: [tokens[0], tokens[0], tokens[0]] });
    expect((await nullifiers(duplicated)).size).toBe(1);
    const extended = encode({ ...decoded, tokens: [...tokens, tokens[0]] });
    await expect(present(holder, extended, 0)).rejects.toThrow("PRESENTATION_REJECTED");
    // Swapping one token's signature onto another key yields nothing the verifier accepts.
    const first = required(tokens[0]);
    const second = required(tokens[1]);
    const swapped = encode({
      ...decoded,
      tokens: [{ ...first, signature: second.signature }, second, required(tokens[2])],
    });
    const { presentation, challenge: current } = await present(holder, swapped, 0);
    await expect(
      verifier.verifyPresentation(
        await verificationInput({
          operationId: operationIds[0],
          challenge: current,
          presentation,
          publicParameters: issuer.publicParameters,
        })
      )
    ).resolves.toEqual({ valid: false, diagnosticCode: "PRESENTATION_REJECTED" });
  });

  it("recognizes the same use and finds distinct valid uses unlinkable", async () => {
    const { holder, credential, issuer } = await fixture();
    const auditor = createTokenAuditor({ publicParameters: issuer.publicParameters });
    const inputs = await Promise.all(
      [0, 1].map(async (slot) => {
        const { presentation, challenge: current } = await present(holder, credential, slot);
        return verificationInput({
          operationId: required(operationIds[slot]),
          challenge: current,
          presentation,
          publicParameters: issuer.publicParameters,
        });
      })
    );
    const [left, right] = [required(inputs[0]), required(inputs[1])];
    await expect(auditor.testLinkability(left, left)).resolves.toEqual({
      ok: true,
      result: "SAME_USE",
      basis: "BLIND_SIGNATURE_TOKENS",
    });
    await expect(auditor.testLinkability(left, right)).resolves.toEqual({
      ok: true,
      result: "UNLINKABLE",
      basis: "BLIND_SIGNATURE_TOKENS",
    });
    const tampered = {
      ...right,
      presentation: {
        ...right.presentation,
        opaqueProof: flipField(right.presentation.opaqueProof, "proof"),
      },
    };
    await expect(auditor.testLinkability(left, tampered)).resolves.toEqual({
      ok: false,
      code: "PRESENTATION_REJECTED",
    });
  });

  it("accepts only a 2048-bit issuer key over two safe primes", () => {
    const ordinary = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
      format: "jwk",
    });
    const { kty, n, e, d, p, q, dp, dq, qi } = ordinary;
    expect(() =>
      createBlindRsaIssuer({
        issuerKeyId: policy.issuerKeyId,
        privateKey: { kty, n, e, d, p, q, dp, dq, qi },
      })
    ).toThrow();
    expect(() =>
      createBlindRsaIssuer({
        issuerKeyId: policy.issuerKeyId,
        privateKey: { ...PHASE3_ISSUER_KEY, q: PHASE3_ISSUER_KEY.p },
      })
    ).toThrow();
  });

  it("derives stable protected lookup/action keys without exposing raw inputs", async () => {
    const protection = createLookupProtection({ ledgerKey: randomHex(), actionKey: randomHex() });
    const scopeHash = await computeScopeHash(policy, sha256Hex);
    const rawNullifier = randomHex();
    const first = await protection.protectNullifier({ scopeHash, rawNullifier });
    const again = await protection.protectNullifier({ scopeHash, rawNullifier });
    expect(first).toBe(again);
    expect(first).toMatch(/^hmac-sha256:[a-f0-9]{64}$/);
    expect(first).not.toContain(rawNullifier);
    const actionKey = await protection.deriveActionKey({
      useId: operationIds[0],
      intentDigest: await intentDigest(operationIds[0], action),
    });
    expect(actionKey).toMatch(/^hmac-sha256:[a-f0-9]{64}$/);
    expect(actionKey).not.toContain(operationIds[0]);
  });

  it("exposes no hidden slot, token secret, or credential identifier in public outputs", async () => {
    const { holder, credential, verifier, issuer, prepared, issued } = await fixture();
    const { presentation, challenge: current } = await present(holder, credential, 0);
    expect(Object.keys(presentation).sort()).toEqual(
      [
        "action",
        "audience",
        "challengeId",
        "nonce",
        "opaqueProof",
        "operationId",
        "policyId",
        "policyVersion",
        "protocolVersion",
        "nullifier",
      ].sort()
    );
    expect(Object.keys(decode(presentation.opaqueProof)).sort()).toEqual([
      "bound",
      "key",
      "prefix",
      "proof",
      "signature",
      "version",
    ]);
    const verified = await verifier.verifyPresentation(
      await verificationInput({
        operationId: operationIds[0],
        challenge: current,
        presentation,
        publicParameters: issuer.publicParameters,
      })
    );
    expect(verified).toEqual({ valid: true, diagnosticCode: "VERIFIED" });
    const secrets = (decode(credential).tokens as { secret: string }[]).map(
      (token) => token.secret
    );
    const serialized = canonicalJson({
      presentation,
      verified,
      request: prepared.blindedHolderRequest,
      issued,
    });
    for (const marker of ["hiddenSlot", "secret", "credentialId", "holderId", ...secrets])
      expect(serialized).not.toContain(marker);
  });
});

import { z } from "zod";
import {
  challengeResponseSchema,
  digestSchema,
  identifierSchema,
  policySchema,
  presentationSchema,
  uuidSchema,
  type ChallengeResponse,
  type Policy,
  type Presentation,
} from "@anonlimit/contracts";
import { canonicalQuotaScope } from "@anonlimit/domain";
import { presentationBinding } from "../holder/context.js";
import { proofEnvelopeSchema } from "../holder/envelopes.js";
import { decodeBytes, decodeOpaque } from "../holder/primitives.js";
import { verify, withPrefix, type PbrsaPublicKey } from "../holder/rsa-pbssa.js";
import {
  issuerPublicKey,
  ISSUER_PROVIDER,
  possessionMessage,
  tokenMessage,
  tokenMetadata,
  tokenNullifier,
  verifyPossession,
} from "../holder/tokens.js";

export interface IssuerPublicParameters {
  readonly provider: typeof ISSUER_PROVIDER;
  readonly issuerKeyId: string;
  readonly modulus: string;
  readonly publicExponent: string;
}

export const publicParametersSchema = z.strictObject({
  provider: z.literal(ISSUER_PROVIDER),
  issuerKeyId: identifierSchema,
  modulus: z
    .string()
    .length(342)
    .regex(/^[A-Za-z0-9_-]+$/),
  publicExponent: z.literal("AQAB"),
});

export interface VerificationInput {
  policy: Policy;
  demoRunId: string;
  issuerPublicParameters: IssuerPublicParameters;
  challenge: ChallengeResponse;
  /** Loaded from the server's challenge record, never copied from an untrusted envelope. */
  expectedOperationId: string;
  expectedIntentDigest: string;
  presentation: Presentation;
}

export type VerificationResult =
  | { valid: true; diagnosticCode: "VERIFIED" }
  | {
      valid: false;
      diagnosticCode: "PRESENTATION_REJECTED" | "BOUND_EXCEEDED";
    };

export interface VerifierOptions {
  /** The issuer's public parameters; the verifier never holds the signing key. */
  readonly publicParameters: IssuerPublicParameters;
  /** Enables a private demo-only reason while the public API still returns PRESENTATION_REJECTED. */
  readonly demoMode?: boolean;
  readonly now?: () => number;
}

export function parsePublicParameters(value: unknown): {
  readonly parameters: IssuerPublicParameters;
  readonly key: PbrsaPublicKey;
} {
  const parameters = publicParametersSchema.parse(value);
  return { parameters, key: issuerPublicKey(parameters) };
}

/**
 * Checks, in order: the presentation is bound to this policy, audience, run, operation, action and
 * challenge; the nullifier is the one its token key implies; the issuer signed the token under this
 * pass's public metadata; and the holder proved possession of the token key over the context.
 * Only after all of that may a demo diagnostic name a token the issuer marked beyond the bound.
 */
export function createTokenVerifier(
  options: VerifierOptions,
  checkFreshness: boolean,
  allowBoundDiagnostic = options.demoMode === true
) {
  const { parameters: own, key } = parsePublicParameters(options.publicParameters);
  const now = options.now ?? Date.now;
  return async (input: VerificationInput): Promise<VerificationResult> => {
    try {
      const policy = policySchema.parse(input.policy);
      const demoRunId = uuidSchema.parse(input.demoRunId);
      const parameters = publicParametersSchema.parse(input.issuerPublicParameters);
      const challenge = challengeResponseSchema.parse(input.challenge);
      const presentation = presentationSchema.parse(input.presentation);
      const expectedOperationId = uuidSchema.parse(input.expectedOperationId);
      const expectedIntentDigest = digestSchema.parse(input.expectedIntentDigest);
      if (
        parameters.issuerKeyId !== own.issuerKeyId ||
        parameters.modulus !== own.modulus ||
        policy.issuerKeyId !== own.issuerKeyId ||
        presentation.policyId !== policy.id ||
        presentation.policyVersion !== policy.version ||
        presentation.audience !== policy.audience ||
        presentation.challengeId !== challenge.challengeId ||
        presentation.nonce !== challenge.nonce ||
        presentation.operationId !== expectedOperationId
      )
        throw new Error("PRESENTATION_REJECTED");

      const binding = await presentationBinding({
        policy,
        demoRunId,
        operationId: presentation.operationId,
        action: presentation.action,
        challenge,
      });
      if (
        binding.policyDigest !== challenge.policyDigest ||
        binding.intentDigest !== expectedIntentDigest
      )
        throw new Error("PRESENTATION_REJECTED");
      if (checkFreshness) {
        const time = now();
        if (
          policy.status !== "ACTIVE" ||
          !Number.isFinite(time) ||
          time < Date.parse(policy.validFrom) ||
          time >= Date.parse(policy.validUntil) ||
          time >= Date.parse(challenge.expiresAt)
        )
          throw new Error("PRESENTATION_REJECTED");
      }

      const envelope = proofEnvelopeSchema.parse(decodeOpaque(presentation.opaqueProof, 8192));
      const tokenKey = decodeBytes(envelope.key);
      if (presentation.nullifier !== (await tokenNullifier(canonicalQuotaScope(policy), tokenKey)))
        throw new Error("PRESENTATION_REJECTED");
      const info = await tokenMetadata({ policy, demoRunId, bound: envelope.bound });
      const [signed, possessed] = await Promise.all([
        verify(
          key,
          withPrefix(decodeBytes(envelope.prefix), tokenMessage(tokenKey)),
          info,
          decodeBytes(envelope.signature)
        ),
        verifyPossession(
          tokenKey,
          decodeBytes(envelope.proof),
          possessionMessage(presentation.nullifier, binding.proofContext)
        ),
      ]);
      if (!signed || !possessed) return { valid: false, diagnosticCode: "PRESENTATION_REJECTED" };
      if (envelope.bound !== "within")
        return {
          valid: false,
          diagnosticCode: allowBoundDiagnostic ? "BOUND_EXCEEDED" : "PRESENTATION_REJECTED",
        };
      return { valid: true, diagnosticCode: "VERIFIED" };
    } catch {
      return { valid: false, diagnosticCode: "PRESENTATION_REJECTED" };
    }
  };
}

import { z } from "zod";
import {
  actionSchema,
  challengeResponseSchema,
  policySchema,
  presentationSchema,
  uuidSchema,
  type Action,
  type ChallengeResponse,
  type Policy,
  type Presentation,
} from "@anonlimit/contracts";
import { canonicalQuotaScope } from "@anonlimit/domain";
import { presentationBinding, PROTOCOL_VERSION } from "../holder/context.js";
import { encodeBytes, encodeOpaque } from "../holder/primitives.js";
import { blind, finalize, prepareRandomize } from "../holder/rsa-pbssa.js";
import {
  generateTokenKey,
  possessionMessage,
  signPossession,
  tokenMessage,
  tokenMetadata,
  tokenNullifier,
  TOKEN_VERSION,
} from "../holder/tokens.js";
import { createIssuerSigner } from "../provider/signer.js";

export interface BoundTestPresentationRequest {
  policy: Policy;
  demoRunId: string;
  operationId: string;
  action: Action;
  challenge: ChallengeResponse;
}

export interface BoundTestAdapter {
  /** Presents an issuer-signed token that the issuer marked beyond the pass's bound. */
  createOutOfRangePresentation(request: BoundTestPresentationRequest): Promise<Presentation>;
}

export interface BoundTestOptions {
  readonly issuerKeyId: string;
  readonly privateKey: unknown;
  readonly now?: () => number;
}

export interface BoundaryProbeOptions extends BoundTestOptions {
  readonly demoMode: boolean;
}

const requestSchema = z.strictObject({
  policy: policySchema,
  demoRunId: uuidSchema,
  operationId: uuidSchema,
  action: actionSchema,
  challenge: challengeResponseSchema,
});

/**
 * The demo's fourth use. A real holder has three tokens and the issuer signs no more, so a fourth
 * presentation could only carry a forged or spent token. To show that the verifier refuses an
 * authentic token past the bound, this probe runs the issuer's own blind signing once under the
 * metadata `bound: "beyond"`, which ordinary issuance never uses. Enabled only for tests and the
 * explicit demo control; it never adds a token to a holder wallet.
 */
export function createBoundaryProbeAdapter(options: BoundaryProbeOptions): BoundTestAdapter {
  if (options.demoMode !== true) throw new Error("DEMO_DISABLED");
  const signer = createIssuerSigner(options);
  const now = options.now ?? Date.now;
  return {
    async createOutOfRangePresentation(request) {
      try {
        const { policy, demoRunId, operationId, action, challenge } = requestSchema.parse(request);
        const time = now();
        if (
          policy.issuerKeyId !== signer.publicParameters.issuerKeyId ||
          policy.status !== "ACTIVE" ||
          !Number.isFinite(time) ||
          time < Date.parse(policy.validFrom) ||
          time >= Date.parse(policy.validUntil)
        )
          throw new Error("PRESENTATION_REJECTED");
        const binding = await presentationBinding({
          policy,
          demoRunId,
          operationId,
          action,
          challenge,
        });
        if (challenge.policyDigest !== binding.policyDigest)
          throw new Error("PRESENTATION_REJECTED");

        const tokenKey = await generateTokenKey();
        const { prefix, prepared } = prepareRandomize(tokenMessage(tokenKey.publicKey));
        const info = await tokenMetadata({ policy, demoRunId, bound: "beyond" });
        const { blindMessage, inverse } = await blind(signer.publicKey, prepared, info);
        const signature = await finalize(
          signer.publicKey,
          prepared,
          info,
          await signer.blindSign(blindMessage, info),
          inverse
        );
        const nullifier = await tokenNullifier(canonicalQuotaScope(policy), tokenKey.publicKey);
        const proof = await signPossession(
          tokenKey.publicKey,
          tokenKey.secret,
          possessionMessage(nullifier, binding.proofContext)
        );
        return presentationSchema.parse({
          protocolVersion: PROTOCOL_VERSION,
          policyId: policy.id,
          policyVersion: policy.version,
          audience: policy.audience,
          operationId,
          challengeId: challenge.challengeId,
          nonce: challenge.nonce,
          action,
          nullifier,
          opaqueProof: encodeOpaque({
            version: TOKEN_VERSION,
            bound: "beyond",
            key: encodeBytes(tokenKey.publicKey),
            prefix: encodeBytes(prefix),
            signature: encodeBytes(signature),
            proof: encodeBytes(proof),
          }),
        });
      } catch {
        throw new Error("PRESENTATION_REJECTED");
      }
    },
  };
}

/** Test-only convenience wrapper. Runtime code must use the demo-gated factory above. */
export function createBoundTestAdapter(options: BoundTestOptions): BoundTestAdapter {
  return createBoundaryProbeAdapter({ ...options, demoMode: true });
}

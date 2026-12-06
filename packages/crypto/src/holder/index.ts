import {
  actionSchema,
  challengeResponseSchema,
  issuanceResponseSchema,
  issuerParametersResponseSchema,
  presentationSchema,
  uuidSchema,
  type Action,
  type ChallengeResponse,
  type IssuanceResponse,
  type IssuerParametersResponse,
  type Presentation,
} from "@anonlimit/contracts";
import { canonicalJson, canonicalQuotaScope } from "@anonlimit/domain";
import { presentationBinding, PROTOCOL_VERSION } from "./context.js";
import { blindSignaturesSchema, walletCredentialSchema } from "./envelopes.js";
import { decodeBytes, decodeOpaque, encodeBytes, encodeOpaque } from "./primitives.js";
import { blind, finalize, prepareRandomize } from "./rsa-pbssa.js";
import {
  generateTokenKey,
  issuerPublicKey,
  possessionMessage,
  signPossession,
  tokenMessage,
  tokenMetadata,
  tokenNullifier,
  TOKEN_VERSION,
} from "./tokens.js";

export interface PresentationRequest {
  credential: string;
  hiddenSlot: number;
  operationId: string;
  action: Action;
  challenge: ChallengeResponse;
}

/**
 * One blind issuance in flight. The token keys, prefixes and blinding inverses stay in this
 * closure; only `blindedHolderRequest` is sent, and the issuer never sees what it signs.
 */
export interface PreparedIssuance {
  readonly demoRunId: string;
  readonly blindedHolderRequest: string;
  /** Unblinds and verifies every signature, then returns the wallet's local credential. */
  finalize(response: IssuanceResponse): Promise<string>;
}

export interface HolderAdapter {
  prepareIssuance(parameters: IssuerParametersResponse): Promise<PreparedIssuance>;
  createPresentation(request: PresentationRequest): Promise<Presentation>;
}

function sameJson(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

export function createTokenHolder(): HolderAdapter {
  return {
    async prepareIssuance(input) {
      const parameters = issuerParametersResponseSchema.parse(input);
      const key = issuerPublicKey(parameters.issuer);
      const info = await tokenMetadata({
        policy: parameters.policy,
        demoRunId: parameters.demoRunId,
        bound: "within",
      });
      const tokens = await Promise.all(
        Array.from({ length: parameters.policy.maxUses }, async () => {
          const tokenKey = await generateTokenKey();
          const { prefix, prepared } = prepareRandomize(tokenMessage(tokenKey.publicKey));
          const blinded = await blind(key, prepared, info);
          return { ...tokenKey, prefix, prepared, ...blinded };
        })
      );
      let used = false;
      return {
        demoRunId: parameters.demoRunId,
        blindedHolderRequest: encodeOpaque({
          version: TOKEN_VERSION,
          blindMessages: tokens.map((token) => encodeBytes(token.blindMessage)),
        }),
        async finalize(raw) {
          if (used) throw new Error("ISSUANCE_FAILED");
          used = true;
          const response = issuanceResponseSchema.parse(raw);
          // A reset between the two requests means the issuer signed for another run.
          if (response.demoRunId !== parameters.demoRunId) throw new Error("ISSUANCE_RUN_CHANGED");
          if (!sameJson(response.policy, parameters.policy)) throw new Error("ISSUANCE_FAILED");
          const signed = blindSignaturesSchema.parse(decodeOpaque(response.blindSignatures, 4096));
          if (signed.blindSignatures.length !== tokens.length) throw new Error("ISSUANCE_FAILED");
          const finished = await Promise.all(
            tokens.map(async (token, index) => {
              const signature = await finalize(
                key,
                token.prepared,
                info,
                decodeBytes(signed.blindSignatures[index] ?? ""),
                token.inverse
              );
              return {
                key: encodeBytes(token.publicKey),
                secret: encodeBytes(token.secret),
                prefix: encodeBytes(token.prefix),
                signature: encodeBytes(signature),
              };
            })
          );
          return encodeOpaque(
            walletCredentialSchema.parse({
              version: TOKEN_VERSION,
              policy: parameters.policy,
              demoRunId: parameters.demoRunId,
              issuer: parameters.issuer,
              tokens: finished,
            })
          );
        },
      };
    },

    async createPresentation(request) {
      try {
        const credential = walletCredentialSchema.parse(decodeOpaque(request.credential, 262144));
        if (
          !Number.isInteger(request.hiddenSlot) ||
          request.hiddenSlot < 0 ||
          request.hiddenSlot >= credential.policy.maxUses
        )
          throw new Error("PRESENTATION_REJECTED");
        const token = credential.tokens[request.hiddenSlot];
        if (!token) throw new Error("PRESENTATION_REJECTED");
        const action = actionSchema.parse(request.action);
        const challenge = challengeResponseSchema.parse(request.challenge);
        const operationId = uuidSchema.parse(request.operationId);
        const binding = await presentationBinding({
          ...credential,
          operationId,
          action,
          challenge,
        });
        if (challenge.policyDigest !== binding.policyDigest)
          throw new Error("PRESENTATION_REJECTED");
        const publicKey = decodeBytes(token.key);
        const nullifier = await tokenNullifier(canonicalQuotaScope(credential.policy), publicKey);
        const proof = await signPossession(
          publicKey,
          decodeBytes(token.secret),
          possessionMessage(nullifier, binding.proofContext)
        );
        return presentationSchema.parse({
          protocolVersion: PROTOCOL_VERSION,
          policyId: credential.policy.id,
          policyVersion: credential.policy.version,
          audience: credential.policy.audience,
          operationId,
          challengeId: challenge.challengeId,
          nonce: challenge.nonce,
          action,
          nullifier,
          opaqueProof: encodeOpaque({
            version: TOKEN_VERSION,
            bound: "within",
            key: token.key,
            prefix: token.prefix,
            signature: token.signature,
            proof: encodeBytes(proof),
          }),
        });
      } catch {
        throw new Error("PRESENTATION_REJECTED");
      }
    },
  };
}

export { sha256Hex } from "./primitives.js";

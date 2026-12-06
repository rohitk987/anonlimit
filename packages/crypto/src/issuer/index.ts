import { z } from "zod";
import {
  blindedHolderRequestSchema,
  issuanceResponseSchema,
  policySchema,
  uuidSchema,
  type IssuanceResponse,
  type IssuerKey,
  type Policy,
} from "@anonlimit/contracts";
import { blindedRequestSchema } from "../holder/envelopes.js";
import { decodeBytes, decodeOpaque, encodeBytes, encodeOpaque } from "../holder/primitives.js";
import { PBRSA_ALGORITHM } from "../holder/rsa-pbssa.js";
import { tokenMetadata, TOKEN_VERSION } from "../holder/tokens.js";
import { createIssuerSigner } from "../provider/signer.js";
import type { IssuerPublicParameters } from "../provider/verify.js";

export interface IssuanceInput {
  policy: Policy;
  demoRunId: string;
  /** The holder's blinded token messages, one per allowed use. */
  blindedHolderRequest: string;
}
export interface IssuerAdapter {
  readonly publicParameters: IssuerPublicParameters;
  /** The public key a wallet blinds against, in the issuance contract's shape. */
  readonly issuerKey: IssuerKey;
  issueAnonymousCredential(input: IssuanceInput): Promise<IssuanceResponse>;
}
export interface IssuerOptions {
  readonly issuerKeyId: string;
  /** The issuer's RSA private key as a JWK over two safe primes. */
  readonly privateKey: unknown;
  readonly now?: () => number;
}
const inputSchema = z.strictObject({
  policy: policySchema,
  demoRunId: uuidSchema,
  blindedHolderRequest: blindedHolderRequestSchema,
});

/**
 * Blind issuance: signs exactly `maxUses` blinded token messages under the pass's public metadata
 * (scope, policy digest, run, bound "within"). It sees blinded values only, so it cannot recognise
 * the tokens later, and it keeps no record of what it signed: the bound is the count it signs.
 */
export function createBlindRsaIssuer(options: IssuerOptions): IssuerAdapter {
  const signer = createIssuerSigner(options);
  const now = options.now ?? Date.now;
  const keyId = signer.publicParameters.issuerKeyId;
  return {
    publicParameters: signer.publicParameters,
    issuerKey: Object.freeze({
      keyId,
      algorithm: PBRSA_ALGORITHM,
      modulus: signer.publicParameters.modulus,
      publicExponent: "AQAB",
    }),
    async issueAnonymousCredential(input) {
      try {
        const { policy, demoRunId, blindedHolderRequest } = inputSchema.parse(input);
        const time = now();
        if (
          policy.issuerKeyId !== keyId ||
          policy.status !== "ACTIVE" ||
          !Number.isFinite(time) ||
          time < Date.parse(policy.validFrom) ||
          time >= Date.parse(policy.validUntil)
        )
          throw new Error("ISSUANCE_FAILED");
        const request = blindedRequestSchema.parse(decodeOpaque(blindedHolderRequest, 4096));
        if (request.blindMessages.length !== policy.maxUses) throw new Error("ISSUANCE_FAILED");
        const info = await tokenMetadata({ policy, demoRunId, bound: "within" });
        const signatures = [];
        for (const blindMessage of request.blindMessages)
          signatures.push(encodeBytes(await signer.blindSign(decodeBytes(blindMessage), info)));
        return issuanceResponseSchema.parse({
          protocolVersion: "AnonLimit/v1",
          demoRunId,
          policy,
          blindSignatures: encodeOpaque({ version: TOKEN_VERSION, blindSignatures: signatures }),
        });
      } catch {
        throw new Error("ISSUANCE_FAILED");
      }
    },
  };
}
export type { IssuerPublicParameters } from "../provider/verify.js";

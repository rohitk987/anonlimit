import { z } from "zod";
import { issuerKeySchema, policySchema, uuidSchema } from "@anonlimit/contracts";

const base64url = (bytes: number) =>
  z
    .string()
    .length(Math.ceil((bytes * 4) / 3))
    .regex(/^[A-Za-z0-9_-]+$/);

export const tokenKeySchema = base64url(65);
export const tokenSecretSchema = base64url(32);
export const tokenPrefixSchema = base64url(32);
export const tokenSignatureSchema = base64url(256);
export const possessionProofSchema = base64url(64);
export const blindElementSchema = base64url(256);

/** Holder-only: never leaves the browser wallet. One token per allowed use. */
export const walletCredentialSchema = z
  .strictObject({
    version: z.literal("pbrsa-tokens/v1"),
    policy: policySchema,
    demoRunId: uuidSchema,
    issuer: issuerKeySchema,
    tokens: z
      .array(
        z.strictObject({
          key: tokenKeySchema,
          secret: tokenSecretSchema,
          prefix: tokenPrefixSchema,
          signature: tokenSignatureSchema,
        })
      )
      .min(1)
      .max(100),
  })
  .refine((value) => value.tokens.length === value.policy.maxUses);

/** Sent to the issuer: blinded token messages only, never the keys or prefixes behind them. */
export const blindedRequestSchema = z.strictObject({
  version: z.literal("pbrsa-tokens/v1"),
  blindMessages: z.array(blindElementSchema).min(1).max(8),
});

export const blindSignaturesSchema = z.strictObject({
  version: z.literal("pbrsa-tokens/v1"),
  blindSignatures: z.array(blindElementSchema).min(1).max(8),
});

// One token, its issuer signature and a possession proof leave the holder. No slot or pass identifier.
export const proofEnvelopeSchema = z.strictObject({
  version: z.literal("pbrsa-tokens/v1"),
  bound: z.enum(["within", "beyond"]),
  key: tokenKeySchema,
  prefix: tokenPrefixSchema,
  signature: tokenSignatureSchema,
  proof: possessionProofSchema,
});

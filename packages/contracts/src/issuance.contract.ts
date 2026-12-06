import { z } from "zod";
import {
  blindedHolderRequestSchema,
  blindSignaturesSchema,
  identifierSchema,
  policyReferenceSchema,
  protocolVersionSchema,
  uuidSchema,
} from "./primitives.js";
import { policySchema } from "./policy.contract.js";

/** RSA partially blind signatures, RSAPBSSA-SHA384-PSS-Randomized, over a 2048-bit modulus. */
export const issuerKeySchema = z.strictObject({
  keyId: identifierSchema,
  algorithm: z.literal("RSAPBSSA-SHA384-PSS-Randomized"),
  modulus: z
    .string()
    .length(342)
    .regex(/^[A-Za-z0-9_-]+$/),
  publicExponent: z.literal("AQAB"),
});
/** Everything a wallet needs to blind its tokens for the active run. The run is server-owned. */
export const issuerParametersResponseSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  demoRunId: uuidSchema,
  policy: policySchema,
  issuer: issuerKeySchema,
});
export const issuanceRequestSchema = policyReferenceSchema.extend({
  protocolVersion: protocolVersionSchema,
  blindedHolderRequest: blindedHolderRequestSchema,
});
export const issuanceResponseSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  demoRunId: uuidSchema,
  blindSignatures: blindSignaturesSchema,
  policy: policySchema,
});
export type IssuerKey = z.infer<typeof issuerKeySchema>;
export type IssuerParametersResponse = z.infer<typeof issuerParametersResponseSchema>;
export type IssuanceRequest = z.infer<typeof issuanceRequestSchema>;
export type IssuanceResponse = z.infer<typeof issuanceResponseSchema>;

import { deriveActionKey, deriveNullifierKey } from "@anonlimit/domain";
import { hex64Schema } from "@anonlimit/contracts";
import { hmacSha256Hex, sha256Hex } from "../holder/primitives.js";
import {
  createTokenVerifier,
  type VerificationInput,
  type VerificationResult,
  type VerifierOptions,
} from "../provider/verify.js";

export interface VerifierAdapter {
  verifyPresentation(input: VerificationInput): Promise<VerificationResult>;
}

/** Verifies presentations with the issuer's public key only; it never holds the signing key. */
export function createBlindRsaVerifier(options: VerifierOptions): VerifierAdapter {
  return { verifyPresentation: createTokenVerifier(options, true) };
}

/** Keep independently configured ledger/action keys in a server-only closure. */
export function createLookupProtection(keys: { ledgerKey: string; actionKey: string }) {
  if (
    !hex64Schema.safeParse(keys.ledgerKey).success ||
    !hex64Schema.safeParse(keys.actionKey).success
  )
    throw new Error("CONFIGURATION_INVALID");
  const ledgerKey = keys.ledgerKey;
  const actionKey = keys.actionKey;
  return {
    protectNullifier: (input: { scopeHash: string; rawNullifier: string }) =>
      deriveNullifierKey(input, ledgerKey, hmacSha256Hex),
    deriveActionKey: (input: { useId: string; intentDigest: string }) =>
      deriveActionKey(input, actionKey, hmacSha256Hex),
  };
}
export {
  parsePublicParameters,
  publicParametersSchema,
  type IssuerPublicParameters,
  type VerificationInput,
  type VerificationResult,
  type VerifierOptions,
} from "../provider/verify.js";
export { sha256Hex };

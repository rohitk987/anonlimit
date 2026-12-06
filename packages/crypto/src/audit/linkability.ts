import { canonicalQuotaScope } from "@anonlimit/domain";
import {
  createTokenVerifier,
  type VerificationInput,
  type VerifierOptions,
} from "../provider/verify.js";

export type LinkabilityResult =
  | { ok: true; result: "SAME_USE" | "UNLINKABLE"; basis: "BLIND_SIGNATURE_TOKENS" }
  | { ok: false; code: "PRESENTATION_REJECTED" };
export interface AuditAdapter {
  testLinkability(a: VerificationInput, b: VerificationInput): Promise<LinkabilityResult>;
}

/**
 * Compares two accepted presentations. Both must still verify (freshness aside: an accepted proof
 * may since have expired). The same token yields the same nullifier and is SAME_USE. Distinct
 * tokens are UNLINKABLE: each is an independent key the issuer signed blind, so nothing in either
 * presentation, the issuance transcript or the issuer's key connects them.
 */
export function createTokenAuditor(
  options: Pick<VerifierOptions, "publicParameters">
): AuditAdapter {
  const verifyBinding = createTokenVerifier(options, false, false);
  return {
    async testLinkability(a, b) {
      try {
        const left = structuredClone(a);
        const right = structuredClone(b);
        const results = await Promise.all([verifyBinding(left), verifyBinding(right)]);
        if (results.some((result) => !result.valid))
          return { ok: false, code: "PRESENTATION_REJECTED" };
        const sameUse =
          left.demoRunId === right.demoRunId &&
          canonicalQuotaScope(left.policy) === canonicalQuotaScope(right.policy) &&
          left.presentation.nullifier === right.presentation.nullifier;
        return {
          ok: true,
          result: sameUse ? "SAME_USE" : "UNLINKABLE",
          basis: "BLIND_SIGNATURE_TOKENS",
        };
      } catch {
        return { ok: false, code: "PRESENTATION_REJECTED" };
      }
    },
  };
}

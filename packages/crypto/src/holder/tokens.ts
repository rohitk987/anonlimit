import { type Policy } from "@anonlimit/contracts";
import { canonicalJson, canonicalQuotaScope, computePolicyDigest } from "@anonlimit/domain";
import {
  bytesToInt,
  intToBytes,
  MODULUS_BYTES,
  PREFIX_BYTES,
  type PbrsaPublicKey,
} from "./rsa-pbssa.js";
import { decodeBytes, encodeBytes, sha256Hex } from "./primitives.js";

// Shared token encodings. Each use of a pass is one token: a fresh P-256 key whose public half the
// issuer blind-signed under the pass's public metadata. The holder proves possession of the private
// half over the presentation context; the nullifier is a hash of the public half under the scope.

export const TOKEN_VERSION = "pbrsa-tokens/v1";
export const ISSUER_PROVIDER = "RSAPBSSA_SHA384_V1";
/** Ordinary tokens are issued "within" the pass's bound; only the demo boundary probe holds "beyond". */
export type TokenBound = "within" | "beyond";

const encoder = new TextEncoder();
const ECDSA_IMPORT = { name: "ECDSA", namedCurve: "P-256" } as const;
const ECDSA_SIGN = { name: "ECDSA", hash: "SHA-256" } as const;
const POINT_BYTES = 65;
const COORDINATE_BYTES = 32;
const SIGNATURE_BYTES = 64;

export interface IssuerKey {
  readonly modulus: string;
  readonly publicExponent: string;
}

/** The issuer's public key from its base64url modulus and exponent; only 2048-bit moduli. */
export function issuerPublicKey(key: IssuerKey): PbrsaPublicKey {
  const modulus = decodeBytes(key.modulus);
  const exponent = decodeBytes(key.publicExponent);
  if (modulus.length !== MODULUS_BYTES || (modulus[0] ?? 0) < 0x80 || exponent.length > 8)
    throw new Error("ISSUER_KEY_INVALID");
  const n = bytesToInt(modulus);
  const e = bytesToInt(exponent);
  if (e !== 65537n || n % 2n === 0n) throw new Error("ISSUER_KEY_INVALID");
  return { n, e };
}

export function encodeIssuerKey(key: PbrsaPublicKey): IssuerKey {
  return {
    modulus: encodeBytes(intToBytes(key.n, MODULUS_BYTES)),
    publicExponent: encodeBytes(intToBytes(key.e, 3)),
  };
}

/** The partially blind signature's public metadata: what every token of this pass is bound to. */
export async function tokenMetadata(input: {
  readonly policy: Policy;
  readonly demoRunId: string;
  readonly bound: TokenBound;
}): Promise<Uint8Array<ArrayBuffer>> {
  return encoder.encode(
    canonicalJson({
      domain: "AnonLimit/pass/v1",
      scope: canonicalQuotaScope(input.policy),
      policyDigest: await computePolicyDigest(input.policy, sha256Hex),
      demoRunId: input.demoRunId,
      bound: input.bound,
    })
  );
}

/** The signed message: the token's public key, behind a domain separator. */
export function tokenMessage(key: Uint8Array): Uint8Array<ArrayBuffer> {
  return encoder.encode(canonicalJson({ domain: "AnonLimit/token/v1", key: encodeBytes(key) }));
}

/** One stable nullifier per token and scope; it reveals nothing about the pass it came from. */
export function tokenNullifier(scope: string, key: Uint8Array): Promise<string> {
  return sha256Hex(
    canonicalJson({ domain: "AnonLimit/nullifier/v1", scope, key: encodeBytes(key) })
  );
}

export function possessionMessage(
  nullifier: string,
  proofContext: string
): Uint8Array<ArrayBuffer> {
  return encoder.encode(
    canonicalJson({ domain: "AnonLimit/presentation/v1", nullifier, proofContext })
  );
}

export async function generateTokenKey(): Promise<{
  readonly publicKey: Uint8Array<ArrayBuffer>;
  readonly secret: Uint8Array<ArrayBuffer>;
}> {
  const pair = await globalThis.crypto.subtle.generateKey(ECDSA_IMPORT, true, ["sign", "verify"]);
  const publicKey = new Uint8Array(await globalThis.crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await globalThis.crypto.subtle.exportKey("jwk", pair.privateKey);
  if (!jwk.d) throw new Error("TOKEN_KEY_UNAVAILABLE");
  return { publicKey, secret: decodeBytes(jwk.d) };
}

function coordinates(key: Uint8Array): { readonly x: string; readonly y: string } {
  if (key.length !== POINT_BYTES || key[0] !== 0x04) throw new Error("PRESENTATION_REJECTED");
  return {
    x: encodeBytes(key.slice(1, 1 + COORDINATE_BYTES)),
    y: encodeBytes(key.slice(1 + COORDINATE_BYTES)),
  };
}

export async function signPossession(
  publicKey: Uint8Array,
  secret: Uint8Array,
  message: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
  if (secret.length !== COORDINATE_BYTES) throw new Error("PRESENTATION_REJECTED");
  const key = await globalThis.crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", ...coordinates(publicKey), d: encodeBytes(secret), ext: false },
    ECDSA_IMPORT,
    false,
    ["sign"]
  );
  return new Uint8Array(await globalThis.crypto.subtle.sign(ECDSA_SIGN, key, message));
}

export async function verifyPossession(
  publicKey: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
  message: Uint8Array<ArrayBuffer>
): Promise<boolean> {
  if (signature.length !== SIGNATURE_BYTES) return false;
  coordinates(publicKey);
  const key = await globalThis.crypto.subtle.importKey("raw", publicKey, ECDSA_IMPORT, false, [
    "verify",
  ]);
  return globalThis.crypto.subtle.verify(ECDSA_SIGN, key, signature, message);
}

export const TOKEN_SIZES = Object.freeze({
  key: POINT_BYTES,
  secret: COORDINATE_BYTES,
  prefix: PREFIX_BYTES,
  token: MODULUS_BYTES,
  proof: SIGNATURE_BYTES,
});

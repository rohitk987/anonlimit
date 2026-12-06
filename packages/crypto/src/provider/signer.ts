import {
  checkPrimeSync,
  constants,
  createPrivateKey,
  privateDecrypt,
  type KeyObject,
} from "node:crypto";
import { z } from "zod";
import { identifierSchema } from "@anonlimit/contracts";
import { decodeBytes, encodeBytes } from "../holder/primitives.js";
import {
  bytesToInt,
  derivePublicKey,
  intToBytes,
  modInverse,
  modPow,
  MODULUS_BYTES,
  type PbrsaPublicKey,
} from "../holder/rsa-pbssa.js";
import { encodeIssuerKey, ISSUER_PROVIDER } from "../holder/tokens.js";
import type { IssuerPublicParameters } from "./verify.js";

// Server only. The issuer's RSA key: a 2048-bit modulus over two safe primes, as the partially
// blind construction requires so every metadata-derived exponent is invertible.

const part = z.string().regex(/^[A-Za-z0-9_-]+$/);
export const issuerPrivateKeySchema = z.strictObject({
  kty: z.literal("RSA"),
  n: part,
  e: part,
  d: part,
  p: part,
  q: part,
  dp: part,
  dq: part,
  qi: part,
});

export interface IssuerSigner {
  readonly publicKey: PbrsaPublicKey;
  readonly publicParameters: IssuerPublicParameters;
  /** BlindSign: s = m^d' mod n under the metadata-derived key, then s^e' = m is checked. */
  blindSign(blindMessage: Uint8Array, info: Uint8Array): Promise<Uint8Array<ArrayBuffer>>;
}

function minimal(value: bigint): string {
  const length = Math.max(1, Math.ceil(value.toString(16).length / 2));
  return encodeBytes(intToBytes(value, length));
}

function isSafePrime(value: bigint): boolean {
  return checkPrimeSync(value) && checkPrimeSync((value - 1n) / 2n);
}

export function createIssuerSigner(input: {
  readonly issuerKeyId: string;
  readonly privateKey: unknown;
}): IssuerSigner {
  const issuerKeyId = identifierSchema.parse(input.issuerKeyId);
  const jwk = issuerPrivateKeySchema.parse(input.privateKey);
  const modulus = decodeBytes(jwk.n);
  const [n, e, d, p, q] = [jwk.n, jwk.e, jwk.d, jwk.p, jwk.q].map((value) =>
    bytesToInt(decodeBytes(value))
  ) as [bigint, bigint, bigint, bigint, bigint];
  const phi = (p - 1n) * (q - 1n);
  if (
    modulus.length !== MODULUS_BYTES ||
    (modulus[0] ?? 0) < 0x80 ||
    e !== 65537n ||
    p === q ||
    p * q !== n ||
    (d * e) % phi !== 1n ||
    !isSafePrime(p) ||
    !isSafePrime(q)
  )
    throw new Error("ISSUER_KEY_INVALID");
  const publicKey: PbrsaPublicKey = { n, e };
  const publicParameters: IssuerPublicParameters = Object.freeze({
    provider: ISSUER_PROVIDER,
    issuerKeyId,
    ...encodeIssuerKey(publicKey),
  });
  const qInverse = modInverse(q, p);
  if (qInverse === null) throw new Error("ISSUER_KEY_INVALID");

  // One derived key per metadata value (in practice one per demo run), kept briefly.
  const derived = new Map<string, { readonly key: KeyObject; readonly exponent: bigint }>();
  async function derivedKey(info: Uint8Array) {
    const label = encodeBytes(info);
    const cached = derived.get(label);
    if (cached) return cached;
    const { e: exponent } = await derivePublicKey(publicKey, info);
    const privateExponent = modInverse(exponent, phi);
    if (privateExponent === null || qInverse === null) throw new Error("SIGNING_FAILURE");
    const key = createPrivateKey({
      key: {
        kty: "RSA",
        n: jwk.n,
        e: minimal(exponent),
        d: minimal(privateExponent),
        p: jwk.p,
        q: jwk.q,
        dp: minimal(privateExponent % (p - 1n)),
        dq: minimal(privateExponent % (q - 1n)),
        qi: minimal(qInverse),
      },
      format: "jwk",
    });
    if (derived.size >= 16) derived.delete(derived.keys().next().value ?? "");
    const entry = { key, exponent };
    derived.set(label, entry);
    return entry;
  }

  return Object.freeze({
    publicKey,
    publicParameters,
    async blindSign(blindMessage: Uint8Array, info: Uint8Array) {
      if (blindMessage.length !== MODULUS_BYTES) throw new Error("SIGNING_FAILURE");
      const m = bytesToInt(blindMessage);
      if (m === 0n || m >= n) throw new Error("SIGNING_FAILURE");
      const { key, exponent } = await derivedKey(info);
      // OpenSSL's raw private operation: constant time, with its own blinding and CRT checks.
      const signature = new Uint8Array(
        privateDecrypt({ key, padding: constants.RSA_NO_PADDING }, blindMessage)
      );
      if (modPow(bytesToInt(signature), exponent, n) !== m) throw new Error("SIGNING_FAILURE");
      return signature;
    },
  });
}

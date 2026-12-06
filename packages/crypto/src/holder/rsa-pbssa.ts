// RSA partially blind signatures with public metadata (draft-irtf-cfrg-partially-blind-rsa-02),
// instantiated as RSAPBSSA-SHA384-PSS-Randomized: SHA-384, MGF1 with SHA-384, a 48-byte salt and a
// 32-byte random message prefix. Browser-safe: WebCrypto for hashing and HKDF, BigInt for the RSA
// public operations. The signer's private operation lives in the server-only issuer module.

export const PBRSA_ALGORITHM = "RSAPBSSA-SHA384-PSS-Randomized";
export const MODULUS_BYTES = 256;
export const SALT_BYTES = 48;
export const PREFIX_BYTES = 32;
const HASH_BYTES = 48;
const encoder = new TextEncoder();

export interface PbrsaPublicKey {
  readonly n: bigint;
  readonly e: bigint;
}

export function bytesToInt(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value;
}

export function intToBytes(value: bigint, length: number): Uint8Array<ArrayBuffer> {
  if (value < 0n) throw new Error("PBRSA_INVALID_INPUT");
  const bytes = new Uint8Array(length);
  let rest = value;
  for (let index = length - 1; index >= 0; index--) {
    bytes[index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  if (rest !== 0n) throw new Error("PBRSA_INVALID_INPUT");
  return bytes;
}

export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let square = ((base % modulus) + modulus) % modulus;
  let rest = exponent;
  while (rest > 0n) {
    if (rest & 1n) result = (result * square) % modulus;
    square = (square * square) % modulus;
    rest >>= 1n;
  }
  return result;
}

/** The inverse of a modulo m, or null when gcd(a, m) is not 1. */
export function modInverse(a: bigint, m: bigint): bigint | null {
  let [oldR, r] = [((a % m) + m) % m, m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const quotient = oldR / r;
    [oldR, r] = [r, oldR - quotient * r];
    [oldS, s] = [s, oldS - quotient * s];
  }
  if (oldR !== 1n) return null;
  return ((oldS % m) + m) % m;
}

function gcd(a: bigint, b: bigint): bigint {
  let [x, y] = [a, b];
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function concat(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function sha384(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-384", bytes));
}

async function hkdfSha384(
  ikm: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await globalThis.crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-384", salt, info },
    key,
    length * 8
  );
  return new Uint8Array(bits);
}

async function mgf1(
  seed: Uint8Array<ArrayBuffer>,
  length: number
): Promise<Uint8Array<ArrayBuffer>> {
  const blocks: Uint8Array[] = [];
  for (let counter = 0; blocks.length * HASH_BYTES < length; counter++)
    blocks.push(await sha384(concat(seed, intToBytes(BigInt(counter), 4))));
  return concat(...blocks).slice(0, length);
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

/** A uniform integer in [1, n), by rejection sampling. */
function randomBelow(n: bigint): bigint {
  for (;;) {
    const candidate = bytesToInt(randomBytes(MODULUS_BYTES));
    if (candidate > 0n && candidate < n) return candidate;
  }
}

/** msg_prime = "msg" || I2OSP(len(info), 4) || info || msg: the metadata is part of what is signed. */
export function metadataMessage(info: Uint8Array, message: Uint8Array): Uint8Array<ArrayBuffer> {
  return concat(encoder.encode("msg"), intToBytes(BigInt(info.length), 4), info, message);
}

/** DerivePublicKey: a per-metadata exponent e' from HKDF over the metadata, keyed by n. */
export async function derivePublicKey(
  key: PbrsaPublicKey,
  info: Uint8Array
): Promise<PbrsaPublicKey> {
  const lambda = MODULUS_BYTES / 2;
  const expanded = await hkdfSha384(
    concat(encoder.encode("key"), info, new Uint8Array([0])),
    intToBytes(key.n, MODULUS_BYTES),
    encoder.encode("PBRSA"),
    lambda + 16
  );
  expanded[0] = (expanded[0] ?? 0) & 0x3f;
  expanded[lambda - 1] = (expanded[lambda - 1] ?? 0) | 0x01;
  return { n: key.n, e: bytesToInt(expanded.slice(0, lambda)) };
}

/** EMSA-PSS-ENCODE (RFC 8017, 9.1.1) for a 2047-bit encoding, SHA-384 and a 48-byte salt. */
export async function emsaPssEncode(
  message: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> {
  if (salt.length !== SALT_BYTES) throw new Error("PBRSA_INVALID_INPUT");
  const length = MODULUS_BYTES;
  const mHash = await sha384(message);
  const h = await sha384(concat(new Uint8Array(8), mHash, salt));
  const db = concat(
    new Uint8Array(length - SALT_BYTES - HASH_BYTES - 2),
    new Uint8Array([1]),
    salt
  );
  const mask = await mgf1(h, length - HASH_BYTES - 1);
  const masked = db.map((byte, index) => byte ^ (mask[index] ?? 0));
  masked[0] = (masked[0] ?? 0) & 0x7f;
  return concat(masked, h, new Uint8Array([0xbc]));
}

/** EMSA-PSS-VERIFY (RFC 8017, 9.1.2) for the same parameters. */
async function emsaPssVerify(
  message: Uint8Array<ArrayBuffer>,
  encoded: Uint8Array<ArrayBuffer>
): Promise<boolean> {
  const length = MODULUS_BYTES;
  if (encoded.length !== length || encoded[length - 1] !== 0xbc) return false;
  const masked = encoded.slice(0, length - HASH_BYTES - 1);
  const h = encoded.slice(length - HASH_BYTES - 1, length - 1);
  if (((masked[0] ?? 0) & 0x80) !== 0) return false;
  const mask = await mgf1(h, length - HASH_BYTES - 1);
  const db = masked.map((byte, index) => byte ^ (mask[index] ?? 0));
  db[0] = (db[0] ?? 0) & 0x7f;
  const padding = length - HASH_BYTES - SALT_BYTES - 2;
  for (let index = 0; index < padding; index++) if (db[index] !== 0) return false;
  if (db[padding] !== 0x01) return false;
  const salt = db.slice(db.length - SALT_BYTES);
  const expected = await sha384(concat(new Uint8Array(8), await sha384(message), salt));
  let difference = 0;
  for (let index = 0; index < HASH_BYTES; index++)
    difference |= (expected[index] ?? 0) ^ (h[index] ?? 0);
  return difference === 0;
}

export interface BlindResult {
  readonly blindMessage: Uint8Array<ArrayBuffer>;
  readonly inverse: bigint;
}

/** Blind (draft section 4.2). `salt` and `r` are injectable only so the draft's vectors can run. */
export async function blind(
  key: PbrsaPublicKey,
  message: Uint8Array,
  info: Uint8Array,
  fixed: { readonly salt?: Uint8Array<ArrayBuffer>; readonly r?: bigint } = {}
): Promise<BlindResult> {
  const encoded = await emsaPssEncode(
    metadataMessage(info, message),
    fixed.salt ?? randomBytes(SALT_BYTES)
  );
  const m = bytesToInt(encoded);
  if (gcd(m, key.n) !== 1n) throw new Error("PBRSA_INVALID_INPUT");
  const r = fixed.r ?? randomBelow(key.n);
  const inverse = modInverse(r, key.n);
  if (inverse === null) throw new Error("PBRSA_BLINDING_ERROR");
  const derived = await derivePublicKey(key, info);
  const z = (m * modPow(r, derived.e, key.n)) % key.n;
  return { blindMessage: intToBytes(z, MODULUS_BYTES), inverse };
}

/** RSASSA-PSS-VERIFY under the metadata-derived key: the token check a verifier runs. */
export async function verify(
  key: PbrsaPublicKey,
  message: Uint8Array,
  info: Uint8Array,
  signature: Uint8Array
): Promise<boolean> {
  if (signature.length !== MODULUS_BYTES) return false;
  const s = bytesToInt(signature);
  if (s >= key.n) return false;
  const derived = await derivePublicKey(key, info);
  const encoded = intToBytes(modPow(s, derived.e, key.n), MODULUS_BYTES);
  return emsaPssVerify(metadataMessage(info, message), encoded);
}

/** Finalize (draft section 4.4): unblind, then refuse a signature that does not verify. */
export async function finalize(
  key: PbrsaPublicKey,
  message: Uint8Array,
  info: Uint8Array,
  blindSignature: Uint8Array,
  inverse: bigint
): Promise<Uint8Array<ArrayBuffer>> {
  if (blindSignature.length !== MODULUS_BYTES) throw new Error("PBRSA_INVALID_SIGNATURE");
  const z = bytesToInt(blindSignature);
  if (z >= key.n) throw new Error("PBRSA_INVALID_SIGNATURE");
  const signature = intToBytes((z * inverse) % key.n, MODULUS_BYTES);
  if (!(await verify(key, message, info, signature))) throw new Error("PBRSA_INVALID_SIGNATURE");
  return signature;
}

/** PrepareRandomize: a fresh 32-byte prefix, so the signed message is never chosen by the signer. */
export function prepareRandomize(message: Uint8Array): {
  readonly prefix: Uint8Array<ArrayBuffer>;
  readonly prepared: Uint8Array<ArrayBuffer>;
} {
  const prefix = randomBytes(PREFIX_BYTES);
  return { prefix, prepared: concat(prefix, message) };
}

export function withPrefix(prefix: Uint8Array, message: Uint8Array): Uint8Array<ArrayBuffer> {
  if (prefix.length !== PREFIX_BYTES) throw new Error("PBRSA_INVALID_INPUT");
  return concat(prefix, message);
}

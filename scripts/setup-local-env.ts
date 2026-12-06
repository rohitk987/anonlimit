import { checkPrimeSync, generatePrimeSync, randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
const secret = () => randomBytes(32).toString("hex");
const owner = secret(),
  api = secret(),
  worker = secret(),
  action = secret();
const values = {
  NODE_ENV: "development",
  DEMO_MODE: "true",
  API_PORT: "4000",
  ACTION_PORT: "4100",
  WEB_ORIGIN: "http://localhost:5173",
  POSTGRES_DB: "anonlimit",
  POSTGRES_USER: "migration_owner",
  POSTGRES_PASSWORD: owner,
  API_DB_PASSWORD: api,
  WORKER_DB_PASSWORD: worker,
  ACTION_DB_PASSWORD: action,
  DATABASE_URL_MIGRATION: `postgresql://migration_owner:${owner}@postgres:5432/anonlimit`,
  DATABASE_URL_API: `postgresql://verifier_api:${api}@postgres:5432/anonlimit`,
  DATABASE_URL_WORKER: `postgresql://verifier_worker:${worker}@postgres:5432/anonlimit`,
  DATABASE_URL_ACTION: `postgresql://action_service:${action}@postgres:5432/anonlimit`,
  VERIFIER_LEDGER_HMAC_KEY: secret(),
  VERIFIER_ACTION_HMAC_KEY: secret(),
  ACTION_SERVICE_URL: "http://action-simulator:4100",
  ACTION_SERVICE_TOKEN: secret(),
  OPAQUE_CRYPTO_PROVIDER: "rsa-pbssa",
  ISSUER_KEY_ID: "demo-issuer-v1",
  ISSUER_PRIVATE_KEY_PATH: "/run/secrets/issuer-private.jwk",
  ISSUER_PUBLIC_PARAMETERS_PATH: "/run/secrets/issuer-public.json",
  OUTBOX_POLL_MS: "1000",
  LOG_LEVEL: "info",
  VITE_API_BASE_URL: "http://localhost:4000",
  VITE_DEMO_MODE: "true",
};
/**
 * The issuer's RSA key for partially blind signatures: a 2048-bit modulus over two safe primes, so
 * every metadata-derived exponent has an inverse. Written as a JWK; the public half separately.
 */
function issuerKey(): { readonly privateJwk: object; readonly publicParameters: object } {
  const encode = (value: bigint) => {
    const hex = value.toString(16);
    return Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex").toString("base64url");
  };
  const inverse = (a: bigint, m: bigint) => {
    let [oldR, r, oldS, s] = [a % m, m, 1n, 0n];
    while (r !== 0n) {
      const quotient = oldR / r;
      [oldR, r] = [r, oldR - quotient * r];
      [oldS, s] = [s, oldS - quotient * s];
    }
    return ((oldS % m) + m) % m;
  };
  const safePrime = () => {
    const prime = generatePrimeSync(1024, { safe: true, bigint: true });
    if (!checkPrimeSync((prime - 1n) / 2n)) throw new Error("SAFE_PRIME_FAILED");
    return prime;
  };
  for (;;) {
    const p = safePrime();
    const q = safePrime();
    const n = p * q;
    // Keep exactly 2048 bits: the encoding length and the derived exponent size depend on it.
    if (p === q || n.toString(2).length !== 2048) continue;
    const e = 65537n;
    const d = inverse(e, (p - 1n) * (q - 1n));
    return {
      privateJwk: {
        kty: "RSA",
        n: encode(n),
        e: encode(e),
        d: encode(d),
        p: encode(p),
        q: encode(q),
        dp: encode(d % (p - 1n)),
        dq: encode(d % (q - 1n)),
        qi: encode(inverse(q, p)),
      },
      publicParameters: {
        provider: "RSAPBSSA_SHA384_V1",
        issuerKeyId: "demo-issuer-v1",
        modulus: Buffer.from(n.toString(16).padStart(512, "0"), "hex").toString("base64url"),
        publicExponent: "AQAB",
      },
    };
  }
}

Promise.all([
  writeFile(
    ".env",
    Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n") + "\n",
    { flag: "wx", mode: 0o600 }
  ),
  mkdir("secrets", { recursive: true }).then(async () => {
    const { privateJwk, publicParameters } = issuerKey();
    await writeFile("secrets/issuer-private.jwk", JSON.stringify(privateJwk) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    await writeFile("secrets/issuer-public.json", JSON.stringify(publicParameters) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  }),
])
  .then(() => {
    process.stdout.write("Created ignored local environment and issuer material.\n");
  })
  .catch(() => {
    process.stderr.write("Local setup was not created. Existing files are never overwritten.\n");
    process.exitCode = 1;
  });

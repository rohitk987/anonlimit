import { readFile } from "node:fs/promises";
import { getApiEnv, getInsightsAiEnv } from "@anonlimit/config/server";
import { createBlindRsaIssuer } from "@anonlimit/crypto/issuer";
import {
  createBlindRsaVerifier,
  createLookupProtection,
  parsePublicParameters,
  sha256Hex,
} from "@anonlimit/crypto/verifier";
import { createBoundaryProbeAdapter, createTokenAuditor } from "@anonlimit/crypto/audit";
import { createVerifierDatabase } from "@anonlimit/db/verifier";
import { DEFAULT_POLICY_ID, DEFAULT_POLICY_VERSION } from "@anonlimit/db/seed";
import { createApp } from "./app.js";
import { createLostAckFaultController } from "./modules/demo/fault-controller.js";
import { createActionSimulatorResetClient } from "./modules/internal/action-simulator-client.js";
import { createActionSimulatorEvidenceClient } from "./modules/internal/action-simulator-client.js";
import { createDemoResetController } from "./modules/demo/reset-demo.js";
import { createEvidenceController } from "./modules/evidence/evidence-controller.js";
import { createEventStreamController } from "./modules/events/events-controller.js";
import { createProtocolService } from "./modules/protocol/index.js";
import { createDemoBoundaryController } from "./modules/demo/boundary-controller.js";
import { createAiNarrator } from "./modules/insights/ai-narrator.js";

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("CONFIGURATION_INVALID");
  }
}

async function main(): Promise<void> {
  const config = getApiEnv();
  const database = createVerifierDatabase(config.databaseUrl);
  const [privateKeyText, publicParametersText] = await Promise.all([
    readFile(config.issuerPrivateKeyPath, "utf8"),
    readFile(config.issuerPublicParametersPath, "utf8"),
  ]);
  const privateKey = parseJson(privateKeyText);
  // The issuer validates its key (2048-bit modulus over two safe primes) before it signs anything.
  const issuer = createBlindRsaIssuer({ issuerKeyId: config.issuerKeyId, privateKey });
  const { parameters: publicParameters } = parsePublicParameters(parseJson(publicParametersText));
  if (
    publicParameters.issuerKeyId !== config.issuerKeyId ||
    publicParameters.modulus !== issuer.publicParameters.modulus ||
    publicParameters.publicExponent !== issuer.publicParameters.publicExponent
  )
    throw new Error("CONFIGURATION_INVALID");
  // Verification and the audit need only the public parameters.
  const verifier = createBlindRsaVerifier({ publicParameters, demoMode: config.demoMode });
  const lookupProtection = createLookupProtection({
    ledgerKey: config.verifierLedgerHmacKey,
    actionKey: config.verifierActionHmacKey,
  });
  const audit = createTokenAuditor({ publicParameters });
  const protocol = createProtocolService({
    repository: database,
    issuer,
    verifier,
    lookupProtection,
    sha256Hex,
  });
  const faultController = createLostAckFaultController(database);
  const resetController = createDemoResetController({
    repository: database,
    actionClient: createActionSimulatorResetClient({
      actionServiceUrl: config.actionServiceUrl,
      actionServiceToken: config.actionServiceToken,
    }),
    policyId: DEFAULT_POLICY_ID,
    policyVersion: DEFAULT_POLICY_VERSION,
  });
  const evidenceController = createEvidenceController({
    aiNarrator: createAiNarrator(config.demoMode ? getInsightsAiEnv() : undefined),
    repository: database,
    actionClient: createActionSimulatorEvidenceClient({
      actionServiceUrl: config.actionServiceUrl,
      actionServiceToken: config.actionServiceToken,
    }),
    auditAdapter: audit,
    issuerPublicParameters: issuer.publicParameters,
    lookupProtection,
    sha256Hex,
  });
  const eventController = createEventStreamController(database);
  const boundaryController = config.demoMode
    ? createDemoBoundaryController({
        repository: database,
        protocol,
        probeAdapter: createBoundaryProbeAdapter({
          issuerKeyId: config.issuerKeyId,
          privateKey,
          demoMode: config.demoMode,
        }),
        policyId: DEFAULT_POLICY_ID,
        policyVersion: DEFAULT_POLICY_VERSION,
      })
    : undefined;
  const app = createApp(
    config,
    database.check,
    protocol,
    faultController,
    resetController,
    evidenceController,
    eventController,
    boundaryController
  );
  app.addHook("onClose", () => database.close());
  const stop = () => {
    void app.close().catch(() => {
      process.stderr.write("SHUTDOWN_FAILED\n");
      process.exitCode = 1;
    });
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    await app.listen({ host: "0.0.0.0", port: config.port });
  } catch {
    await app.close();
    throw new Error("STARTUP_FAILED");
  }
}
main().catch(() => {
  process.stderr.write("STARTUP_FAILED\n");
  process.exitCode = 1;
});

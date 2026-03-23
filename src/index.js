const { createApp } = require("./create-app.js");
const {
  createSimulatedSettlementGateway,
} = require("./create-simulated-settlement-gateway.js");

function readNumberEnv(name, fallbackValue) {
  const rawValue = process.env[name];

  if (rawValue === undefined) {
    return fallbackValue;
  }

  const parsedValue = Number(rawValue);
  return Number.isFinite(parsedValue) ? parsedValue : fallbackValue;
}

async function startServer() {
  const app = createApp({
    maxAttempts: readNumberEnv("MAX_ATTEMPTS", 3),
    retryDelayMs: readNumberEnv("RETRY_DELAY_MS", 50),
    settlementGateway: createSimulatedSettlementGateway({
      delayMs: readNumberEnv("SETTLEMENT_DELAY_MS", 20),
      failuresBeforeSuccess: readNumberEnv("SETTLEMENT_FAILURES_BEFORE_SUCCESS", 0),
      alwaysFail: process.env.SETTLEMENT_ALWAYS_FAIL === "true",
    }),
  });

  const baseUrl = await app.start();
  console.log(`Pix server running at ${baseUrl}`);
  return { app, baseUrl };
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  startServer,
};

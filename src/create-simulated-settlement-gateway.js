const { setTimeout: delay } = require("node:timers/promises");

function createSimulatedSettlementGateway(options = {}) {
  const delayMs = options.delayMs ?? 20;
  const failuresBeforeSuccess = options.failuresBeforeSuccess ?? 0;
  const alwaysFail = options.alwaysFail ?? false;
  let attempts = 0;

  return async function simulatedSettlementGateway({ transferId }) {
    attempts += 1;
    await delay(delayMs);

    if (alwaysFail || attempts <= failuresBeforeSuccess) {
      throw new Error("settlement_temporarily_unavailable");
    }

    return {
      settlementId: `settlement-${transferId}`,
      attempts,
    };
  };
}

module.exports = {
  createSimulatedSettlementGateway,
};

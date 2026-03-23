const assert = require("node:assert/strict");
const test = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");

function loadCreateApp() {
  try {
    return require("../src/create-app.js").createApp;
  } catch {
    return null;
  }
}

test("exposes a factory to create the Pix app", () => {
  assert.equal(typeof loadCreateApp(), "function");
});

async function startApp(overrides = {}) {
  const createApp = loadCreateApp();
  assert.equal(typeof createApp, "function");

  const app = createApp({
    maxAttempts: 3,
    retryDelayMs: 5,
    ...overrides,
  });

  assert.equal(typeof app.start, "function");
  assert.equal(typeof app.stop, "function");

  const baseUrl = await app.start();
  return { app, baseUrl };
}

async function fetchTransfer(baseUrl, transferId) {
  const response = await fetch(`${baseUrl}/pix-transfers/${transferId}`);
  const body = await response.json();
  return { response, body };
}

async function postTransfer(baseUrl, { idempotencyKey, payload }) {
  const startedAt = performance.now();
  const response = await fetch(`${baseUrl}/pix-transfers`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": idempotencyKey,
    },
    body: JSON.stringify(payload),
  });
  const durationMs = performance.now() - startedAt;
  const body = await response.json();
  return { response, body, durationMs };
}

async function waitForStatus(baseUrl, transferId, expectedStatus) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const { body } = await fetchTransfer(baseUrl, transferId);

    if (body.status === expectedStatus) {
      return body;
    }

    await delay(10);
  }

  assert.fail(`status ${expectedStatus} was not observed`);
}

test("accepts a Pix transfer request and eventually completes it", async (t) => {
  const { app, baseUrl } = await startApp({
    settlementGateway: async ({ transferId }) => ({
      settlementId: `settlement-${transferId}`,
    }),
  });

  t.after(async () => {
    await app.stop();
  });

  const { response: createResponse, body: createdTransfer } = await postTransfer(
    baseUrl,
    {
      idempotencyKey: "pix-001",
      payload: {
      fromAccountId: "acct-origin",
      toPixKey: "destino@pix.com",
      amount: 125.5,
      description: "Pagamento",
      },
    },
  );

  assert.equal(createResponse.status, 202);
  assert.equal(typeof createdTransfer.transferId, "string");
  assert.equal(createdTransfer.status, "RECEIVED");

  const completedTransfer = await waitForStatus(
    baseUrl,
    createdTransfer.transferId,
    "COMPLETED",
  );

  assert.equal(completedTransfer.attempts, 1);
  assert.equal(completedTransfer.lastError, null);
});

test("reuses the same transfer when the idempotency key is repeated", async (t) => {
  let gatewayCalls = 0;
  const { app, baseUrl } = await startApp({
    settlementGateway: async ({ transferId }) => {
      gatewayCalls += 1;
      return { settlementId: `settlement-${transferId}` };
    },
  });

  t.after(async () => {
    await app.stop();
  });

  const payload = {
      fromAccountId: "acct-origin",
      toPixKey: "destino@pix.com",
      amount: 99.9,
  };

  const { response: firstResponse, body: firstTransfer } = await postTransfer(
    baseUrl,
    {
      idempotencyKey: "pix-idempotent-001",
      payload,
    },
  );
  const { response: secondResponse, body: secondTransfer } = await postTransfer(
    baseUrl,
    {
      idempotencyKey: "pix-idempotent-001",
      payload,
    },
  );

  assert.equal(firstResponse.status, 202);
  assert.equal(secondResponse.status, 202);

  assert.equal(firstTransfer.transferId, secondTransfer.transferId);

  const completedTransfer = await waitForStatus(
    baseUrl,
    firstTransfer.transferId,
    "COMPLETED",
  );

  assert.equal(completedTransfer.attempts, 1);
  assert.equal(gatewayCalls, 1);
});

test("rejects transfer creation when the idempotency key is missing", async (t) => {
  const { app, baseUrl } = await startApp();

  t.after(async () => {
    await app.stop();
  });

  const response = await fetch(`${baseUrl}/pix-transfers`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      fromAccountId: "acct-origin",
      toPixKey: "destino@pix.com",
      amount: 42,
    }),
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "idempotency_key_required",
  });
});

test("keeps the API available while retrying a transient settlement failure", async (t) => {
  let gatewayCalls = 0;
  const { app, baseUrl } = await startApp({
    retryDelayMs: 10,
    settlementGateway: async ({ transferId }) => {
      gatewayCalls += 1;
      await delay(30);

      if (gatewayCalls < 3) {
        throw new Error("settlement_temporarily_unavailable");
      }

      return { settlementId: `settlement-${transferId}` };
    },
  });

  t.after(async () => {
    await app.stop();
  });

  const { response: createResponse, body: createdTransfer, durationMs } =
    await postTransfer(baseUrl, {
      idempotencyKey: "pix-retry-001",
      payload: {
        fromAccountId: "acct-origin",
        toPixKey: "retry@pix.com",
        amount: 30,
      },
    });

  assert.equal(createResponse.status, 202);
  assert.equal(createdTransfer.status, "RECEIVED");
  assert.ok(durationMs < 50, `expected fast API acceptance, got ${durationMs}ms`);

  const completedTransfer = await waitForStatus(
    baseUrl,
    createdTransfer.transferId,
    "COMPLETED",
  );

  assert.equal(completedTransfer.attempts, 3);
  assert.equal(completedTransfer.lastError, null);
  assert.equal(gatewayCalls, 3);
});

test("marks the transfer as failed after exhausting retries without rejecting the request", async (t) => {
  const { app, baseUrl } = await startApp({
    retryDelayMs: 10,
    settlementGateway: async () => {
      await delay(20);
      throw new Error("settlement_offline");
    },
  });

  t.after(async () => {
    await app.stop();
  });

  const { response: createResponse, body: createdTransfer, durationMs } =
    await postTransfer(baseUrl, {
      idempotencyKey: "pix-failure-001",
      payload: {
        fromAccountId: "acct-origin",
        toPixKey: "falha@pix.com",
        amount: 77,
      },
    });

  assert.equal(createResponse.status, 202);
  assert.ok(durationMs < 50, `expected fast API acceptance, got ${durationMs}ms`);

  const failedTransfer = await waitForStatus(
    baseUrl,
    createdTransfer.transferId,
    "FAILED_RETRY_EXHAUSTED",
  );

  assert.equal(failedTransfer.attempts, 3);
  assert.equal(failedTransfer.lastError, "settlement_offline");
});

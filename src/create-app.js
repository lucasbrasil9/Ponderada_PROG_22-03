const http = require("node:http");
const { randomUUID } = require("node:crypto");

function json(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "content-type": "application/json",
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let rawBody = "";

    request.on("data", (chunk) => {
      rawBody += chunk;
    });

    request.on("end", () => {
      try {
        resolve(rawBody ? JSON.parse(rawBody) : {});
      } catch (error) {
        reject(error);
      }
    });

    request.on("error", reject);
  });
}

function hasValidPayload(payload) {
  return (
    typeof payload.fromAccountId === "string" &&
    payload.fromAccountId.length > 0 &&
    typeof payload.toPixKey === "string" &&
    payload.toPixKey.length > 0 &&
    typeof payload.amount === "number" &&
    Number.isFinite(payload.amount) &&
    payload.amount > 0
  );
}

function createApp(options = {}) {
  const maxAttempts = options.maxAttempts ?? 3;
  const retryDelayMs = options.retryDelayMs ?? 25;
  const settlementGateway =
    options.settlementGateway ??
    (async ({ transferId }) => ({ settlementId: transferId }));
  const transfers = new Map();
  const transfersByIdempotencyKey = new Map();
  const queue = [];
  let server = null;
  let processingScheduled = false;

  function enqueueTransfer(transferId) {
    queue.push(transferId);

    if (!processingScheduled) {
      processingScheduled = true;
      setImmediate(processQueue);
    }
  }

  async function processQueue() {
    processingScheduled = false;

    while (queue.length > 0) {
      const transferId = queue.shift();
      const transfer = transfers.get(transferId);

      if (!transfer || transfer.status === "COMPLETED") {
        continue;
      }

      transfer.status = "PROCESSING";
      transfer.updatedAt = new Date().toISOString();
      transfer.attempts += 1;

      try {
        const result = await settlementGateway(transfer);

        transfer.status = "COMPLETED";
        transfer.lastError = null;
        transfer.settlementId = result.settlementId;
        transfer.updatedAt = new Date().toISOString();
      } catch (error) {
        transfer.lastError = error.message;
        transfer.updatedAt = new Date().toISOString();

        if (transfer.attempts < maxAttempts) {
          transfer.status = "RETRYING";
          setTimeout(() => {
            enqueueTransfer(transferId);
          }, retryDelayMs);
          continue;
        }

        transfer.status = "FAILED_RETRY_EXHAUSTED";
      }
    }
  }

  async function handleCreateTransfer(request, response) {
    const payload = await readJsonBody(request);
    const idempotencyKey = request.headers["idempotency-key"];

    if (!idempotencyKey) {
      json(response, 400, { error: "idempotency_key_required" });
      return;
    }

    if (!hasValidPayload(payload)) {
      json(response, 400, { error: "invalid_transfer_payload" });
      return;
    }

    if (transfersByIdempotencyKey.has(idempotencyKey)) {
      const existingTransferId = transfersByIdempotencyKey.get(idempotencyKey);
      const existingTransfer = transfers.get(existingTransferId);

      json(response, 202, {
        transferId: existingTransfer.transferId,
        status: existingTransfer.status,
      });
      return;
    }

    const now = new Date().toISOString();
    const transferId = randomUUID();
    const transfer = {
      transferId,
      idempotencyKey,
      status: "RECEIVED",
      attempts: 0,
      lastError: null,
      createdAt: now,
      updatedAt: now,
      fromAccountId: payload.fromAccountId,
      toPixKey: payload.toPixKey,
      amount: payload.amount,
      description: payload.description ?? null,
    };

    transfers.set(transferId, transfer);
    transfersByIdempotencyKey.set(idempotencyKey, transferId);
    enqueueTransfer(transferId);

    json(response, 202, {
      transferId,
      status: transfer.status,
    });
  }

  async function handleRequest(request, response) {
    const requestUrl = new URL(request.url, "http://127.0.0.1");

    if (request.method === "POST" && requestUrl.pathname === "/pix-transfers") {
      try {
        await handleCreateTransfer(request, response);
      } catch {
        json(response, 400, { error: "invalid_json" });
      }
      return;
    }

    if (request.method === "GET" && requestUrl.pathname.startsWith("/pix-transfers/")) {
      const transferId = requestUrl.pathname.split("/").pop();
      const transfer = transfers.get(transferId);

      if (!transfer) {
        json(response, 404, { error: "transfer_not_found" });
        return;
      }

      json(response, 200, transfer);
      return;
    }

    json(response, 404, { error: "route_not_found" });
  }

  return {
    async start() {
      if (server) {
        const address = server.address();
        return `http://127.0.0.1:${address.port}`;
      }

      server = http.createServer((request, response) => {
        handleRequest(request, response);
      });

      await new Promise((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
      });

      const address = server.address();
      return `http://127.0.0.1:${address.port}`;
    },
    async stop() {
      if (!server) {
        return;
      }

      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });

      server = null;
    },
  };
}

module.exports = {
  createApp,
};

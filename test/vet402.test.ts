// Optional vet402 gate on buy (x402) before the agent wallet signs.
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { generatePrivateKey } from "viem/accounts";
import { tempDataDir } from "./tempDir.js";

delete process.env.SIM;
process.env.DATA_DIR = tempDataDir("mandate-vet402-");
process.env.AGENT_PRIVATE_KEY = generatePrivateKey();
process.env.ATTRIBUTION_CODE = "celo_test00000001";
process.env.BUY_MAX_USD_PER_DAY = "10";
delete process.env.VET402_API_KEY;

const { checkBeforePay } = await import("../src/kit/vet402.js");
const chain = await import("../src/kit/chain.js");
(chain.publicClient as { readContract: unknown }).readContract = async () => 1_000_000n;

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const PAY_TO = "0x20faAca5F980E29639A0FCC6dcA6988E18ed333B";
const TX = `0x${"ab".repeat(32)}`;
const RESOURCE_ID = "1888bce2f285".padEnd(64, "0");

let decision = "ALLOW";
const vetCalls: { url: string; auth?: string }[] = [];
let signed = 0;

function wantsPayment(req: IncomingMessage): boolean {
  return !!(req.headers["payment-signature"] || req.headers["x-payment"]);
}

function send402(res: ServerResponse, resourceUrl: string) {
  const paymentRequired = {
    x402Version: 2,
    error: "Payment required",
    resource: { url: resourceUrl, description: "Paid call", mimeType: "application/json" },
    accepts: [{
      scheme: "exact",
      network: "eip155:42220",
      amount: "10000",
      asset: USDT,
      payTo: PAY_TO,
      maxTimeoutSeconds: 300,
      extra: { name: "Tether USD", version: "1" },
    }],
  };
  res.writeHead(402, {
    "content-type": "application/json",
    "payment-required": Buffer.from(JSON.stringify(paymentRequired)).toString("base64"),
  });
  res.end(JSON.stringify({ error: "payment_required" }));
}

const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const u = req.url ?? "";
  if (u.startsWith("/api/v1/")) {
    vetCalls.push({ url: u, auth: req.headers.authorization });
    if (u.startsWith("/api/v1/resolve")) {
      const q = new URL(u, "http://x").searchParams.get("q") ?? "";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          q.endsWith("/chainstack/celo")
            ? { resource: { resource_id: RESOURCE_ID } }
            : { endpoints: [{ canonical_url: q, method: "GET", resource_id: RESOURCE_ID }] },
        ),
      );
      return;
    }
    if (decision === "DOWN") {
      res.writeHead(503, { "content-type": "application/json" });
      res.end("{}");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ recommendation: decision }));
    return;
  }
  if (u.includes("/cencori/")) {
    if (!wantsPayment(req)) {
      send402(res, `${base}${u}`);
      return;
    }
    signed++;
    res.writeHead(200, {
      "content-type": "application/json",
      "payment-response": Buffer.from(JSON.stringify({ transaction: TX })).toString("base64"),
    });
    res.end(JSON.stringify({ choices: [{ message: { content: "{}" } }] }));
    return;
  }
  if (!wantsPayment(req)) {
    send402(res, `${base}${u}`);
    return;
  }
  signed++;
  const receipt = Buffer.from(JSON.stringify({ success: true, transaction: TX, network: "eip155:42220" })).toString("base64");
  res.writeHead(200, { "content-type": "application/json", "payment-response": receipt });
  res.end(JSON.stringify([{ jsonrpc: "2.0", id: 1, result: "0x1" }]));
});

let base = "";
let url = "";
let rpcBatch: (calls: { method: string; params: unknown[] }[]) => Promise<unknown[]>;
let llm: (system: string, user: string) => Promise<string>;

before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  url = `${base}/chainstack/celo`;
  process.env.BUY_GATEWAY = base;
  process.env.VET402_API = `${base}/api/v1`;
  ({ rpcBatch, llm } = await import("../src/kit/buy.js"));
});
after(() => server.close());

const rpc = () => rpcBatch([{ method: "eth_blockNumber", params: [] }]);

test("without VET402_API_KEY, vet402 is never asked and the call is paid as before", async () => {
  const before = signed;
  const r = await rpc();
  assert.ok(Array.isArray(r));
  assert.equal(signed, before + 1);
  assert.equal(vetCalls.length, 0);
});

test("vet402 BLOCK stops the call before anything is signed", async () => {
  process.env.VET402_API_KEY = "test-key";
  decision = "BLOCK";
  const before = signed;
  await assert.rejects(rpc(), /vet402 BLOCK/);
  assert.equal(signed, before, "nothing is signed");
  assert.ok(vetCalls.some((c) => c.url === `/api/v1/resolve?method=POST&q=${encodeURIComponent(url)}` && !c.auth));
});

test("vet402 ALLOW lets the call through, asked with the key, for this URL as a payer", async () => {
  process.env.VET402_API_KEY = "test-key";
  decision = "ALLOW";
  vetCalls.length = 0;
  const before = signed;
  const r = await rpc();
  assert.ok(Array.isArray(r));
  assert.equal(signed, before + 1);
  const asked = vetCalls.find((c) => c.url.startsWith(`/api/v1/resources/${RESOURCE_ID}/decision`));
  assert.ok(asked, "the decision was requested");
  assert.match(asked.url, /role=payer/);
  assert.equal(asked.auth, "Bearer test-key");
});

test("vet402 unreachable does not stop the call", async () => {
  process.env.VET402_API_KEY = "test-key";
  decision = "DOWN";
  vetCalls.length = 0;
  const before = signed;
  const r = await rpc();
  assert.ok(Array.isArray(r));
  assert.equal(signed, before + 1);
  assert.ok(vetCalls.length > 0, "vet402 was asked");
});

test("with no POST record for the URL, another method's record is not used and the call is paid", async () => {
  process.env.VET402_API_KEY = "test-key";
  decision = "BLOCK";
  vetCalls.length = 0;
  const chat = `${base}/cencori/v1/chat/completions`;
  assert.deepEqual(await checkBeforePay(chat, "POST"), { checked: false, note: "vet402: method mismatch (only GET on record)" });
  const before = signed;
  const out = await llm("sys", "user");
  assert.equal(out, "{}");
  assert.equal(signed, before + 1);
  assert.ok(!vetCalls.some((c) => c.url.includes("/decision")), "no decision is asked for");
});
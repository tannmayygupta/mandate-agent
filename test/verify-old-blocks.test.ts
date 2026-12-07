// Public RPCs refuse blocks far behind head ("block is more than 10064 blocks behind head"), which made `npm run verify` fail a day after the
// run. The evidence-date check may take the block's timestamp from a second source, but it must never be skipped: both sources failing is a FAIL,
// and a date before the block is a FAIL whichever source supplied the timestamp.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { verifyRun, type ProofClient, type RunEvidence } from "../src/core/chainProof.js";

const A = "0x00000000000000000000000000000000000000a1" as const;
const H = "0x" + "11".repeat(32) as `0x${string}`;
const run = (date: string): RunEvidence => ({
  version: 1, runId: "t", date, network: "celo-sepolia", chainId: 11142220, router: A, owner: A, desk: A, fromBlock: 1,
  txs: [{ label: "release X", step: "release", hash: H, via: "altana", group: "X" }], payouts: [{ payee: A, token: A, amount: "1", ref: H, tx: H, currency: "X" }],
} as unknown as RunEvidence);

// every method the verifier calls answers or throws; only the two we care about are meaningful
function client(blockErr?: string): ProofClient {
  const base: Record<string, unknown> = {
    getChainId: async () => 11142220,
    getContractEvents: async () => [],
    getLogs: async () => [],
    getCode: async () => undefined,
    getTransactionReceipt: async () => ({ status: "success", logs: [], blockNumber: 1000n }),
    getBlock: async () => { if (blockErr) throw new Error(blockErr); return { timestamp: 1_000n }; },
  };
  return new Proxy(base, { get: (t, k: string) => t[k] ?? (async () => { throw new Error(`unstubbed ${k}`); }) }) as unknown as ProofClient;
}
const NAME = "evidence date is not before its last transaction";
const check = (v: Awaited<ReturnType<typeof verifyRun>>) => v.checks.find((c) => c.name === NAME)!;
const OLD = "block is more than 10064 blocks behind head";

describe("evidence-date check when the RPC no longer serves the block", () => {
  test("the RPC answers: it is used, and the source says so", async () => {
    const c = check(await verifyRun(client(), run(new Date(2_000_000).toISOString())));
    assert.equal(c.ok, true);
    assert.match(c.detail, /from the RPC/);
  });

  test("the RPC refuses an old block and the explorer answers: the check passes and names the explorer", async () => {
    const c = check(await verifyRun(client(OLD), run(new Date(2_000_000).toISOString()), { blockTime: async () => 1_000 }));
    assert.equal(c.ok, true);
    assert.match(c.detail, /from the explorer/);
  });

  test("a date BEFORE the block still fails with the fallback source", async () => {
    const c = check(await verifyRun(client(OLD), run(new Date(500_000).toISOString()), { blockTime: async () => 1_000 }));
    assert.equal(c.ok, false);
  });

  test("the RPC refuses and there is no second source: FAIL, never skipped", async () => {
    const c = check(await verifyRun(client(OLD), run(new Date(2_000_000).toISOString())));
    assert.equal(c.ok, false);
    assert.match(c.detail, /more than 10064 blocks behind head/);
  });

  test("both sources fail: FAIL and both reasons are shown", async () => {
    const c = check(await verifyRun(client(OLD), run(new Date(2_000_000).toISOString()), { blockTime: async () => { throw new Error("explorer answered 503"); } }));
    assert.equal(c.ok, false);
    assert.match(c.detail, /behind head/);
    assert.match(c.detail, /explorer also failed: explorer answered 503/);
  });

  test("the explorer is not consulted when the RPC answers", async () => {
    let asked = false;
    await verifyRun(client(), run(new Date(2_000_000).toISOString()), { blockTime: async () => { asked = true; return 0; } });
    assert.equal(asked, false);
  });
});

// Self Agent ID on the wire: a REAL SelfAgent (the SDK's own signer) signs requests; our gate and the Gateway route accept or refuse them.
// Only the on-chain registry lookup is replaced by a table (it needs mainnet and a real passport); signature recovery uses the SDK's
// own signing digest, so what is proven here is the wire format: raw body bytes, method, path + query, freshness, replay.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, recoverMessageAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { SelfAgent, computeSigningMessage } from "@selfxyz/agent-sdk";

process.env.SIM = "1";
process.env.RETRY_BASE_MS = "1";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-self-"));

const { db } = await import("../src/kit/store.js");
const { SimPort } = await import("../src/core/simPort.js");
const { deriveConfig } = await import("../src/core/setup.js");
const { createApp, hashToken } = await import("../src/app.js");
const { selfIdentityGate } = await import("../src/gateway/identity.js");
const { PersonLimiter } = await import("../src/gateway/limits.js");
type Mandate = import("../src/kit/store.js").Mandate;
type VerifierLike = import("../src/gateway/identity.js").VerifierLike;

const A = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const OWNER = A(0xa001), DESK = A(0xde5c), ROUTER = A(0x7007);
const json = async (r: Response) => r.json() as Promise<any>;

/** the registry, as a table: agent address -> (agent id, person). Everything else is the SDK's real signing scheme. */
function registryVerifier(table: Map<string, { agentId: bigint; nullifier: bigint; agentCount: bigint }>, clock = () => Date.now()): VerifierLike & { calls: number } {
  const seen = new Set<string>();
  const v = {
    calls: 0,
    async verify(p: Parameters<VerifierLike["verify"]>[0]) {
      v.calls++;
      const none = { agentAddress: "", agentId: 0n, agentCount: 0n, nullifier: 0n };
      if (Math.abs(clock() - Number(p.timestamp)) > 300_000) return { ...none, valid: false, error: "Timestamp too old or too far in the future" };
      if (seen.has(p.signature)) return { ...none, valid: false, error: "Replay detected" };
      const digest = computeSigningMessage(p.timestamp, p.method, p.url, p.body) as Hex;
      const addr = await recoverMessageAddress({ message: { raw: digest }, signature: p.signature as Hex });
      const rec = table.get(addr.toLowerCase());
      if (!rec) return { ...none, agentAddress: addr, valid: false, error: "Agent not verified on-chain" };
      seen.add(p.signature);
      return { valid: true, agentAddress: addr, ...rec };
    },
  };
  return v;
}

function world(id: string, verifier: VerifierLike, max = 5) {
  const port = new SimPort({ owner: OWNER, desk: DESK, router: ROUTER });
  const mandate: Mandate = {
    id, createdAt: 0, ownerWallet: OWNER, label: "Acme", status: "active", tokenHash: hashToken(`t-${id}`),
    payees: [{ id: "ada", label: "Ada", address: A(10), currency: "NGN", maxPerPayoutUsd: 300 }],
    dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: port.clock + 30 * 86_400,
  };
  db.mandates[id] = mandate;
  port.applyConfig(deriveConfig(mandate, DESK, port.tokens, { NGN: 1500 }));
  port.credit(port.usdt, OWNER, 10_000_000_000n);
  const limiter = new PersonLimiter({}, { maxProposalsPerDay: max, maxUsd6PerDay: 1_000_000_000n });
  const app = createApp({ mode: "sim", network: "simulation", portFor: () => port, gateway: { identity: selfIdentityGate({ verifier }), limiter } });
  return { app, mandate, port };
}
const newAgent = () => { const key = generatePrivateKey(); return { key, agent: new SelfAgent({ privateKey: key, network: "mainnet" }), address: privateKeyToAccount(key).address }; };
const post = async (w: ReturnType<typeof world>, who: { agent: SelfAgent }, body: string, path = `/gateway/proposals/${w.mandate.id}`) => {
  const headers = await who.agent.signRequest("POST", `http://gateway.test${path}`, body);
  return w.app.request(path, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body });
};
const BODY = JSON.stringify({ text: "Ada,40" });

describe("a real signed Self request through the Gateway", () => {
  test("a registered agent's signature is accepted; the proposal records the person and says it came through Self", async () => {
    const a = newAgent();
    const v = registryVerifier(new Map([[a.address.toLowerCase(), { agentId: 11n, nullifier: 777n, agentCount: 1n }]]));
    const w = world("self_ok", v);
    const r = await post(w, a, BODY);
    assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
    const b = await json(r);
    assert.equal(b.plan.proposedBy.via, "self");
    assert.equal(b.plan.proposedBy.agentId, "11");
    assert.equal(db.plans[b.plan.id].proposedBy?.nullifier, "777");
  });

  test("the signature covers the raw bytes: a body edited after signing is refused", async () => {
    const a = newAgent();
    const w = world("self_body", registryVerifier(new Map([[a.address.toLowerCase(), { agentId: 12n, nullifier: 778n, agentCount: 1n }]])));
    const headers = await a.agent.signRequest("POST", `http://gateway.test/gateway/proposals/${w.mandate.id}`, BODY);
    const tampered = JSON.stringify({ text: "Ada,40", extra: 1 }); // different bytes, same meaning
    const r = await w.app.request(`/gateway/proposals/${w.mandate.id}`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: tampered });
    assert.equal(r.status, 401);
    assert.equal((await json(r)).refused.layer, "gateway:identity");
    // whitespace-only change: same JSON, different bytes: also refused (a re-serialised body would not verify either)
    const spaced = JSON.stringify({ text: "Ada,40" }, null, 2);
    const r2 = await w.app.request(`/gateway/proposals/${w.mandate.id}`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: spaced });
    assert.equal(r2.status, 401);
  });

  test("the signature covers the path: a request signed for one mandate cannot be replayed at another", async () => {
    const a = newAgent();
    const table = new Map([[a.address.toLowerCase(), { agentId: 13n, nullifier: 779n, agentCount: 1n }]]);
    const w1 = world("self_path_a", registryVerifier(table));
    const headers = await a.agent.signRequest("POST", "http://gateway.test/gateway/proposals/self_path_a", BODY);
    const w2 = world("self_path_b", registryVerifier(table));
    const r = await w2.app.request("/gateway/proposals/self_path_b", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: BODY });
    assert.equal(r.status, 401);
    void w1;
  });

  test("a valid signature from an agent with no human proof (not registered) is turned away", async () => {
    const stranger = newAgent();
    const w = world("self_stranger", registryVerifier(new Map()));
    const r = await post(w, stranger, BODY);
    assert.equal(r.status, 401);
    const b = await json(r);
    assert.equal(b.refused.layer, "gateway:identity");
    assert.match(b.refused.reason, /not verified on-chain/);
    assert.equal(Object.values(db.plans).filter((p) => p.mandateId === "self_stranger").length, 0);
  });

  test("replaying the same signed request is refused; a stale timestamp is refused", async () => {
    const a = newAgent();
    const table = new Map([[a.address.toLowerCase(), { agentId: 14n, nullifier: 780n, agentCount: 1n }]]);
    const w = world("self_replay", registryVerifier(table));
    const headers = await a.agent.signRequest("POST", "http://gateway.test/gateway/proposals/self_replay", BODY);
    const send = () => w.app.request("/gateway/proposals/self_replay", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: BODY });
    assert.equal((await send()).status, 201);
    const again = await send();
    assert.equal(again.status, 401);
    assert.match((await json(again)).refused.reason, /Replay/);
    const late = world("self_stale", registryVerifier(table, () => Date.now() + 10 * 60_000));
    const r = await post(late, a, BODY);
    assert.equal(r.status, 401);
    assert.match((await json(r)).refused.reason, /Timestamp/);
  });

  test("two agents that belong to ONE person share one limit (same nullifier); a different person is unaffected", async () => {
    const a1 = newAgent(), a2 = newAgent(), other = newAgent();
    const v = registryVerifier(new Map([
      [a1.address.toLowerCase(), { agentId: 21n, nullifier: 900n, agentCount: 2n }],
      [a2.address.toLowerCase(), { agentId: 22n, nullifier: 900n, agentCount: 2n }],
      [other.address.toLowerCase(), { agentId: 23n, nullifier: 901n, agentCount: 1n }],
    ]));
    const w = world("self_share", v, 2);
    assert.equal((await post(w, a1, BODY)).status, 201);
    assert.equal((await post(w, a2, BODY)).status, 201);
    const third = await post(w, a1, BODY);
    assert.equal(third.status, 429);
    assert.equal((await json(third)).refused.layer, "gateway:person-limit");
    assert.equal((await post(w, a2, BODY)).status, 429, "the second agent cannot top up the person's allowance");
    assert.equal((await post(w, other, BODY)).status, 201);
  });

  test("an unreadable registry is a 503 refusal, never a pass", async () => {
    const a = newAgent();
    const w = world("self_down", { verify: async () => { throw new Error("RPC timeout"); } });
    const r = await post(w, a, BODY);
    assert.equal(r.status, 503);
    assert.equal(Object.values(db.plans).filter((p) => p.mandateId === "self_down").length, 0);
  });
});

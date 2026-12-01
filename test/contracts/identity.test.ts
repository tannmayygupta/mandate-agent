// ERC-8004 registration end to end on a local chain with a registry that mirrors the real surface:
// register, read the agentId from the EVENT (not the simulated return value), write the id back into the file, re-check from the chain.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAddress } from "viem";
import { network } from "hardhat";

const id = await import("../../src/core/identity8004.js");
const { viem } = await network.create();
const pub = await viem.getPublicClient();
const [a, b] = await viem.getWalletClients();
const OWNER = getAddress(a.account.address), OTHER = getAddress(b.account.address);
const PAYTO = OWNER;
const CAIP2 = "eip155:31337";
const base = { name: "Mandate", description: "test agent", baseUrl: "https://mandate.example.org", payTo: PAYTO, tag: "celo_test00000001", caip2: CAIP2 };

describe("registration file", () => {
  it("lists only what exists: no x402 service unless the paid route is live; registrations only once the id is known", () => {
    const registry = getAddress("0x0000000000000000000000000000000000000abc");
    const f1: any = id.buildRegistrationFile({ ...base, registry });
    assert.deepEqual(f1.services.map((s: any) => s.name), ["web", "proof"]);
    assert.equal(f1.x402Support, false);
    assert.equal(f1.registrations, undefined);
    const f2: any = id.buildRegistrationFile({ ...base, registry, agentId: 7n, x402Endpoint: "https://mandate.example.org/x402/quote" });
    assert.deepEqual(f2.services.map((s: any) => s.name), ["web", "proof", "x402"]);
    assert.equal(f2.x402Support, true);
    assert.deepEqual(f2.registrations, [{ agentId: 7, agentRegistry: `${CAIP2}:${registry}` }]);
    assert.equal(f2.payTo, PAYTO);
  });
  it("a data: URI round-trips and rejects anything else", () => {
    const f = { hello: "world" };
    assert.deepEqual(id.decodeDataUri(id.toDataUri(f)), f);
    assert.equal(id.decodeDataUri("https://example.org/a.json"), null);
    assert.equal(id.decodeDataUri("data:application/json;base64,!!!notjson"), null);
  });
});

describe("register, read the id from the event, write it back, re-check from the chain", () => {
  async function fresh() {
    const reg = await viem.deployContract("MockIdentityRegistry");
    const w = { writeContract: (x: any) => a.writeContract({ ...x, abi: id.identityAbi }) };
    return { reg, w, registry: getAddress(reg.address) };
  }

  it("the full flow passes every check", async () => {
    const { w, registry } = await fresh();
    const first = await id.registerIdentity(w, pub, registry, id.toDataUri(id.buildRegistrationFile({ ...base, registry })));
    assert.equal(first.agentId, 1n);
    // the first file has no registrations entry: the check must say so
    const before = await id.checkIdentity(pub as never, { registry, caip2: CAIP2, agentId: first.agentId, owner: OWNER });
    assert.equal(before.find((c) => c.name === "the file names this agent id")!.ok, false);
    await id.setIdentityUri(w, pub, registry, first.agentId, id.toDataUri(id.buildRegistrationFile({ ...base, registry, agentId: first.agentId })));
    const after = await id.checkIdentity(pub as never, { registry, caip2: CAIP2, agentId: first.agentId, owner: OWNER });
    assert.deepEqual(after.filter((c) => !c.ok), []);
    assert.ok(after.length >= 6);
  });

  it("the agent id comes from the Registered event: a registration by someone else in between does not confuse it", async () => {
    const { reg, registry } = await fresh();
    const mine = { writeContract: async (x: any) => {
      // simulate what a naive client would do (read the id the registry WOULD return), then let another wallet register first
      await b.writeContract({ ...x, abi: id.identityAbi, account: b.account });
      return a.writeContract({ ...x, abi: id.identityAbi });
    } };
    const r = await id.registerIdentity(mine, pub, registry, "data:application/json;base64,e30=");
    assert.equal(r.agentId, 2n, "our id is 2: the other wallet took 1");
    assert.equal(getAddress(await reg.read.ownerOf([r.agentId])), OWNER);
    assert.equal(getAddress(await reg.read.ownerOf([1n])), OTHER);
  });

  it("tampering is caught: wrong owner, wrong agent id in the file, wrong registry in the file, x402 claimed without a service, unknown agent", async () => {
    const { w, registry } = await fresh();
    const { agentId } = await id.registerIdentity(w, pub, registry, id.toDataUri(id.buildRegistrationFile({ ...base, registry, agentId: 1n })));
    const ok = (o: object = {}) => id.checkIdentity(pub as never, { registry, caip2: CAIP2, agentId, owner: OWNER, ...o });
    assert.deepEqual((await ok()).filter((c) => !c.ok), []);
    assert.ok((await ok({ owner: OTHER })).some((c) => c.name === "owned by the expected wallet" && !c.ok));
    assert.ok((await ok({ caip2: "eip155:42220" })).some((c) => c.name === "the file names this registry and chain" && !c.ok));
    const bad = (file: object) => id.setIdentityUri(w, pub, registry, agentId, id.toDataUri(file)).then(() => ok());
    assert.ok((await bad({ ...id.buildRegistrationFile({ ...base, registry, agentId: 99n }) })).some((c) => c.name === "the file names this agent id" && !c.ok));
    assert.ok((await bad({ ...id.buildRegistrationFile({ ...base, registry, agentId: 1n }), x402Support: true })).some((c) => c.name === "x402Support matches the services listed" && !c.ok));
    const missing = await id.checkIdentity(pub as never, { registry, caip2: CAIP2, agentId: 999n, owner: OWNER });
    assert.equal(missing[0].ok, false);
    assert.equal(missing.length, 1, "nothing else is checked for an agent that does not exist");
  });

  it("only the owner can change the registration file", async () => {
    const { reg, registry } = await fresh();
    const w = { writeContract: (x: any) => a.writeContract({ ...x, abi: id.identityAbi }) };
    const { agentId } = await id.registerIdentity(w, pub, registry, "data:application/json;base64,e30=");
    await assert.rejects(reg.write.setAgentURI([agentId, "x"], { account: b.account }), /not owner/);
  });
});

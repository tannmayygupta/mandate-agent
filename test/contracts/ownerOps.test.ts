// Owner operations: each builder produces calls that really do what they say on the real contract, and none of them can
// ever be reached by the agent's session key.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAddress, toFunctionSelector, keccak256, toHex, type Address } from "viem";
import { network } from "hardhat";
import { ownerOps } from "../../src/core/ownerOps.js";
import { AGENT_SIGNATURES, OWNER_ONLY_SIGNATURES } from "../../src/core/routerAbi.js";

const { viem, networkHelpers } = await network.create();
const pub = await viem.getPublicClient();
const [ownerW, deskW, p1W, p2W, strangerW] = await viem.getWalletClients();
const owner = getAddress(ownerW.account.address), desk = getAddress(deskW.account.address), p1 = getAddress(p1W.account.address), p2 = getAddress(p2W.account.address);
const ref = (s: string) => keccak256(toHex(s));

async function send(calls: { to: Address; data: `0x${string}` }[]) {
  for (const c of calls) { const hash = await ownerW.sendTransaction({ to: c.to, data: c.data }); assert.equal((await pub.waitForTransactionReceipt({ hash })).status, "success"); }
}

describe("owner operations on the real router", () => {
  it("pause and resume stop and restart payouts; payee add/remove, limits, expiry and allowance changes all take effect", async () => {
    const router = await viem.deployContract("PayoutRouter");
    const tok = await viem.deployContract("MockERC20", ["T", 6]);
    const now = await networkHelpers.time.latest();
    await send(ownerOps.configure(router.address, desk, now + 1000));
    await send(ownerOps.setPayLimit(router.address, tok.address, 100n, 200n));
    await send(ownerOps.setReleaseLimit(router.address, tok.address, 50n, 50n));
    await send(ownerOps.addPayees(router.address, [p1, p2]));
    await tok.write.mint([owner, 1_000n]);
    await send(ownerOps.approve(router.address, tok.address, 500n));
    assert.equal(await tok.read.allowance([owner, router.address]), 500n);

    await router.write.pay([tok.address, p1, 10n, ref("a")], { account: owner });
    await send(ownerOps.pause(router.address));
    await assert.rejects(router.write.pay([tok.address, p1, 10n, ref("b")], { account: owner }), /PausedByOwner/);
    await send(ownerOps.resume(router.address));
    await router.write.pay([tok.address, p1, 10n, ref("c")], { account: owner });

    await send(ownerOps.removePayees(router.address, [p2]));
    await assert.rejects(router.write.pay([tok.address, p2, 10n, ref("d")], { account: owner }), /NotPayee/);
    await send(ownerOps.setPayLimit(router.address, tok.address, 5n, 5n));
    await assert.rejects(router.write.pay([tok.address, p1, 10n, ref("e")], { account: owner }), /OverPerTxLimit/);

    const exp = Number((await router.read.policy([owner]))[1]);
    await send(ownerOps.configure(router.address, desk, exp + 5000));
    assert.equal(Number((await router.read.policy([owner]))[1]), exp + 5000);
  });

  it("no owner-only method is in the agent's allowlist, and every owner builder targets an owner-only method", () => {
    const agent = new Set(AGENT_SIGNATURES.map((s) => toFunctionSelector(s)));
    for (const s of OWNER_ONLY_SIGNATURES) assert.ok(!agent.has(toFunctionSelector(s)), `${s} must never be callable by the session key`);
    const router = getAddress("0x00000000000000000000000000000000000000aa"), tok = getAddress("0x00000000000000000000000000000000000000bb");
    const owners = new Set(OWNER_ONLY_SIGNATURES.map((s) => toFunctionSelector(s)));
    const built = [...ownerOps.pause(router), ...ownerOps.resume(router), ...ownerOps.addPayees(router, [p1]), ...ownerOps.removePayees(router, [p1]),
      ...ownerOps.setPayLimit(router, tok, 1n, 1n), ...ownerOps.setReleaseLimit(router, tok, 1n, 1n), ...ownerOps.configure(router, desk, 1)];
    for (const c of built) assert.ok(owners.has(c.data.slice(0, 10) as `0x${string}`), `${c.data.slice(0, 10)} is not an owner-only selector`);
  });

  it("a stranger's config never affects the owner's mandate", async () => {
    const router = await viem.deployContract("PayoutRouter");
    const now = await networkHelpers.time.latest();
    await send(ownerOps.configure(router.address, desk, now + 1000));
    await router.write.setPaused([true], { account: strangerW.account });
    assert.equal((await router.read.policy([owner]))[2], false, "the owner's pause flag is untouched by someone else's call");
  });
});

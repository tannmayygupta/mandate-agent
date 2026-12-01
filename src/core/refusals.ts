// The five refusals: things the product must say NO to, each with the layer that says it. Run against a live mandate WITHOUT moving money:
// the policy is read from the chain (read before acting) and checked with the TypeScript model, which a differential fuzz keeps equal to the contract.
// The same refusals against the real contract bytecode are in test/contracts; against Altana's relay they need testnet funds (not run yet).
import { getAddress, type Address } from "viem";
import { PARAMS } from "../kit/config.js";
import type { Mandate } from "../kit/store.js";
import type { Port } from "./ports.js";
import { checkPay, checkRelease, clonePolicy } from "./policy.js";
import { minBuyFor, quoteAcceptable } from "./engine.js";
import type { IdentityGate } from "../gateway/identity.js";

export interface RefusalDrill {
  id: "unlisted-payee" | "over-cap" | "unverified-agent" | "bad-quote" | "owner-stopped";
  title: string;
  /** what was attempted, in plain words */
  attempt: string;
  /** who refused */
  layer: string;
  /** false when the drill could not run (e.g. the Gateway is off): never shown as a pass */
  available: boolean;
  refused: boolean;
  reason: string;
  /** where the real-contract or real-network proof lives, and what is NOT yet run */
  proof: string;
}

const BURN = getAddress("0x000000000000000000000000000000000000dEaD");

export async function runRefusals(o: { port: Port; mandate: Mandate; identity?: IdentityGate }): Promise<RefusalDrill[]> {
  const { port, mandate: m } = o;
  const payee = m.payees[0];
  const token = payee ? port.tokens.local[payee.currency] : undefined;
  const drills: RefusalDrill[] = [];
  const now = await port.nowSec();
  const pol = await port.readPolicy({ payees: [BURN, ...(payee ? [getAddress(payee.address)] : [])], tokens: [port.usdt, ...(token ? [token] : [])], refs: [] });
  const ref = "0x" + "11".repeat(32);

  // 1. an agent tries to pay an address the owner never listed (the naive-session attack)
  {
    const r = token ? checkPay(pol, now, token, BURN, 1n, ref) : null;
    drills.push({ id: "unlisted-payee", title: "Pay someone who is not on the list", attempt: `pay 1 unit of ${payee?.currency ?? "a local token"} to the burn address ${BURN}`, layer: "PayoutRouter (contract)", available: !!token, refused: !!r, reason: r ? `${r.code}: ${r.detail}` : token ? "NOT REFUSED: this is a bug" : "no payee configured", proof: "Real-contract refusal: test/contracts/router.test.ts and engine.chain.test.ts. The control that shows a plain Altana session paying the same address: scripts/sepolia-e2e.ts (written, NOT RUN: testnet funds needed)." });
  }
  // 2. more than the cap
  {
    const lim = token ? pol.payLimit.get(getAddress(token)) : undefined;
    const r = token && payee ? checkPay(pol, now, token, getAddress(payee.address), (lim?.perTxMax ?? 0n) + 1n, ref) : null;
    const rel = checkRelease(pol, now, port.usdt, (pol.releaseLimit.get(getAddress(port.usdt))?.dailyMax ?? 0n) + 1n, ref);
    drills.push({ id: "over-cap", title: "Move more than the cap", attempt: `pay one unit above the per-payout limit, and release one unit above the daily release cap`, layer: "PayoutRouter (contract); Altana's own spend cap is a second layer", available: !!r || !!rel, refused: !!r && !!rel, reason: `${r ? `${r.code}` : "not refused"}; release: ${rel ? `${rel.code}` : "not refused"}`, proof: "Router caps: real-contract tests and the differential fuzz. Altana's spend cap on tokens the router pulls: measured by scripts/sepolia-e2e.ts (NOT RUN)." });
  }
  // 3. an agent with no human behind it asks to propose payroll
  {
    if (!o.identity) drills.push({ id: "unverified-agent", title: "An agent with no verified person behind it", attempt: "propose a payroll with no Self Agent ID signature", layer: "Gateway (Self Agent ID)", available: false, refused: false, reason: "the Gateway is not switched on on this server", proof: "test/gateway.test.ts and test/self.test.ts (real SDK signer). Real registration: NOT DONE." });
    else {
      const res = await o.identity.check({ method: "POST", url: "/gateway/proposals/demo", rawBody: "{}", header: () => undefined });
      drills.push({ id: "unverified-agent", title: "An agent with no verified person behind it", attempt: "propose a payroll with no Self Agent ID signature", layer: "Gateway (Self Agent ID)", available: true, refused: !res.ok, reason: res.ok ? "NOT REFUSED: this is a bug" : `HTTP ${res.status}: ${res.reason}`, proof: "test/gateway.test.ts and test/self.test.ts (real SDK signer). Real registration: NOT DONE." });
    }
  }
  // 4. a swap that would deliver less than the preview promised (beyond the slippage floor)
  {
    const expected = 1_000_000n, worse = (expected * 97n) / 100n, bps = PARAMS.payrollSlippageBps;
    const floor = minBuyFor(expected, bps);
    drills.push({ id: "bad-quote", title: "Accept a quote that is too good for the venue", attempt: `a firm quote delivering ${worse} when the preview promised ${expected} (3% worse; the floor is ${floor}, ${bps / 100}% worse)`, layer: "Engine price floor (before the swap is sent)", available: true, refused: !quoteAcceptable(expected, worse, bps), reason: quoteAcceptable(expected, worse, bps) ? "NOT REFUSED: this is a bug" : `below the floor of ${floor}: the swap is not executed and the funds are returned`, proof: "Engine tests (below_limit) and the Textile client tests. A real Textile quote: NOT RUN (mainnet)." });
  }
  // 5. the owner stopped the mandate (pause, or revoke)
  {
    const stopped = clonePolicy(pol); stopped.paused = true;
    const r = token && payee ? checkPay(stopped, now, token, getAddress(payee.address), 1n, ref) : null;
    drills.push({ id: "owner-stopped", title: "Keep going after the owner stops it", attempt: "pay a listed payee after the owner paused the mandate", layer: "PayoutRouter (contract); a revoke also removes the session key at Altana", available: !!token, refused: !!r, reason: r ? `${r.code}: ${r.detail}` : "NOT REFUSED: this is a bug", proof: "Real-contract pause tests (router.test.ts, engine.chain.test.ts). The Altana revoke and the relay refusing the agent afterwards: scripts/sepolia-e2e.ts (NOT RUN)." });
  }
  return drills;
}

export type { Address };

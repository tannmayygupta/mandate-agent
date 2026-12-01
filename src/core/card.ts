// The public MANDATE CARD: what an agent is allowed to do, read from the chain right now ("read before acting"), in plain numbers.
// Any app can build the same card from the router's public views. No owner token is needed; payee NAMES are never included (addresses are public on chain anyway).
import { getAddress, type Address } from "viem";
import { LOCALS } from "../kit/config.js";
import type { Mandate } from "../kit/store.js";
import type { Port } from "./ports.js";

export interface MandateCard {
  id: string;
  label: string;
  state: "active" | "paused" | "expired" | "not configured";
  ownerWallet: string;
  desk: string;
  router: string;
  expiresAt: number;
  dailyReleaseCapUsd: number;
  perReleaseMaxUsd: number;
  releaseRemainingTodayUsd: number;
  payees: { address: string; currency: string; token: string; maxPerPayoutUsd: number; allowedOnChain: boolean }[];
  /** the owner's way to stop it, with the owner's own key */
  stopHow: string;
}

export async function buildCard(port: Port, m: Mandate): Promise<MandateCard> {
  const tokens = [port.usdt, ...[...new Set(m.payees.map((p) => p.currency))].map((k) => port.tokens.local[k]).filter((t): t is Address => !!t)];
  const [pol, now] = await Promise.all([port.readPolicy({ payees: m.payees.map((p) => getAddress(p.address)), tokens, refs: [] }), port.nowSec()]);
  const day = Math.floor(now / 86_400);
  const usdtKey = getAddress(port.usdt);
  const rl = pol.releaseLimit.get(usdtKey);
  const spent = pol.releaseSpent.get(`${usdtKey}|${day}`) ?? 0n;
  const state: MandateCard["state"] = !(pol.expiresAt > 0) ? "not configured" : pol.paused ? "paused" : pol.expiresAt <= now ? "expired" : "active";
  return {
    id: m.id, label: m.label, state, ownerWallet: m.ownerWallet, desk: port.desk, router: port.router, expiresAt: pol.expiresAt,
    dailyReleaseCapUsd: rl ? Number(rl.dailyMax) / 1e6 : 0,
    perReleaseMaxUsd: rl ? Number(rl.perTxMax) / 1e6 : 0,
    releaseRemainingTodayUsd: rl ? Number(rl.dailyMax > spent ? rl.dailyMax - spent : 0n) / 1e6 : 0,
    payees: m.payees.map((p) => ({ address: getAddress(p.address), currency: p.currency, token: LOCALS[p.currency].symbol, maxPerPayoutUsd: p.maxPerPayoutUsd, allowedOnChain: pol.payees.has(getAddress(p.address)) })),
    stopHow: "The owner runs `npm run owner -- pause` (instant, reversible) or `npm run owner -- revoke` (pauses on chain and revokes the agent's session key) with their own key. The server cannot do either.",
  };
}

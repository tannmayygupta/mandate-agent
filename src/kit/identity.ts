// ERC-8004 agent identity for Mandate on Celo mainnet. Ported from the Puente kit; the logic now lives in src/core/identity8004.ts
// (tested end to end on a local chain). This file only binds it to the desk wallet's clients.
import { type Hex } from "viem";
import { AGENT, enqueue, gasOpts, publicClient, walletClient } from "./chain.js";
import { CAIP2, ENV } from "./config.js";
import { REGISTRIES, buildRegistrationFile, identityAbi, registerIdentity, setIdentityUri, toDataUri } from "../core/identity8004.js";

export const IDENTITY_REGISTRY = REGISTRIES.celo.identity;
export const REPUTATION_REGISTRY = REGISTRIES.celo.reputation;
export { identityAbi, toDataUri };

export function registrationFile(agentId?: string | number | bigint) {
  const base = ENV.publicUrl.replace(/\/$/, "");
  // x402 is listed only when the paid route is actually switched on
  const x402Live = process.env.GATEWAY === "1" && !!process.env.X402_API_KEY && !!process.env.X402_PAY_TO;
  return buildRegistrationFile({
    name: "Mandate",
    description: "An AI paymaster that runs cross-border payroll: it converts USDT into a team's local stablecoins (cNGN, IDRX, wBRL, ...) at Textile FX and pays them, while the owner keeps custody in an Altana wallet and the PayoutRouter contract enforces payees and caps on chain.",
    baseUrl: base, payTo: AGENT, tag: ENV.attribution || undefined, registry: IDENTITY_REGISTRY, caip2: CAIP2, agentId,
    ...(x402Live ? { x402Endpoint: `${base}/x402/quote` } : {}),
  });
}

const gasWallet = { writeContract: async (a: object) => enqueue("erc8004", async () => walletClient.writeContract({ ...a, ...(await gasOpts()) } as never)) as Promise<Hex> };

export const register = (uri: string) => registerIdentity(gasWallet, publicClient, IDENTITY_REGISTRY, uri);
export const setAgentURI = (agentId: bigint, uri: string) => setIdentityUri(gasWallet, publicClient, IDENTITY_REGISTRY, agentId, uri);

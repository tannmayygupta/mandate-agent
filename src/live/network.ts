// Which Celo network the live port talks to. Mainnet is the product; Celo Sepolia is the free test network where the
// Altana + router + engine flow is exercised end to end with mock tokens (Textile exists on mainnet only).
import { existsSync, readFileSync } from "node:fs";
import { getAddress, type Address, type Chain } from "viem";
import { celo, celoSepolia } from "viem/chains";
import { CELO, CELO_SEPOLIA, type NetworkConfig } from "@altananetwork/sdk";
import { LOCALS, STABLES, type CurrencyCode } from "../kit/config.js";
import type { TokenMap } from "../core/ports.js";

export interface Deployment {
  router: Address;
  /** block of the router's deployment: where chain proofs start scanning */
  deployBlock?: number;
  /** testnet only: the mock tokens and mock venue deployed by scripts/sepolia-e2e.ts */
  usdt?: Address;
  local?: Partial<Record<CurrencyCode, Address>>;
  venue?: Address;
}

export interface NetworkCfg {
  name: "celo" | "celo-sepolia";
  chain: Chain;
  chainId: number;
  rpcUrl: string;
  altana: NetworkConfig;
  tokens: TokenMap;
  router: Address;
  /** mainnet: real Textile quotes. testnet: a mock venue contract that swaps at fixed rates */
  venue: { kind: "textile" } | { kind: "mock"; address: Address };
  explorer: string;
  /** only mainnet transactions can be counted by the hackathon; testnet uses a throwaway tag purely to test suffix handling */
  countsForHackathon: boolean;
}

const file = (name: string) => `deployments/${name}.json`;
export function readDeployment(name: string): Deployment | null {
  const f = file(name);
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as Deployment) : null;
}

export function loadNetwork(name: string = process.env.NETWORK ?? "celo"): NetworkCfg {
  if (name === "celo") {
    const d = readDeployment("celo");
    const router = (process.env.ROUTER_ADDRESS ?? d?.router) as Address | undefined;
    if (!router) throw new Error("ROUTER_ADDRESS is not set and deployments/celo.json does not exist (deploy the PayoutRouter first)");
    return {
      name: "celo", chain: celo, chainId: 42220, rpcUrl: process.env.CELO_RPC_URL ?? "https://forno.celo.org", altana: CELO,
      tokens: { usdt: STABLES.USDT.address, local: Object.fromEntries(Object.values(LOCALS).map((l) => [l.code, l.address])) as TokenMap["local"] },
      router: getAddress(router), venue: { kind: "textile" }, explorer: "https://celoscan.io", countsForHackathon: true,
    };
  }
  if (name === "celo-sepolia") {
    const d = readDeployment("celo-sepolia");
    if (!d?.usdt || !d.local || !d.venue) throw new Error("deployments/celo-sepolia.json is missing: run `npm run sepolia:e2e` first (it deploys the router, mock tokens and mock venue)");
    return {
      name: "celo-sepolia", chain: celoSepolia, chainId: 11142220, rpcUrl: process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org", altana: CELO_SEPOLIA,
      tokens: { usdt: getAddress(d.usdt), local: Object.fromEntries(Object.entries(d.local).map(([k, v]) => [k, getAddress(v as string)])) as TokenMap["local"] },
      router: getAddress(d.router), venue: { kind: "mock", address: getAddress(d.venue) }, explorer: "https://sepolia.celoscan.io", countsForHackathon: false,
    };
  }
  throw new Error(`unknown NETWORK ${name} (use celo or celo-sepolia)`);
}

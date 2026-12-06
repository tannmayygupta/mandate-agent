// Pay-per-request over x402 on Celo (the hosted facilitator at x402.celo.org). Any agent can pay; payment is not identity.
// Settlement transactions are sent by the facilitator, so they do not carry our attribution tag; the hackathon counts
// "x402 payments to registered PayTo addresses" separately from tagged transactions.
import { paymentMiddleware } from "@x402/hono";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { getAddress, type Address } from "viem";
import type { MiddlewareHandler } from "hono";
import { STABLES } from "../kit/config.js";

type Facilitator = NonNullable<ConstructorParameters<typeof x402ResourceServer>[0]>;
export type X402Net = "mainnet" | "testnet";

/** exact asset parameters from the Celo facilitator's authoritative table (EIP-712 domain NAME, not the symbol; 6 decimals) */
export const X402_ASSETS = {
  mainnet: { network: "eip155:42220" as const, asset: STABLES.USDT.address, name: "Tether USD", version: "1", facilitatorUrl: "https://api.x402.celo.org" },
  testnet: { network: "eip155:11142220" as const, asset: getAddress("0x01C5C0122039549AD1493B8220cABEdD739BC44E"), name: "USDC", version: "2", facilitatorUrl: "https://api.x402.sepolia.celo.org" },
};

export interface X402Config {
  net: X402Net;
  /** the seller's wallet that receives payment (register it as the PayTo address in the submission) */
  payTo: Address;
  /** price in 6-decimal base units ("10000" = $0.01) */
  priceBase: string;
  path: string;
  description: string;
  facilitator: Facilitator;
}

/** the hosted Celo facilitator; the key is optional (the Celo Sepolia facilitator answers without one) */
export function realFacilitator(apiKey: string | undefined, net: X402Net): Facilitator {
  const url = X402_ASSETS[net].facilitatorUrl;
  if (!apiKey) return new HTTPFacilitatorClient({ url });
  const h = { "X-API-Key": apiKey };
  return new HTTPFacilitatorClient({ url, createAuthHeaders: async () => ({ verify: h, settle: h, supported: h }) });
}

/** the 402 requirements for one GET route. Never use a bare "$0.01" price on Celo: it silently resolves to USDC. */
export function x402Routes(cfg: X402Config) {
  const a = X402_ASSETS[cfg.net];
  return {
    [`GET ${cfg.path}`]: {
      accepts: [{ scheme: "exact", network: a.network, payTo: getAddress(cfg.payTo), price: { amount: cfg.priceBase, asset: a.asset, extra: { name: a.name, version: a.version } } }],
      description: cfg.description,
      mimeType: "application/json",
    },
  };
}

export function x402Gate(cfg: X402Config): MiddlewareHandler {
  const server = new x402ResourceServer(cfg.facilitator).register("eip155:*", new ExactEvmScheme());
  return paymentMiddleware(x402Routes(cfg) as never, server);
}

/** SIMULATION ONLY: `x-sim-paid: 1` stands in for a settled x402 payment. Never mounted on a live network. */
export const simPaymentGate: MiddlewareHandler = async (c, next) => {
  if (c.req.header("x-sim-paid") !== "1") return c.json({ ok: false, refused: { layer: "x402", reason: "SIMULATION: payment required (send x-sim-paid: 1). A real deployment answers 402 with an x402 payment requirement." } }, 402);
  await next();
};
export type { Address };

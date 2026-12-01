// ERC-8004 agent identity (Celo mainnet Identity Registry); ported from the Puente kit, adapted for Mandate.
import { getAddress, parseAbi, parseEventLogs, type Hex } from "viem";
import { AGENT, enqueue, gasOpts, publicClient, walletClient } from "./chain.js";
import { CAIP2, ENV } from "./config.js";

export const IDENTITY_REGISTRY = getAddress("0x8004A169FB4a3325136EB29fA0ceB6D2e539a432");
export const REPUTATION_REGISTRY = getAddress("0x8004BAa17C55a88189AE136b182e5fdA19dE9b63");

export const identityAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

export function registrationFile(agentId?: string | number) {
  const base = ENV.publicUrl.replace(/\/$/, "");
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "Mandate",
    // Only describe what exists. Add x402 services here when (and only when) they are live.
    description: "An AI paymaster that runs cross-border payroll: it converts USDT into a team's local stablecoins (cNGN, IDRX, wBRL, ...) at Textile FX and pays them, while the owner keeps custody in an Altana wallet and the PayoutRouter contract enforces payees and caps on chain.",
    image: `${base}/logo.svg`,
    services: [
      { name: "web", endpoint: base },
      { name: "proof", endpoint: `${base}/proof` },
    ],
    x402Support: false,
    active: true,
    supportedTrust: ["reputation"],
    payTo: AGENT,
    attributionTag: ENV.attribution,
    ...(agentId !== undefined
      ? { registrations: [{ agentId: Number(agentId), agentRegistry: `${CAIP2}:${IDENTITY_REGISTRY}` }] }
      : {}),
  };
}

export const toDataUri = (obj: unknown) =>
  "data:application/json;base64," + Buffer.from(JSON.stringify(obj)).toString("base64");

export async function register(uri: string): Promise<{ agentId: bigint; hash: Hex }> {
  const hash = await enqueue("erc8004-register", () =>
    gasOpts().then((g) => walletClient.writeContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: "register", args: [uri], ...g } as never)));
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("register reverted");
  const [ev] = parseEventLogs({ abi: identityAbi, eventName: "Registered", logs: receipt.logs });
  if (!ev) throw new Error("Registered event not found");
  return { agentId: ev.args.agentId, hash };
}

export async function setAgentURI(agentId: bigint, uri: string): Promise<Hex> {
  const hash = await enqueue("erc8004-setURI", () =>
    gasOpts().then((g) => walletClient.writeContract({ address: IDENTITY_REGISTRY, abi: identityAbi, functionName: "setAgentURI", args: [agentId, uri], ...g } as never)));
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

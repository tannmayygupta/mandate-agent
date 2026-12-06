// ERC-8004 agent identity, written so it can be tested end to end on a local chain and checked against the real registry:
//  - build an HONEST registration file (only services that exist; x402 only when the paid route is live)
//  - register and read the agentId from the Registered EVENT (never the simulated return value: another registration can land in between)
//  - check the identity from the chain: owner, URI, and that the file names this agent and this registry
import { getAddress, parseAbi, parseEventLogs, zeroAddress, type Address, type Hex } from "viem";

export const identityAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

export const REGISTRIES = {
  celo: { identity: getAddress("0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"), reputation: getAddress("0x8004BAa17C55a88189AE136b182e5fdA19dE9b63"), caip2: "eip155:42220" },
  "celo-sepolia": { identity: getAddress("0x8004A818BFB912233c491871b3d84c89A494BD9e"), reputation: getAddress("0x8004B663056A597Dffe9eCcC1965A193B7388713"), caip2: "eip155:11142220" },
} as const;

export interface RegistrationFileInput {
  name: string;
  description: string;
  baseUrl: string;
  /** the wallet that receives payments for this agent */
  payTo: Address;
  tag?: string;
  registry: Address;
  caip2: string;
  agentId?: bigint | number | string;
  /** set ONLY when the paid x402 route is live: it adds the service and turns x402Support on */
  x402Endpoint?: string;
  /** false when nothing is hosted at baseUrl (e.g. a testnet identity before deployment): the file then lists only the source repository */
  hosted?: boolean;
  sourceUrl?: string;
}

export function buildRegistrationFile(i: RegistrationFileInput) {
  const base = i.baseUrl.replace(/\/$/, "");
  const hosted = i.hosted ?? true;
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: i.name,
    description: i.description,
    ...(hosted ? { image: `${base}/logo.svg` } : {}),
    services: [
      ...(hosted ? [{ name: "web", endpoint: base }, { name: "proof", endpoint: `${base}/proof` }] : []),
      ...(i.sourceUrl ? [{ name: "source", endpoint: i.sourceUrl }] : []),
      ...(i.x402Endpoint ? [{ name: "x402", endpoint: i.x402Endpoint }] : []),
    ],
    x402Support: !!i.x402Endpoint,
    active: true,
    supportedTrust: ["reputation"],
    payTo: getAddress(i.payTo),
    ...(i.tag ? { attributionTag: i.tag } : {}),
    ...(i.agentId !== undefined ? { registrations: [{ agentId: Number(i.agentId), agentRegistry: `${i.caip2}:${getAddress(i.registry)}` }] } : {}),
  };
}

export const toDataUri = (obj: unknown) => "data:application/json;base64," + Buffer.from(JSON.stringify(obj)).toString("base64");
export function decodeDataUri(uri: string): unknown | null {
  const m = /^data:application\/json;base64,(.+)$/.exec(uri);
  if (!m) return null;
  try { return JSON.parse(Buffer.from(m[1], "base64").toString("utf8")); } catch { return null; }
}

// loose structural types: any viem wallet/public client fits, and so does a test double
export interface IdentityWallet { writeContract(a: any): Promise<Hex> }
export interface IdentityReader {
  waitForTransactionReceipt(a: { hash: Hex }): Promise<any>;
  readContract?(a: any): Promise<any>;
}

export async function registerIdentity(w: IdentityWallet, p: IdentityReader, registry: Address, uri: string): Promise<{ agentId: bigint; hash: Hex }> {
  const hash = await w.writeContract({ address: registry, abi: identityAbi, functionName: "register", args: [uri] });
  const receipt = await p.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("register reverted");
  const logs = parseEventLogs({ abi: identityAbi, eventName: "Registered", logs: receipt.logs.filter((l: { address: string }) => getAddress(l.address) === getAddress(registry)) });
  if (logs.length !== 1) throw new Error(`expected exactly one Registered event from the registry, found ${logs.length}`);
  return { agentId: logs[0].args.agentId, hash };
}

export async function setIdentityUri(w: IdentityWallet, p: IdentityReader, registry: Address, agentId: bigint, uri: string): Promise<Hex> {
  const hash = await w.writeContract({ address: registry, abi: identityAbi, functionName: "setAgentURI", args: [agentId, uri] });
  const receipt = await p.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("setAgentURI reverted");
  return hash;
}

export interface IdentityCheck { name: string; ok: boolean; detail: string }
/** Re-check an identity from the chain. `fetchUri` resolves https URIs (data: URIs are decoded locally); omit it to skip fetching. */
export async function checkIdentity(p: Required<Pick<IdentityReader, "readContract">>, o: { registry: Address; caip2: string; agentId: bigint; owner: Address; fetchUri?: (u: string) => Promise<unknown> }): Promise<IdentityCheck[]> {
  const out: IdentityCheck[] = [];
  const add = (name: string, ok: boolean, detail: string) => out.push({ name, ok, detail });
  let owner: Address | undefined, uri: string | undefined;
  try { owner = getAddress(await p.readContract({ address: o.registry, abi: identityAbi, functionName: "ownerOf", args: [o.agentId] })); } catch (e) { add("agent exists in the registry", false, (e as Error).message.split("\n")[0]); return out; }
  if (owner === zeroAddress) { add("agent exists in the registry", false, `agent ${o.agentId} has no owner (never minted, or burned)`); return out; }
  add("agent exists in the registry", true, `agent ${o.agentId} on ${o.registry}`);
  add("owned by the expected wallet", owner === getAddress(o.owner), `owner ${owner}, expected ${getAddress(o.owner)}`);
  uri = await p.readContract({ address: o.registry, abi: identityAbi, functionName: "tokenURI", args: [o.agentId] }) as string;
  let file: any = decodeDataUri(uri);
  if (file === null && /^https?:\/\//.test(uri) && o.fetchUri) { try { file = await o.fetchUri(uri); } catch (e) { add("registration file is readable", false, (e as Error).message.split("\n")[0]); } }
  if (file === null || file === undefined) { add("registration file is readable", false, "the URI is not a data: URI and was not fetched"); return out; }
  add("registration file is readable", true, uri.startsWith("data:") ? "data: URI" : uri);
  const reg = (file.registrations ?? [])[0];
  add("the file names this agent id", !!reg && Number(reg.agentId) === Number(o.agentId), reg ? `file says ${reg.agentId}` : "no registrations entry");
  add("the file names this registry and chain", !!reg && reg.agentRegistry === `${o.caip2}:${getAddress(o.registry)}`, reg ? String(reg.agentRegistry) : "no registrations entry");
  add("x402Support matches the services listed", file.x402Support === (file.services ?? []).some((s: { name: string }) => s.name === "x402"), `x402Support=${file.x402Support}`);
  return out;
}

// Thin, typed adapter over @altananetwork/sdk 1.1.0 (API verified from its type files).
//
// Two roles, deliberately separate:
//   - the OWNER's admin signer: creates the wallet, runs the one-time setup calls, grants and revokes the session key.
//     It lives wherever the owner's key lives (a CLI for now; a passkey in the browser for non-technical owners).
//   - the AGENT's session key: can only do what the grant allows (router.release / pay / payBatch, spend caps, expiry).
import {
  createClient, deserializeSession, serializeSession, signerFromPrivateKey,
  type Call, type Client, type ExecuteResult, type GrantSessionResult, type SerializedSession, type Session, type SessionPermissions, type Signer,
} from "@altananetwork/sdk";
import type { Address, Hex } from "viem";
import type { NetworkCfg } from "./network.js";

export type { Call, ExecuteResult, Session };

export const newClient = (net: NetworkCfg): Client => createClient({ chains: [net.altana], defaultChainId: net.chainId, agentIdentity: false });

export interface OwnerKit { client: Client; net: NetworkCfg; signer: Signer; wallet: { address: Address } }

/** Open (or create: it is counterfactual and idempotent) the owner's smart agentic wallet. The address equals the owner key's address. */
export async function openOwner(net: NetworkCfg, ownerPrivateKey: Hex): Promise<OwnerKit> {
  const client = newClient(net);
  const signer = signerFromPrivateKey(ownerPrivateKey);
  const created = await client.createWallet({ signer });
  return { client, net, signer, wallet: { address: created.address } };
}

/** Admin-signed execution (owner setup calls). Never used by the agent. */
export function adminExecute(k: OwnerKit, calls: Call[], feeToken?: Address | readonly Address[]): Promise<ExecuteResult> {
  return k.client.execute({ wallet: k.wallet, signer: k.signer, calls, chainId: k.net.chainId, ...(feeToken ? { feeToken } : {}) });
}

export interface GrantArgs {
  permissions: SessionPermissions;
  /** unix seconds */
  expiry: number;
  /** the agent's session key (generated and kept by the agent process; the grant only registers its PUBLIC key) */
  sessionSigner: Signer;
  /** relay fee token(s) for the session; each gets its own daily cap */
  feeToken?: Address | readonly Address[];
}

export async function grantAgentSession(k: OwnerKit, a: GrantArgs): Promise<GrantSessionResult> {
  const res = await k.client.grantSession({
    wallet: k.wallet, signer: k.signer, chainId: k.net.chainId,
    permissions: a.permissions, expiry: a.expiry, sessionSigner: a.sessionSigner,
    ...(a.feeToken ? { feeToken: a.feeToken } : {}),
  });
  if (res.status !== "granted") throw new Error(`session grant failed: ${JSON.stringify(res.legs.map((l) => ({ chain: l.chainId, kind: l.kind, status: l.status, reason: l.reason })))}`);
  return res;
}

export async function revokeAgentSession(k: OwnerKit, session: Session | Hex): Promise<{ transactionHash?: Hex }> {
  const r = await k.client.revokeSession({ wallet: k.wallet, signer: k.signer, session, chainId: k.net.chainId });
  return { transactionHash: (r as { transactionHash?: Hex }).transactionHash };
}

/** The JSON-safe half of a session (no key material): safe to store in the database. */
export const persistSession = (s: Session): string => JSON.stringify(serializeSession(s), (_k, v) => (typeof v === "bigint" ? v.toString() : v));

export function restoreSession(json: string, sessionPrivateKey: Hex): Session {
  return deserializeSession(JSON.parse(json) as SerializedSession, signerFromPrivateKey(sessionPrivateKey));
}

export { signerFromPrivateKey };

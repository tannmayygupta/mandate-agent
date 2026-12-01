// "Who stands behind this agent?" The Gateway serves, limits or refuses an agent depending on a proof of a real, unique person
// (Self Agent ID). Fails CLOSED: anything we cannot prove is a refusal, never a pass.
import { SelfAgentVerifier } from "@selfxyz/agent-sdk";

export interface AgentIdentity {
  agentId: string;
  agentAddress: string;
  /** the person behind the agent (Self nullifier): all agents of one person share one limit */
  nullifier: string;
  /** how many active agents this person has registered */
  agentCount: number;
}
export type GateResult = { ok: true; identity: AgentIdentity } | { ok: false; status: 401 | 429 | 503; reason: string };
export interface GateRequest {
  method: string;
  /** path + query (the verifier compares only these) */
  url: string;
  /** the EXACT body bytes received. Never a re-serialised JSON: the signature covers the original bytes. */
  rawBody: string;
  header(name: string): string | undefined;
}
export interface IdentityGate { readonly kind: "self" | "sim"; check(r: GateRequest): Promise<GateResult> }

/** the part of SelfAgentVerifier we use (so tests can inject a verifier) */
export interface VerifierLike {
  verify(p: { signature: string; timestamp: string; method: string; url: string; body?: string; keytype?: string; agentKey?: string }): Promise<{ valid: boolean; agentAddress: string; agentId: bigint; agentCount: bigint; nullifier: bigint; error?: string; retryAfterMs?: number }>;
}

/**
 * Real Self Agent ID check.
 * NOTE (found while integrating, SDK 0.3.1): `.sybilLimit(0)` ("unlimited") makes the SDK skip reading the human nullifier, so every
 * agent would report nullifier 0 and look like the same person. We use the registry's own maximum (10 agents per human) instead,
 * and refuse any result whose nullifier is 0.
 */
export function selfIdentityGate(opts: { network?: "mainnet" | "testnet"; maxAgentsPerHuman?: number; verifier?: VerifierLike } = {}): IdentityGate {
  const verifier: VerifierLike = opts.verifier ?? SelfAgentVerifier.create().network(opts.network ?? "mainnet").sybilLimit(opts.maxAgentsPerHuman ?? 10).replayProtection(true).build();
  return {
    kind: "self",
    async check(r) {
      const signature = r.header("x-self-agent-signature"), timestamp = r.header("x-self-agent-timestamp");
      if (!signature || !timestamp) return { ok: false, status: 401, reason: "no Self Agent ID signature: this service only serves agents with a verified human behind them" };
      let res;
      try {
        res = await verifier.verify({ signature, timestamp, method: r.method, url: r.url, body: r.rawBody, keytype: r.header("x-self-agent-keytype"), agentKey: r.header("x-self-agent-key") });
      } catch (e) {
        return { ok: false, status: 503, reason: `identity registry unreadable (${(e as Error).message.split("\n")[0].slice(0, 120)}): refusing rather than guessing` };
      }
      if (!res.valid) return { ok: false, status: res.retryAfterMs ? 429 : 401, reason: res.error ?? "agent not verified" };
      if (res.nullifier === 0n || res.agentId === 0n) return { ok: false, status: 401, reason: "no human proof found for this agent (nullifier missing): refusing" };
      return { ok: true, identity: { agentId: res.agentId.toString(), agentAddress: res.agentAddress, nullifier: res.nullifier.toString(), agentCount: Number(res.agentCount) } };
    },
  };
}

/** Used when the gateway is on but Self is not configured: every proposal is refused (fail closed), with the reason stated. */
export function closedIdentityGate(): IdentityGate {
  return { kind: "self", async check() { return { ok: false, status: 503, reason: "Self Agent ID verification is not configured on this server (SELF_ENABLED=1 is not set): refusing every proposal" }; } };
}

/**
 * SIMULATION ONLY: headers `x-sim-agent` and `x-sim-human` stand in for a verified agent and its person. Never mounted on a live network.
 */
export function simIdentityGate(): IdentityGate {
  return {
    kind: "sim",
    async check(r) {
      const agent = r.header("x-sim-agent"), human = r.header("x-sim-human");
      if (!agent || !human) return { ok: false, status: 401, reason: "SIMULATION: send x-sim-agent and x-sim-human headers to act as a verified agent (a real deployment checks a Self Agent ID signature)" };
      return { ok: true, identity: { agentId: `sim-agent-${agent}`, agentAddress: `sim:${agent}`, nullifier: `sim-human-${human}`, agentCount: 1 } };
    },
  };
}

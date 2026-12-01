// Paying for a service on buy (x402) from the AGENT VAULT agent wallet, under Agent Vault's own spending rule.
// Least authority: only https://gateway.usebuy.ai routes, a hard per-call ceiling of our own, and every Agent Vault refusal becomes a typed error.
// Written against the documented HTTP form (POST /v1/wallet/pay with a bearer key); the spending rule itself is created by the human in the
// Agent Vault dashboard (there is no API to create it). Tested with a fake fetch; NOT run against the real service.
export type PayErrorCode = "host_not_allowed" | "bad_input" | "limit_reached" | "plan_quota_reached" | "unauthorized" | "pending_approval" | "unpaid" | "unavailable";
export class AgentVaultPayError extends Error { constructor(public code: PayErrorCode, message: string, public approvalId?: string) { super(message); } }

export interface PayRequest { url: string; maxAmountUsd: number; idempotencyKey: string; token?: "USDC" | "USDT" | "USAT"; method?: "GET" | "POST"; body?: string }
export interface PayResult { outcome: "paid"; txHash?: string; amount?: string; token?: string; network?: string }

const ALLOWED_HOST = "gateway.usebuy.ai";
const OWN_CEILING_USD = 1; // our own cap per call, on top of Agent Vault's rule

export function agentVaultPayer(o: { apiKey: string; card: string; proxyOrigin?: string; fetch?: typeof fetch }) {
  const f = o.fetch ?? fetch;
  const origin = (o.proxyOrigin ?? "https://proxy.agentvault.io").replace(/\/$/, "");
  return {
    async pay(r: PayRequest): Promise<PayResult> {
      let u: URL;
      try { u = new URL(r.url); } catch { throw new AgentVaultPayError("bad_input", "url is not a valid URL"); }
      if (u.protocol !== "https:" || u.hostname !== ALLOWED_HOST) throw new AgentVaultPayError("host_not_allowed", `only https://${ALLOWED_HOST} routes may be paid from this wallet (got ${u.hostname})`);
      if (!(r.maxAmountUsd > 0) || r.maxAmountUsd > OWN_CEILING_USD) throw new AgentVaultPayError("bad_input", `maxAmountUsd must be above 0 and at most $${OWN_CEILING_USD}`);
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(r.idempotencyKey)) throw new AgentVaultPayError("bad_input", "idempotencyKey must be 8 to 64 letters, digits, - or _");
      const maxAmount = r.maxAmountUsd.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
      let res: Response;
      try {
        res = await f(`${origin}/v1/wallet/pay`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${o.apiKey}` },
          body: JSON.stringify({ card: o.card, url: r.url, maxAmount, idempotencyKey: r.idempotencyKey, ...(r.token ? { token: r.token } : {}), ...(r.method ? { method: r.method } : {}), ...(r.body !== undefined ? { body: r.body } : {}) }),
        });
      } catch (e) { throw new AgentVaultPayError("unavailable", `Agent Vault unreachable: ${(e as Error).message.split("\n")[0].slice(0, 100)}`); }
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; outcome?: string; txHash?: string; amount?: string; token?: string; network?: string; code?: string; reason?: string; error?: string; approvalId?: string };
      if (res.status === 401) throw new AgentVaultPayError("unauthorized", j.error ?? "Agent Vault rejected the API key");
      if (res.status === 202 || j.outcome === "pending") throw new AgentVaultPayError("pending_approval", "the payment waits for the owner's approval in Agent Vault", j.approvalId);
      const refusal = j.code ?? j.reason;
      if (refusal === "limit_reached") throw new AgentVaultPayError("limit_reached", "Agent Vault's spending rule stopped this payment (limit reached): the owner can resume it in the dashboard");
      if (refusal === "plan_quota_reached") throw new AgentVaultPayError("plan_quota_reached", "the Agent Vault plan's payment quota is used up");
      if (res.status >= 500) throw new AgentVaultPayError("unavailable", `Agent Vault error ${res.status}`);
      if (j.outcome === "paid" || (res.ok && j.ok && j.outcome !== "unpaid")) return { outcome: "paid", txHash: j.txHash, amount: j.amount, token: j.token, network: j.network };
      throw new AgentVaultPayError("unpaid", `not paid (${j.outcome ?? j.error ?? `HTTP ${res.status}`})`);
    },
  };
}

// Optional pre-payment check against vet402 (https://vet402.com/docs/api).
// Off unless VET402_API_KEY is set, and off under SIM. Before a paid gateway call it asks vet402
// whether the URL's x402 payment request matches what was recorded on-chain for that seller.
// - BLOCK: the call is refused before any payment is signed (same path as the daily budget).
// - ALLOW / WARN, an unknown URL, or vet402 unreachable: the payment goes ahead and the outcome is noted.
import { SIM } from "./sim.js";

const API = process.env.VET402_API ?? "https://vet402.com/api/v1";
const TIMEOUT_MS = 3000;
const ids = new Map<string, string | null>();

export type Vet402Check = { checked: false; note?: string } | { checked: true; recommendation: "ALLOW" | "WARN" | "BLOCK"; resourceId: string };

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`vet402 HTTP ${res.status}`);
  return res.json();
}

async function resourceIdFor(url: string, method: string): Promise<string | null> {
  const k = `${method} ${url}`;
  if (ids.has(k)) return ids.get(k)!;
  const r = await getJson(`${API}/resolve?method=${method}&q=${encodeURIComponent(url)}`);
  const id: string | null = r?.resource?.resource_id ?? null;
  ids.set(k, id);
  return id;
}

export async function checkBeforePay(url: string, method = "POST"): Promise<Vet402Check> {
  const key = process.env.VET402_API_KEY;
  if (!key || SIM) return { checked: false };
  try {
    const id = await resourceIdFor(url, method);
    if (!id) return { checked: false, note: "vet402: url not in catalog" };
    const d = await getJson(`${API}/resources/${id}/decision?role=payer`, { authorization: `Bearer ${key}` });
    return { checked: true, recommendation: d.recommendation, resourceId: id };
  } catch (e) {
    return { checked: false, note: `vet402: ${(e as Error).message.slice(0, 80)}` };
  }
}

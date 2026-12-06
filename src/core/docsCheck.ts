// Pure helpers for `npm run check:numbers` and `npm run check:evidence`: find the test counts and transaction hashes our documents quote.
// Documents state counts ONLY as "<N> app tests" and "<N> contract tests" so they can be checked mechanically.
export interface Found<T> { value: T; line: number; text: string }

export function findCounts(text: string): { app: Found<number>[]; contract: Found<number>[] } {
  const app: Found<number>[] = [], contract: Found<number>[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    // "N app tests" / "N contract tests" are count claims; "N contract test files" is not
    for (const m of line.matchAll(/\b(\d+)\s+app\s+tests?\b(?!\s+files?)/gi)) app.push({ value: Number(m[1]), line: i + 1, text: line.trim().slice(0, 120) });
    for (const m of line.matchAll(/\b(\d+)\s+contract\s+tests?\b(?!\s+files?)/gi)) contract.push({ value: Number(m[1]), line: i + 1, text: line.trim().slice(0, 120) });
  });
  return { app, contract };
}

export function findHashes(text: string): Found<string>[] {
  const out: Found<string>[] = [];
  text.split(/\r?\n/).forEach((line, i) => { for (const m of line.matchAll(/\b0x[0-9a-fA-F]{64}\b/g)) out.push({ value: m[0].toLowerCase(), line: i + 1, text: line.trim().slice(0, 120) }); });
  return out;
}

/** fields whose value is a transaction hash; a payment reference (`ref`), a key hash or a hash quoted inside an error message is not one */
const TX_KEY = /^(tx|hash|transaction|transactionHash|txHash)$|Tx$/;

/** the transaction hashes in a JSON evidence file, read by field name (line numbers point at the first line holding the value) */
export function findTxHashesInJson(text: string): Found<string>[] {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return findHashes(text); } // not valid JSON: fall back to the plain scan
  const values = new Set<string>();
  const walk = (v: unknown, key = "") => {
    if (typeof v === "string") { if (TX_KEY.test(key) && /^0x[0-9a-fA-F]{64}$/.test(v)) values.add(v.toLowerCase()); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, key); return; }
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(doc);
  const lines = text.split(/\r?\n/);
  return [...values].map((value) => { const i = lines.findIndex((l) => l.toLowerCase().includes(value)); return { value, line: i + 1, text: (lines[i] ?? "").trim().slice(0, 120) }; });
}

export function parseAppCount(out: string): number | null { const m = /ℹ tests (\d+)/.exec(out); return m ? Number(m[1]) : null; }
export function parseContractCount(out: string): number | null { const m = /(\d+) passing/.exec(out); return m ? Number(m[1]) : null; }

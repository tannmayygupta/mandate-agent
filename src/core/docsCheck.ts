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

export function parseAppCount(out: string): number | null { const m = /ℹ tests (\d+)/.exec(out); return m ? Number(m[1]) : null; }
export function parseContractCount(out: string): number | null { const m = /(\d+) passing/.exec(out); return m ? Number(m[1]) : null; }

// What an AI reviewer does first: "for every claimed integration, find the actual call site". This checks that every file path and every
// `npm run <script>` named in the README and docs exists, so nothing is claimed that is not in the repo. Exit 1 on any dead reference.
// Usage: npm run check:claims
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
const files: string[] = ["README.md", "llms.txt", "SECURITY.md", "CONTEXT.md", "AGENTS.md", "IMPLEMENTATION_STATUS.md", "TESTNET_EVIDENCE.md", "MAINNET_READINESS.md", "SECURITY_REVIEW.md", "TEST_STRATEGY.md", "HACKATHON_READINESS.md"].filter(existsSync);
// incident notes are history: they may name files that were deleted on purpose
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (f !== "incidents") walk(p); } else if (f.endsWith(".md")) files.push(p); } };
if (existsSync("docs")) walk("docs");

const PATH = /`((?:src|scripts|test|contracts|docs|\.github)\/[A-Za-z0-9_./-]+\.[a-z]+)`/g;
const SCRIPT = /npm run ([a-z0-9:_-]+)/g;
let bad = 0, checked = 0;
for (const f of files) {
  const text = readFileSync(f, "utf8");
  text.split(/\r?\n/).forEach((line, i) => {
    for (const m of line.matchAll(PATH)) { checked++; if (!existsSync(m[1])) { bad++; console.log(`DEAD PATH   ${f}:${i + 1}: ${m[1]}`); } }
    for (const m of line.matchAll(SCRIPT)) { checked++; if (!pkg.scripts[m[1]]) { bad++; console.log(`DEAD SCRIPT ${f}:${i + 1}: npm run ${m[1]}`); } }
  });
}
console.log(bad ? `\n${bad} dead reference(s) of ${checked} checked` : `\nall ${checked} referenced files and npm scripts exist`);
process.exit(bad ? 1 : 0);

// Every test count our documents quote must equal the real count. Runs both suites (or reads counts you pass) and checks README, docs, llms.txt and the pages.
// Exit 1 on any mismatch (the most common flaw in past submissions is stale numbers). Usage: npm run check:numbers [-- --app N --contracts M]
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { findCounts, parseAppCount, parseContractCount } from "../src/core/docsCheck.js";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? Number(process.argv[i + 1]) : undefined; };
const run = (script: string) => spawnSync("npm", ["run", script], { encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 });
let app = arg("--app"), contracts = arg("--contracts");
if (app === undefined) { console.log("running npm test ..."); const r = run("test"); app = parseAppCount(r.stdout + r.stderr) ?? undefined; }
if (contracts === undefined) { console.log("running npm run test:contracts ..."); const r = run("test:contracts"); contracts = parseContractCount(r.stdout + r.stderr) ?? undefined; }
if (app === undefined || contracts === undefined) { console.error("could not read the real test counts (did a suite fail to run?)"); process.exit(2); }
console.log(`real counts: ${app} app tests, ${contracts} contract tests`);

const files: string[] = ["README.md", "llms.txt", "SECURITY.md", "CONTEXT.md", "AGENTS.md", "IMPLEMENTATION_STATUS.md", "TESTNET_EVIDENCE.md", "MAINNET_READINESS.md", "SECURITY_REVIEW.md", "TEST_STRATEGY.md", "HACKATHON_READINESS.md"].filter(existsSync);
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(md|txt)$/.test(f)) files.push(p); } };
for (const d of ["docs"]) if (existsSync(d)) walk(d);
for (const f of readdirSync("src/web")) files.push(join("src/web", f));

let bad = 0, seen = 0;
for (const f of files) {
  const { app: a, contract: c } = findCounts(readFileSync(f, "utf8"));
  for (const x of a) { seen++; if (x.value !== app) { bad++; console.log(`MISMATCH ${f}:${x.line}: says ${x.value} app tests, real ${app}   | ${x.text}`); } }
  for (const x of c) { seen++; if (x.value !== contracts) { bad++; console.log(`MISMATCH ${f}:${x.line}: says ${x.value} contract tests, real ${contracts}   | ${x.text}`); } }
}
console.log(bad ? `\n${bad} stale number(s) of ${seen} checked` : `\nall ${seen} quoted counts match the real ones`);
process.exit(bad ? 1 : 0);

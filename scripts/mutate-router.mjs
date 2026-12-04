// Mutation check for contracts/PayoutRouter.sol: inject one realistic bug at a time and require the test suite to FAIL.
// A mutant that survives means the tests cannot see that class of bug. Always restores the original file.
// Usage: node scripts/mutate-router.mjs
import { readFileSync, writeFileSync, copyFileSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";

const FILE = "contracts/PayoutRouter.sol";
const BACKUP = "contracts/PayoutRouter.sol.orig";
const original = readFileSync(FILE, "utf8");

const mutants = [
  ["daily cap off-by-one (> becomes >=)", "if (usedAfter > l.dailyMax)", "if (usedAfter >= l.dailyMax)"],
  ["per-payout cap off-by-one (> becomes >=)", "if (amount > l.perTxMax)", "if (amount >= l.perTxMax)"],
  ["payee allowlist not enforced", "if (!isPayee[owner][payee]) revert NotPayee(payee);", ""],
  ["idempotency reference not enforced", "if (refUsed[owner][ref]) revert RefAlreadyUsed(ref);", ""],
  ["release goes to a hard-coded address, not the desk", "_transferFrom(token, owner, p.desk, amount);", "_transferFrom(token, owner, address(0xdead), amount);"],
  ["daily window is two days instead of one", "uint256 day = block.timestamp / 1 days;\n        uint256 usedAfter", "uint256 day = block.timestamp / 2 days;\n        uint256 usedAfter"],
  ["expiry boundary off-by-one", "if (p.expiresAt <= block.timestamp) revert Expired();", "if (p.expiresAt < block.timestamp) revert Expired();"],
  ["release uses the payout limit instead of the release limit", "_spend(releaseLimit[owner][token], releaseSpent[owner][token], token, amount);", "_spend(payLimit[owner][token], releaseSpent[owner][token], token, amount);"],
  ["pause switch ignored", "if (p.paused) revert PausedByOwner();", ""],
  ["daily spend not recorded", "spentByDay[day] = usedAfter;", ""],
  ["ref consumed before checks is removed from pay (no replay protection on pay)", "_useRef(owner, ref);\n        _spend(payLimit[owner][token]", "_spend(payLimit[owner][token]"],
  ["owner isolation broken: payees shared across owners", "isPayee[msg.sender][payee] = allowed;", "isPayee[address(0)][payee] = allowed;"],
  ["transfer failure ignored (false return accepted)", "if (ret.length != 0 && (ret.length < 32 || !abi.decode(ret, (bool)))) revert TransferFailed();", ""],
  ["zero amount accepted", "if (amount == 0) revert ZeroAmount();\n        if (!isPayee", "if (!isPayee"],
  ["reentrancy: the token is called BEFORE the reference and the daily counter are written", "_useRef(owner, ref);\n        _spend(payLimit[owner][token], paySpent[owner][token], token, amount);\n        _transferFrom(token, owner, payee, amount);", "_transferFrom(token, owner, payee, amount);\n        _useRef(owner, ref);\n        _spend(payLimit[owner][token], paySpent[owner][token], token, amount);"],
  ["no replay protection on release", "_useRef(owner, ref);\n        _spend(releaseLimit[owner][token]", "_spend(releaseLimit[owner][token]"],
];

copyFileSync(FILE, BACKUP);
let survived = 0;
const rows = [];
try {
  for (const [name, from, to] of mutants) {
    if (!original.includes(from)) { rows.push([name, "SKIPPED (pattern not found: update the mutant list)"]); survived++; continue; }
    writeFileSync(FILE, original.replace(from, to));
    const r = spawnSync("npx hardhat test nodejs", { shell: true, encoding: "utf8", timeout: 240_000 });
    const failed = r.status !== 0;
    const compileError = /Compilation failed|ParserError|DeclarationError|TypeError:/.test((r.stdout ?? "") + (r.stderr ?? ""));
    rows.push([name, failed ? (compileError ? "killed (does not compile)" : "KILLED by tests") : "SURVIVED  <-- tests cannot see this bug"]);
    if (!failed) survived++;
    console.log(`${failed ? "killed  " : "SURVIVED"}  ${name}`);
  }
} finally {
  writeFileSync(FILE, original);
  try { unlinkSync(BACKUP); } catch { /* ignore */ }
}
console.log(`\n${mutants.length - survived}/${mutants.length} mutants killed`);
process.exit(survived ? 1 : 0);

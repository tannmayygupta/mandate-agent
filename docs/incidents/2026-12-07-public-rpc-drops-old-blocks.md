# 2026-12-07: `npm run verify` failed a day after the run because public RPCs drop old blocks

**What happened.** The Sepolia run was recorded on 2026-12-06 and `npm run verify -- --network celo-sepolia` passed. About 15 hours later the same command reported `0/1 runs verified`. Every check passed except "evidence date is not before its last transaction": the public Forno RPC answered `eth_getBlockByNumber` for the run's last block with `block is more than 10064 blocks behind head`. Receipts, logs, code and the finalized block were still served; only the block's timestamp was not.

**Why it matters.** The headline command a judge is told to run would have failed for any reviewer who ran it more than a few hours after the run, with nothing wrong with the evidence.

**Fix.** `verifyRun` takes an optional second source for a block timestamp (`blockTime`). `scripts/verify.ts` supplies the explorer's block API. The explorer is consulted only when the RPC cannot serve the block, the check's detail names which source was used, and if both sources fail the check still FAILS. A date earlier than the block still fails whichever source answered. Tests: `test/verify-old-blocks.test.ts` (6 tests). Re-run on the real chain: 1 of 1 runs verified, timestamp from the explorer (2026-12-06T15:20:11Z, equal to what the RPC returned while it still served the block).

**What it cost in trust.** The timestamp now rests on the explorer for old runs. It is one check among 71; the receipts, transfers, events, code and finality still come from the RPC.

**Lesson.** A verifier that depends on archive-style reads must say what it depends on. If the RPC retention is a problem for a mainnet run, set `SEPOLIA_RPC_URL` or `CELO_RPC_URL` to an archive endpoint.
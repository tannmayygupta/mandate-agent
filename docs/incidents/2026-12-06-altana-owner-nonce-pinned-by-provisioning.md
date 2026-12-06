# 2026-12-06: a read-only Altana quote pinned the owner's nonce, and the owner's first plain transfer broke its account

Status: closed for testnet (fresh owner key, funder role, quote uses a throwaway key); the mainnet runbook carries the rule

## Summary
The first real Celo Sepolia run deployed the router and every mock contract, then failed at the owner's one-time setup with the relay error `invalid auth item nonce, expected 1, got 0`. A retry failed identically. The test owner had never been delegated on chain (no code, nonce 1).

## Cause
`npm run altana:quote` asks the relay for a grant quote. The relay only quotes accounts it knows, so the quote provisions the account: it records an EIP-7702 authorization signed at the EOA's nonce at that moment (0). The e2e then funded the desk with a plain transfer from the owner, which moved the nonce to 1. From then on every relayed call carried the recorded authorization (nonce 0) and the relay refused it. Calling `createWallet` again did not replace the record.

## Identifiers
Owner `0xd5bf826eeAc75EeCc00C7628aF7671De1BB38146` on Celo Sepolia (nonce 1, no code). The relay's message is in `evidence/sepolia-e2e-*.json` from the failed attempts. The SDK's own error table (`@altananetwork/sdk/dist/errors.js`) names the cause: "the EOA's nonce having moved on".

## What changed
* `scripts/sepolia-e2e.ts`: the Altana owner is a fresh key (`SEPOLIA_OWNER_PRIVATE_KEY`) that sends no plain transaction; the old owner only funds (`TEST_OWNER` becomes the funder). With no funder, the script refuses to top up the desk from the owner.
* `scripts/altana-quote.ts`: quotes for a throwaway key by default; `--as-owner` is explicit and prints the rule.
* The report is written after every step, so a failed run keeps its hashes.

## Rule (mainnet runbook)
Once an owner address has been quoted or provisioned by the Altana relay, it sends **nothing but relayed calls** until its first relayed call has landed. Fund the owner by sending TO it; never send FROM it as a plain EOA.

## Lesson
A "read-only" call to a stateful service is not necessarily read-only. Check what the service records.

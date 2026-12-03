# 2026-12-04: the Altana wallet setup needs about 20 CELO, not 0.5

Status: closed (budget and thresholds corrected); the real spend is NOT DONE

## Summary
Our budget assumed the owner's one-time Altana setup (the KeyStore registration, paid in CELO) would cost about 0.5 CELO, which the hackathon faucet (0.25 CELO per claim) could roughly cover. A read-only quote on the real Altana relay (`client.quoteGrantSession`) says the registration needs **9.69 CELO, with about 19.38 CELO recommended**, payable only in CELO. On Celo Sepolia the same quote is about 0.19 (0.38 recommended). At today's Textile preview (10 CELO is about 0.57 USDT) the mainnet requirement is only about $1.10, but it is about 20 times more CELO tokens than planned and far beyond the faucet.

## Identifiers
`scripts/altana-quote.ts` (`npm run altana:quote`, `--verbose` for the full quote); `scripts/preflight.ts` (owner threshold now 20 CELO); `scripts/sepolia-e2e.ts` (funding gate now 1 test CELO). Documents corrected: `SUBMISSION-STRATEGY.md`, `PLAN-4-TRACKS.md`, `REFERENCE-enrollment-tag-docs.md`, the friend PRD.

## Why
Ours: we assumed the fee from a doc line ("registration fee is paid in CELO") without asking the relay for the number.

## What changed
Thresholds and docs corrected; the quote is a repeatable command; the funding advice is now "buy about 25 CELO or swap a few USDT" instead of "claim the faucet".

## Risks that remain
The quote is the relay's estimate at one moment; the real charge happens only at the first grant. CELO's price moves; the 19.38 figure includes the relay's own buffer.

## Lesson
Ask the real system for the number before budgeting; a read-only quote costs nothing.

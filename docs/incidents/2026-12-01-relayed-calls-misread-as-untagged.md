# 2026-12-01: our tag check would have reported relayed calls as untagged

Status: closed in `6e57b9b`; crediting itself still unconfirmed on chain

## Summary
`LivePort` marked a transaction as tagged only if our tag was at the tail of the top-level calldata. While reading the attribution-tags builder guide we learned that relayed (Altana, EIP-7702) transactions are credited through the signed intent, where our tag sits inside each call's data. The code already appended the tag to every relayed call, but its measurement would have said "not tagged" and our docs had assumed relayed calls are probably not counted.

## Identifiers
Commit `6e57b9b`; `src/live/livePort.ts` (`credited`, `tailTagged`); `docs/adr/0003-measure-tag-crediting-per-transaction.md`.

## Why
Ours: an assumption about the relay that we never checked against the documentation.

## What changed
`credited()` uses the SDK decoder (`verifyTx`) and falls back to the tail check; the Sepolia end-to-end records both (`creditedBySdk`, `tailTagged`).

## Risks that remain
Whether the hackathon indexer credits relayed calls is not confirmed until a real mainnet transaction is checked.

## Lesson
Read the primary documentation before designing around a guess.

# 2026-12-01: Self SDK returns no person id when the sybil limit is "unlimited"

Status: closed in our code; the SDK behaviour is unconfirmed upstream

## Summary
Self's track page and docs say to use `.sybilLimit(0)` while testing and to group agents by `nullifier` for per-person limits. In `@selfxyz/agent-sdk` 0.3.1, `SelfAgentVerifier` only reads the human nullifier when `maxAgentsPerHuman > 0`. With `.sybilLimit(0)` every agent reports `nullifier = 0` and `agentCount = 0`, so a per-person limit keyed by nullifier would treat every person as one person (or none).

## Identifiers
`node_modules/@selfxyz/agent-sdk/dist/SelfAgentVerifier.js` (`checkOnChain`, the `if (this.maxAgentsPerHuman > 0)` branch). Our code: `src/gateway/identity.ts` (`selfIdentityGate`); tests in `test/gateway.test.ts` ("a zero nullifier ... REFUSE").

## Why
Theirs: a docs and SDK mismatch. Ours (avoided): we read the source before relying on the documented pattern.

## What changed
We use the registry's maximum (10 agents per human) as the sybil limit so the nullifier is always read, and the gate refuses any result with a zero nullifier or agent id (fail closed). Found by reading the SDK code, not by running it against mainnet.

## Risks that remain
We have not run the verifier against a real mainnet registration yet (NOT DONE). The behaviour above is read from the code of version 0.3.1 and is worth reporting to Self with a reproduction.

## Lesson
Verify a documented pattern against the code that implements it, especially when it decides who counts as the same person.

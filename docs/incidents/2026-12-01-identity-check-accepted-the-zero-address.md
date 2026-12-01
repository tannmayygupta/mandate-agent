# 2026-12-01: the identity re-check accepted an agent that does not exist

Status: closed

## Summary
`checkIdentity` read `ownerOf(agentId)` and treated any answer as "the agent exists". The test registry returned the zero address for an unknown id instead of reverting, so a check for agent 999 passed its first step. The real Celo registry is an ERC-721 and reverts for an unknown token, but a check that depends on that would silently pass against a registry that does not.

## Identifiers
`src/core/identity8004.ts` (`checkIdentity`); the tamper test in `test/contracts/identity.test.ts` ("unknown agent"); `contracts/mocks/MockIdentityRegistry.sol`.

## Why
Ours: we assumed one specific failure mode (a revert) for "not found".

## What changed
The zero address is now treated as "no owner (never minted, or burned)" and nothing else is checked for that agent. The mock keeps the lenient behaviour on purpose so the test keeps proving it.

## Risks that remain
The check has not been run against the real registry (NOT DONE: no identity is registered on Celo).

## Lesson
When a check can fail in two ways (a revert, an empty value), handle both.

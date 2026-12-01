# 2026-11-22: engine-on-chain tests leaked state between worlds

Status: closed

## Summary
Engine scenarios run against the real router bytecode deployed mock tokens at fixed addresses. Storage from one scenario leaked into the next and produced order-dependent results.

## Identifiers
`test/contracts/engine.chain.test.ts`.

## Why
Ours: each "world" reused the same token addresses without resetting chain state.

## What changed
Each world takes a Hardhat network snapshot and restores it afterwards (`networkHelpers.takeSnapshot().restore()`).

## Lesson
A test chain is shared mutable state; isolate every scenario.

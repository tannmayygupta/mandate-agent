# 2026-11-22: the first fuzz never triggered two core rules

Status: closed

## Summary
The first differential fuzz passed, but coverage counters showed that `OverDailyLimit` and `RefAlreadyUsed` were never hit. A green fuzz that never reaches a rule proves nothing about that rule.

## Identifiers
`test/contracts/router.fuzz.test.ts` (generator and coverage assertions).

## Why
Ours: the random generator drew amounts and refs so widely that daily totals rarely accumulated and refs never repeated.

## What changed
The generator was rewritten (amounts clustered near limits, refs reused on purpose, auto-repair of paused or expired state so runs continue), and every core rule's coverage became an assertion: the test now fails if a rule is not exercised. Runs were raised to 1,500 operations per seed.

## Risks that remain
Coverage is per rule, not per rule combination.

## Lesson
A fuzz must prove it reached what it claims to test.

# 2026-11-22: an expiry off-by-one survived the mutation check

Status: closed

## Summary
`npm run contracts:mutate` first reported 13 of 14 mutants caught. The survivor changed the expiry comparison by one second and no test noticed.

## Identifiers
`scripts/mutate-router.mjs`; boundary test in `test/contracts/router.test.ts`; boundary time jump in the fuzz.

## Why
Ours: tests used expiry times far from the boundary, so `<` versus `<=` was never distinguished.

## What changed
A unit test at exactly the expiry second and a boundary jump in the fuzz. The check now reports 14/14.

## Lesson
Test the boundary itself, not only both sides of it.

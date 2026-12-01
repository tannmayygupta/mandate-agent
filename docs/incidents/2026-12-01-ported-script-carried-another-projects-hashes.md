# 2026-12-01: a ported script listed another project's transaction hashes

Status: closed (this commit)

## Summary
`scripts/verify-proof.ts`, ported from Puente, contained a hard-coded list of Puente's transaction hashes (including an ERC-8004 agent id) and referenced a `docs/PROOF.md` that does not exist here. A reviewer could have read it as Mandate evidence from before the hackathon window. A crash-dump file (`bash.exe.stackdump`) was also tracked. The `/proof` page text also said `npm run verify` recomputes the totals, a command that does not exist.

## Identifiers
Removed `scripts/verify-proof.ts` and `bash.exe.stackdump`; corrected the text in `src/web/proof.ts`; added `*.stackdump` to `.gitignore`; stale comments in `scripts/register8004.ts` and `src/kit/identity.ts`.

## Why
Ours: the kit was ported wholesale and not audited for another project's artefacts or for claims about commands that were never built.

## What changed
Deleted the dead script and the dump, replaced the claim with an honest statement ("planned, not built"), and added the rule to `AGENTS.md`: do not add Puente evidence to this repository.

## Lesson
Audit ported code for foreign evidence and for claims about things that do not exist.

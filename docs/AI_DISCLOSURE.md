# AI disclosure

* Mandate was built with AI assistance (Claude Code). Commits made with it carry a `Co-Authored-By` trailer where applicable. The author directed the design, reviewed the changes and is responsible for them.
* AI is **not** in the money path: parsing and validation are deterministic code (`src/core/planner.ts`); no model signs, picks an amount or holds a key.
* Every claim in the README and `docs/CLAIMS.md` is backed by a runnable check or labelled DESIGN or NOT DONE.
* Ported code: `src/kit/` comes from the author's earlier project Puente (written 8 to 9 Nov 2026, before the hackathon window). Everything else was written in this repository since 20 Nov 2026.

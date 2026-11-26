# awaywork

Open-source harness that runs headless coding agents on a developer's real tasks, under rules they set, and paces their quota. Read `README.md`, then `docs/`: `guide/` and `extend/` for users and contributors, the rest is research.

## How we work

- **Simple beats clever.** The minimum that solves the problem. No option nobody asked for, no abstraction for single-use code.
- **Code speaks for itself.** Names carry the meaning; a comment is a one-liner explaining a why the code cannot.
- **Surgical diffs.** Every changed line traces to the task.
- **Vendor binaries only.** Never call a provider's backing API with a subscription credential; never store or proxy someone else's.
- **Guardrails are not negotiable.** Workers hold no write token and never pick where their work goes: awaywork does every write, where the config says. Nothing force-pushes, merges, approves, touches someone else's branch, or comments on someone's behalf. Awaywork writes to a tracker only on items a rule matched as the developer's own, its comments marked as awaywork's, at a destination the config names, and puts files only in the store the config names. It opens a new issue or page only as a rule's thread, one per item a rule matched as the developer's own, assigned to them, at the host the config names, and closes only its own threads. Awaywork pushes only branches that did not exist (named `away/<key>` unless configured), unless a rule opts in to fast-forwarding the developer's own PR branch (`deliver: push`), or it fast-forwards its own draft, while the draft's head is still the one it left, to continue work it started. A review it leaves (`deliver: pending_review`) stays the developer's pending one, which only they see until they submit it.
- **What a person decides lives on the item.** An approval, an answer or a plan is read back from the item or its thread, and the state dir is only a cache. The exceptions are a skip and a pause (`awaywork skip`, `awaywork pause`), which stay local: a timed "not now, on this machine".
- **State what you checked, not what you believe.** A finding names its evidence; research tags claims [V]/[C]/[I] as in `docs/providers.md`.
- **Docs talk dev to dev.** Guides are plain, dry, readable and actionable, and the README adds one sentence of hook at most; both stay generic ("Claude Code, Codex and friends") and show real output instead of describing it. Research docs stay dry and evidence-tagged. Capitalize Awaywork only at a sentence start, keep it lowercase elsewhere, and put the command in backticks (`awaywork plan`).
- **Formatters own the layout.** Biome formats code, Prettier Markdown and YAML; Markdown prose is one line per paragraph. Run `pnpm format`; `pnpm lint` checks.
- **No dates in docs.** Git history owns time.
- **Docs follow the code.** A change to the CLI or the config schema runs `pnpm docs:gen` (from source, no build) and updates the guides it touches; CI fails on stale generated docs.
- **Conventional commits.** Commit subjects and PR titles are `type(scope): summary`, scope optional, types `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`; `!` before the colon marks a breaking change. The summary is imperative, lowercase, no period; the whole subject fits in 72 characters. Branches are `type/short-slug` (`fix/table-test-rows`). Squash subjects become the release notes.
- **Branches only move forward.** Merge on green CI. Update a pushed branch by merging `main` into it; never rebase or force-push it.

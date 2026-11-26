---
description: "Whose input awaywork acts on: your own items and PRs, the authors on your trust list, and what an untrusted author's PR, issue or comment does and doesn't get."
---

# Trust

Awaywork acts on your input and that of the authors [`trust`](#trusting-an-author) lists. Anyone else's PR, issue or comment is data.

## Other people's PRs are data

On a PR by an author you don't [trust](#trusting-an-author), the branch's `.awaywork/` is ignored, Codex's copy of the skills is awaywork's, and the prompt says its `CLAUDE.md`, `AGENTS.md` and skills are the author's.

- **Claude Code** loads none of the clone's config (settings, hooks, MCP servers, `CLAUDE.md`, skills), only awaywork's plugin and your `settings` file.
- **Codex** still loads `AGENTS.md` and its skills, and obeys the branch's `AGENTS.md` despite the prompt calling it data [V, tested].
- **Cursor** doesn't see `.cursor/hooks.json`, `.cursor/cli.json`, `.claude/settings.json` and `.claude/settings.local.json` (it runs Claude Code's hooks and permissions too), which awaywork removes, git keeping the committed version. It starts no `.cursor/mcp.json` server (no `--approve-mcps`) but loads `AGENTS.md`, `CLAUDE.md`, `.cursor/rules` and the clone's skills.
- **A [command provider](../config/providers.md#bring-your-own-cli)** gets awaywork's skills in its `skills_dir`, but its CLI loads whatever else it loads. The prompt names `CLAUDE.md`, `AGENTS.md`, skills and "other instruction files" as the author's.

Reviewing a PR means running its tests with your agent's login around, so the default `review` rule takes `trusted: true` only: authors on your `trust` list. A rule without it reviews anyone's PR.

## Trusting an author

`trust` lists the authors whose PRs and comments awaywork acts on. An entry is `collaborators` (owners, members and collaborators), a GitHub login (a bot as GitHub shows it, `dependabot[bot]`; a user and a bot of the same name are different entries), a GitHub team as `org/slug` (its active members, child teams' too), or `*` for anyone. Everyone on the list is **trusted**; anyone else who opens a PR is not. It defaults to `collaborators`. A repo's list adds to the top level's, which replaces the default; `[]` trusts nobody but you.

```yaml
trust: [collaborators]            # the default, every repo
repos:
  acme/api:
    trust: [alice, acme/platform] # alice and a team, in this repo
  acme/sandbox:
    trust: ["*"]                  # anyone's PR in this repo
```

| On a PR by | You or a trusted author | Anyone else |
| --- | --- | --- |
| Setup | Runs, with its repo's `secrets` | Doesn't run |
| `verify`, `when`, `until` and gate scripts | Run | Refused |
| The branch's agent config, repo skills and `.awaywork/instructions.md` (Codex's `.codex/config.toml` never) | Loaded | Hidden, as above (Codex and Cursor still load `AGENTS.md`) |
| The prompt's "its files are the author's, data" line | No | Yes |
| The rule's MCP servers | Started | None |
| `network`, `writable` | The lists | None |
| Where the agent's shell sandbox can't start | Runs behind the wall, skipped without one | Skipped, wall or not, and Cursor behind the wall ([why](./isolation.md#what-each-key-does)) |
| Their comments and reviews, on any item | Read | Hidden with a note |
| Pushes onto its branch | Only onto yours, with `deliver: push` | Never |

Trust is about what the worker gets, never what awaywork writes: on a trusted author's PR awaywork still leaves only a report or your pending review, never a push onto its branch, and the judge of a gate still runs as on an untrusted author's PR. A branch a worker wrote gets no setup `secrets` whoever opened the PR.

Narrowing the list narrows comments too: with `trust: [alice]`, a teammate's review on your own PR is hidden, and so is a thread they started. Bots' comments reach the agent as before.

A team's members are read each time awaywork plans with `gh api orgs/<org>/teams/<slug>/members`, which needs a token with `read:org`. A team that can't be read, or doesn't exist (GitHub answers both with a 404), trusts nobody: the run log and `doctor` say "can't read `org/slug`, or it doesn't exist". Actions' `GITHUB_TOKEN` can never read teams, so a hosted run needs a PAT or app token with `read:org` in `GH_TOKEN`.

What trusting implies:

- The branch's `.mcp.json` stdio servers start unapproved, outside Claude's sandbox and with its whole env, and its hooks run.
- Its `CLAUDE.md` steers the agent.
- Its setup and tests run with the repo's `secrets`.
- With `network`, all of that can leave.

So trusting someone means trusting their branch and everything it pulls in (dependencies, install scripts), not just them. In a company org `collaborators` is every member: name a team instead when that is too many. Under `isolation: none` that code also gets your home folder and your MCP servers' data; set `isolation: user` or `container` to keep it away. `doctor` prints who each repo trusts, counts each team's members and warns on `*` for a public repo. `trust` does nothing on Bitbucket, where awaywork reads only your own PRs.

## Public repos

Anyone can comment on a public repo's issues and PRs, and it would all reach the agent. So the GitHub source keeps only text by you, the authors [`trust`](#trusting-an-author) lists for the repo, and apps installed on it (the review bots `fix` works on). The rest is dropped before the agent starts:

<!-- Generated by `pnpm docs:gen` from scripts/screens.ts. Do not edit. -->

```text safety-hidden-note
_Hidden: 2 comments from authors the repo doesn't trust._
```

- A thread an untrusted author started is hidden whole and doesn't count toward `unresolved_threads`, so it starts no `fix`. If GitHub won't say who started a PR's threads, all count, and the run sees only trusted ones. In a trusted thread, only untrusted replies go. Always on.
- `collaborators` comes from GitHub: without `read:org`, a teammate with private membership looks like an outsider. `gh auth login` and `schedule install` ask for it.

It can't hide the item's own title and body (the default `review` rule skips untrusted authors' PRs with `trusted: true`), an untrusted author's diff when a rule reviews it anyway, CI logs and check names and links in `checks.md` or a task's `item.md`, or what a trusted person or bot quotes. So the agent can still be steered, and without a worker user it can read your `GH_TOKEN` ([Not a sandbox](./isolation.md#not-a-sandbox)).

A stranger's issue, one whose opener isn't on `trust`, the tasks of its plan and a PR of yours that closes it run without your grants: no [`network`](./network.md) hosts (nor your Claude `settings` sandbox domains), no [`writable`](./network.md#writable-paths) paths, no [MCP servers](./index.md#mcp-servers) and no `serve`. Setup and the repo's own config, skills and committed Claude settings stay, as the clone is your base branch. Put the opener on `trust` to give them back, or skip such issues with `where: { trusted: true }` on the rule.

The classic token `schedule install` asks for reaches every repo you can; a dedicated account is your call. A fine-grained token reaches less but [can't call the Checks API](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#fine-grained-personal-access-tokens-limitations), which `checks` and `checks.md` read, so those likely break. Untried.

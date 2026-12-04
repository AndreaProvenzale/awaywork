---
description: For a coding agent asked to install awaywork. Check the requirements, install the CLI and the away skill for the agent it runs in, then hand the setup to that skill in a fresh session.
---

# Install awaywork

This page is for a coding agent the developer asked to install awaywork. Your part is the install. The `away` skill does the setup, in a fresh session where it's loaded. Say what each step does and ask before you run it.

1. **Check.** Run `node --version` (needs 22 or later) and `git --version`. Check that the forge their code lives on is logged in: `gh auth status` for GitHub, `twg` and an SSH key for Bitbucket Cloud ([requirements](./guide/getting-started.md#requirements)). Name anything missing and how to get it. Don't install Node, and don't log anyone in.
2. **The CLI.** Run `npm install -g awaywork`, then `awaywork --version`. If it's already installed, run `npm install -g awaywork@latest`, but only if they want it.
3. **The skill,** for the agent you run in:
   - Claude Code: `claude plugin marketplace add AndreaProvenzale/awaywork`, then `claude plugin install awaywork@awaywork`. It adds `/away` and the pane beside the chat. If `claude plugin list` already has `awaywork@awaywork`, run `claude plugin marketplace update awaywork` instead.
   - Codex: `codex plugin marketplace add AndreaProvenzale/awaywork`, then `codex plugin add awaywork@awaywork`.
   - Another agent that loads skills from a folder: link `$(npm root -g)/awaywork/plugin/skills/away` into it, e.g. `~/.agents/skills/away`.
   - No skills support: skip this step.
4. **Hand off.** A skill installed now loads in the next session. Stop here and give them the line that starts the setup:
   - Claude Code: `/exit`, then `claude "/away set up awaywork"`.
   - Codex: `codex "Use awaywork:away to set up awaywork"`.
   - Another agent: a new session, with `Use the away skill to set up awaywork`.
   - No skills support: don't hand off. Read `$(npm root -g)/awaywork/plugin/skills/away/SKILL.md` whole and follow it from here.

Don't write a config, ask for a token or start a run here: the skill does the setup, and writes only on the developer's yes. Don't run `awaywork init` either: it needs a terminal and opens Claude Code itself.

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://andreaprovenzale.github.io/awaywork/brand/lockup-horizontal-dark.svg">
    <img src="https://andreaprovenzale.github.io/awaywork/brand/lockup-horizontal.svg" alt="awaywork" height="56">
  </picture>
</h1>

**You're away, your agents work**

> Run your coding agents on your real tasks, under rules you set. It paces your quota and brings you only the decisions that matter.

You log off with red CI, 11 PR comments and a QA ticket that just says "broken on Safari"; your agents pick them up.

Awaywork is a CLI. It pulls items from your forge and task tracker, and rules you write pick what runs and with which skill. The vendors' stock agent CLIs do the work headless, with your login. You get draft PRs, reports and questions on your own items, and you decide at the points that matter: what it reaches, whose PRs it trusts, approving a plan, answering a question, settling what a gate flagged, merging.

```mermaid
flowchart LR
  subgraph awaywork["awaywork: plain code"]
    direction TB
    pick["collect items, match rules,<br/>budget the quota"]
    publish["push a branch, open the PR,<br/>post on your item"]
  end
  pick -- dispatch --> worker["worker: your agent CLI<br/>in a clone, no forge token"]
  worker -- commits --> publish
```

## Quick start

```sh
npm i -g awaywork
awaywork init                 # opens Claude Code on /away, which sets it up with you
awaywork plan                 # a dry look at the next run; only a tiny quota probe
awaywork run --unit <item>    # one item for real
awaywork report               # what a run left: ⏎ reads a unit, o opens its PR
awaywork schedule install     # asks: this machine (launchd, systemd or cron), GitHub Actions or a container
```

No Claude Code? Codex gets the same skill through [its plugin](docs/guide/agents.md#codex-and-friends) and other agents from the package, and `awaywork init --yes` writes the detected defaults without asking, for a container or CI. Or [write the config by hand](docs/guide/getting-started.md#configure): a few lines of YAML.

![awaywork plan loading its steps and showing the next run's units, then awaywork report on the night's run: a review report opened and a draft PR's diff](https://andreaprovenzale.github.io/awaywork/demo/quickstart.gif)

## What it can do

| Capability | What you get |
| --- | --- |
| [Rules](docs/guide/how-it-works.md#the-queue) | An ordered list: each item takes the first rule it matches. With none, nothing runs |
| [Skills](docs/guide/skills.md) | Plain Markdown: `fix`, `implement`, `review`, `plan` and more built in. Eject one or write your own |
| [Chains and loops](docs/guide/config/chains.md) | More steps after a rule's skill, in the same clone: conditions, review-and-fix loops, pushing onto your PR |
| [Plans](docs/guide/workflows/plans.md) | A feature split into tasks on your card. Once you approve, they run as PRs or reports, across repos too |
| [Gates](docs/guide/workflows/gates.md) | A glob, a script or a judge spots a change that wants a human and puts a decision card on top of the PR or post |
| [Network](docs/guide/safety/network.md) | Hosts the agent may reach, none by default |
| [Trust](docs/guide/safety/trust.md#trusting-an-author) | Whose PRs get your setup and MCP, collaborators by default. Anyone else's is data |
| [Posts that wait](docs/guide/workflows/posts.md#posts-that-wait) | A result lands on your item and waits; your approve hands the item to the next rule |
| [Threads](docs/guide/workflows/posts.md#threads) | A card that can't take awaywork's posts gets a GitHub issue for them, assigned to you, or a page on a host of your own |
| [Store](docs/guide/workflows/store.md) | Files a post pins go wherever your command puts them, and the next unit gets them back |
| [Results](docs/guide/results.md) and [notify hooks](docs/guide/results.md#notify) | How far each rule's result reaches, and your own command for Notion, Slack and the like |
| [`/away` pane](docs/guide/away.md#the-pane) | Beside the chat in Claude Code: what needs you and what ran, with keys to skip, approve or start an item |
| [Quota pacing](docs/guide/how-it-works.md#budget) | A ceiling per run spreads your quota over its window and keeps a reserve. Agents whose quota can't be read get fixed caps |

## Guardrails

Settings you control, and rules that never move, whatever the config says.

### Yours to set

- **Rules** pick what runs. With none, nothing does.
- **`deliver`**: a draft PR from a new branch by default, or a ready PR, a push onto your own PR or your pending review.
- **`network`**: the hosts the agent's shell may reach, none by default.
- **`trust`**: whose PRs get your setup and MCP, `collaborators` by default. Anyone else's PR is data.
- **`isolation`**: with `none`, the default on your machine, the agent runs as you and reads what you can. `user` and `container` keep your files out of reach; hosted runners and awaywork's image always use `user`.
- **`mcp`**: the servers, and their secrets, a rule's units get. None by default.

### Never moves

- **The agent holds no write token.** Only its own login reaches it, plus the secrets of any MCP servers a rule names: no forge token, no other agent's login. PR diffs, threads and CI logs are prefetched into files, and awaywork does every write, where the config says.
- **It pushes only branches that didn't exist** (`away/<key>` unless configured), unless a rule opts in to fast-forwarding your own PR's branch (`deliver: push`), or it fast-forwards its own draft, while the draft's head is still the one it left, to continue work it started.
- **It never force-pushes, merges or approves,** touches someone else's branch, or comments on someone's behalf.
- **It writes to a tracker only on items a rule matched as yours,** at a destination the config names, its comments signed `— awaywork`: a step's questions, a rule's plan or a unit's result. Your reply there runs it again. A rule can opt in to moving your item once its work is published (`on_done`).
- **It opens a new issue or page only as a rule's thread,** one per item a rule matched as yours, assigned to you, at the host the config names, and closes only its own threads.
- **Files go only in the store the config names.**
- **A review stays yours.** With `deliver: pending_review` it's your pending review, which only you see until you submit it.
- **It runs the vendor's own binary with your login.** It never calls the backing API with a subscription credential, and never stores or proxies someone else's.
- **A watchdog cleans up** after every worker and kills units that eat all the RAM or disk.

More in [Safety](docs/guide/safety/index.md).

## Supported

| Agents | Sources | Runs on |
| --- | --- | --- |
| Claude Code, Cursor (with a `CURSOR_API_KEY`, even locally), Codex (experimental, not on GitHub-hosted runners) | GitHub, Asana, Linear, Jira Cloud | launchd, systemd, cron, GitHub Actions, Docker |

More agents and task trackers are on the way, or bring your own: [add a provider](docs/extend/providers.md), [add a source](docs/extend/sources.md), or point a [custom source](docs/guide/config/custom-sources.md) at any script that prints JSON. Needs Node 22+, `git`, and `gh auth login`, or `twg` and an SSH key for [Bitbucket Cloud](docs/guide/config/sources.md#bitbucket-and-jira).

## Docs

The site: https://andreaprovenzale.github.io/awaywork/. Setting it up with an agent? Point it at [`llms.txt`](https://andreaprovenzale.github.io/awaywork/llms.txt).

| Page |  |
| --- | --- |
| [Getting started](docs/guide/getting-started.md) | Install, first plan, first unit, first schedule |
| [How it works](docs/guide/how-it-works.md) | Items, the queue, units, budget, routing, the worker, delivery |
| [`/away` in Claude Code](docs/guide/away.md) | The plugin: setup in rounds of questions, the pane beside the chat and its keys |
| [Plan, run, report](docs/guide/running.md) | Reading the plan, running one unit, the morning report |
| [Configuration](docs/guide/config/index.md) | The config file by example. The schema holds across minor releases, [experimental keys aside](docs/guide/config/index.md#stability) |
| [Workflows](docs/guide/workflows/index.md) | Questions, drafts that continue, gates, plans, posts that wait, threads, the store |
| [Chains](docs/guide/config/chains.md) | More steps after a rule's skill: loops, conditions, stacked PRs, pushing onto your PR |
| [Where results go](docs/guide/results.md) | Who sees what, and notify hooks for Notion, Slack and the like |
| [Custom sources](docs/guide/config/custom-sources.md) | Any task tracker, through a command that prints your items as JSON |
| [Skills](docs/guide/skills.md) | Built-ins, ejecting, writing your own |
| [Scheduling](docs/guide/scheduling/index.md) | launchd, systemd, cron, GitHub Actions, a container |
| [Safety](docs/guide/safety/index.md) | Guardrails and vendor terms |
| [With an AI agent](docs/guide/agents.md) | The skill for Codex and friends, a prompt to paste, and the machine-readable docs and commands |
| [Suggested rules](docs/guide/suggest.md) | Rules, routines and `AGENTS.md` lines from your own sessions and PRs |
| [CLI reference](docs/reference/cli.md) | Every command |
| [Config reference](docs/reference/config.md) | Every key with its type and default |
| [Adding a provider](docs/extend/providers.md), [a source](docs/extend/sources.md) | Contributing adapters |
| Research: [providers](docs/providers.md), [sources](docs/sources.md) | What each vendor and tracker allows, with evidence |

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

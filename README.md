<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://andreaprovenzale.github.io/awaywork/brand/lockup-horizontal-dark.svg">
    <img src="https://andreaprovenzale.github.io/awaywork/brand/lockup-horizontal.svg" alt="awaywork" height="56">
  </picture>
</h1>

**You're away, your agents work**

> A software factory on your own subscription, under rules you set. It turns unused tokens into finished work, and leaves you only the decisions.

You built the inner loop: skills, lint rules, hooks, tests that fail for the right reason. Awaywork is the outer loop that runs it while you're away: it picks up red CI, review requests and sprint cards, runs Claude Code, Codex and friends headless on each, and brings back a [deliverable](docs/guide/how-it-works.md#delivery) you decide on.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://andreaprovenzale.github.io/awaywork/brand/hero-dark.svg">
  <img src="https://andreaprovenzale.github.io/awaywork/brand/hero.svg" alt="awaywork takes items from your tracker, runs Claude Code, Codex or Cursor on each under your rules, and leaves PRs and decisions for you; it runs on your machine, GitHub Actions or a VPS" width="100%">
</picture>

Every stage is yours, in one YAML file:

- **What runs:** [rules](docs/guide/config/queue-rules.md) map items to [skills](docs/guide/skills.md), built in or your own, with a [provider and model](docs/guide/config/providers.md) per rule or step.
- **What it reaches:** [isolation](docs/guide/safety/isolation.md), [network](docs/guide/safety/network.md), [MCP servers](docs/guide/config/mcp.md) and [whose PRs it trusts](docs/guide/safety/trust.md), each closed until you open it.
- **What checks it:** [loops](docs/guide/config/chains.md#loops) until tests pass or the reviewer approves, [gates](docs/guide/workflows/gates.md) that hold a risky change for you, and [proving](docs/guide/workflows/proving.md) against your running app.
- **Where it lands:** a [PR, a push onto yours, a pending review, a report](docs/guide/results.md), or a [plan](docs/guide/workflows/plans.md) that waits for your approval.
- **When it runs:** in your windows, within a [quota ceiling](docs/guide/how-it-works.md#budget), on [your machine, GitHub Actions or your own server](docs/guide/scheduling/index.md).

Example rule: Claude implements a labelled issue, Codex reviews until tests pass, and migrations wait for you.

```yaml
queue:
  - skill: implement
    where: { type: issue, label: awaywork } # your issues labelled awaywork
    deliver: pr
    serve: true # starts the repo's app for the agent to try
    network: [registry.npmjs.org] # the only host its shell can reach
    then:
      - loop: [{ skill: review, provider: codex }, fix] # Codex reviews, Claude fixes
        until: { command: pnpm test, verdict: approve } # tests pass and Codex approves
        max: 3
    gates:
      migrations: { changed: ["**/migrations/**"] } # touching one: a draft PR with a decision card
```

## Quick start

Paste this to your coding agent:

```text
Install awaywork for me, following
https://andreaprovenzale.github.io/awaywork/install.md
```

It installs the CLI and the [`/away` skill](docs/guide/away.md), then gives you the line that starts the setup in a fresh session. Or from your shell, where `init` installs the plugin and opens Claude Code on `/away`:

```sh
npm i -g awaywork && awaywork init
```

`/away` looks around, asks in rounds of questions and writes the config only on your yes. It never sees a token, and widening what a rule reaches gets its own question. Then:

```sh
awaywork plan                 # a dry look at the next run; only a tiny quota probe
awaywork run --unit <item>    # one item for real
awaywork report               # what a run left: ⏎ reads a unit, o opens its PR
awaywork schedule install     # asks: this machine (launchd, systemd or cron), GitHub Actions or a container
```

![awaywork plan loading its steps and showing the next run's units, then awaywork report on the night's run: a review report opened and a draft PR's diff](https://andreaprovenzale.github.io/awaywork/demo/quickstart.gif)

## Trust

It assumes the model will get fooled. What it reaches is closed until you open it; what it writes never moves, whatever the config says.

**Yours to open:** the rules, and what `deliver`, `network`, `trust`, `mcp` and `isolation` allow. Each starts at its narrowest, except `isolation` on your machine: the agent runs as you until you pick `user` or `container`.

**Never moves:**

- **The agent holds no write token,** only its own login and a rule's MCP secrets. Awaywork does every write, where the config says, and refuses one that holds a secret it knows.
- **It pushes only branches that didn't exist** (`away/<key>`), unless a rule opts in to fast-forwarding your own PR (`deliver: push`), or it continues its own draft while the head is still the one it left.
- **It never force-pushes, merges or approves,** touches someone else's branch, or comments on someone's behalf.
- **It writes to a tracker only on items a rule matched as yours,** signed `— awaywork`, at a destination the config names: comments and its own threads. Files go only in the store the config names.
- **It runs the vendor's own binary with your login,** never the backing API with a subscription credential, never someone else's login.

More in [Safety](docs/guide/safety/index.md).

## Proof

Every result is told to state what it checked.

- **Each worker states** the commands it ran, their result and what it couldn't verify: in the PR body, the report and the post on your item.
- **[Gates](docs/guide/workflows/gates.md)**: a glob, a script or a judge spots a change that wants a human (a migration, a new route, a bumped dependency) and puts a decision card on top. They fail closed.
- **[Proving a change](docs/guide/workflows/proving.md)**: a skill of your own runs it against the card's acceptance criteria and leaves the screenshots, and gates check what it left.

## Pace

Two budgets: your quota and your attention.

- **[Quota](docs/guide/how-it-works.md#budget)**: a ceiling per run spreads it evenly over its window and keeps a reserve. A run while you're around stops earlier on the 5 h session, so yours still work. Agents whose quota can't be read get fixed caps.
- **[Your review time](docs/guide/how-it-works.md#skipped-units)**: it doesn't add to work you haven't read. A unit (one item, or a few about the same feature) waits while its PR, question or plan waits on you, and `units_max_open` caps what's open at once, so a week away isn't a week of drafts.
- **[Your calendar](docs/guide/running.md#why-a-unit-waits)**: it runs in the windows you set, and `awaywork pause --until` holds it for a holiday.

## Supported

- **[Agents](docs/guide/config/providers.md#providers):** Claude Code, Cursor (with a `CURSOR_API_KEY`, even locally), Codex (experimental, not on GitHub-hosted runners).
- **[Sources](docs/guide/config/sources.md):** GitHub, Bitbucket Cloud, Asana, Linear, Jira Cloud.
- **[Runs on](docs/guide/scheduling/index.md):** launchd, systemd, cron, GitHub Actions, Docker.

Needs Node 22+, `git`, and `gh auth login`, or `twg` and an SSH key for [Bitbucket Cloud](docs/guide/config/sources.md#bitbucket-and-jira). Bring your own [provider](docs/extend/providers.md), [source](docs/extend/sources.md), or a [custom source](docs/guide/config/custom-sources.md): any script that prints JSON.

## Docs

On [the site](https://andreaprovenzale.github.io/awaywork/): start with [Getting started](docs/guide/getting-started.md) and [How it works](docs/guide/how-it-works.md); every command and key is in the [CLI](docs/reference/cli.md) and [config](docs/reference/config.md) reference. Agents read [`llms.txt`](https://andreaprovenzale.github.io/awaywork/llms.txt). What each vendor and tracker allows, with evidence: [providers](docs/providers.md), [sources](docs/sources.md).

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

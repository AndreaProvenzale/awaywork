---
description: Where a unit's results go and who sees them, in four families (commits, files, posts and signals), from the morning report and pending reviews to draft and ready PRs, and the notify hook that runs your command after each step and each run.
---

# Where results go

A run is done and you want to know what it left, where, and who it pinged. A unit leaves commits or a report, plus files. Commits become a PR. A report goes into the morning report, and onto the item when the rule posts. The files a PR or a post pins go to the [store](./workflows/files.md#the-store) when you set one. The model writes the content, the config picks the destination, and awaywork or your own [notify](#notify) hook does the write, never the model. The integrity rules in [Safety](./safety/publishes.md) never move. How far a result reaches is your call per rule, quiet by default.

A unit's output falls in four families. A PR, or a post that waits, is a proposal you decide on: you merge the PR, or `approve` the post. [`on_done`](./config/queue-rules.md#on-done) fires once the PR opens or the push lands, and on a post once it's posted; only a report post that waits holds its move until you `approve`. A plan is a report whose `plan.yml` fans out once you approve it, or once it goes ahead under `wait: false`. `deliver` is what the rule hands over:

| Family | What it is | Set by |
| --- | --- | --- |
| [Commits](#commits) | A PR, or a push onto your own PR | `deliver: draft_pr`, `pr`, `push` |
| [Files](#files) | `.away/out/` (`report.md`, `plan.yml`, `review.json`, evidence) and the store | The skill, and `store` |
| [Posts](#posts) | A comment on the item, a thread, a pending review | `wait`, `thread`, `on_done.comment`, `deliver: pending_review` |
| [Signals](#signals) | A status move, a command of yours | `on_done.move`, `notify` |

## Reach and ownership

Who sees the result, and whose thing it lands on:

| Reach | Your PR, issue or task | Someone else's PR |
| --- | --- | --- |
| Only you | Awaywork: `report` into the morning report, `pending_review` on your own PR (submittable only as a comment). Your hook: a note to yourself, like [ntfy](../examples/ntfy-report.md) | Awaywork: `report`, `pending_review`. Your hook: the same note |
| Visible, nobody asked to look | Awaywork: `draft_pr` (default), `push` onto your PR's branch. Your hook: PR labels, a Notion page, a Slack message | Awaywork: nothing, it stays private. Your hook: a Notion page, a Slack message |
| Pings someone | Awaywork: `pr`, a ready PR, which asks the code owners. Your hook: reviewers | Awaywork: nothing; you submit the pending review. Your hook: a Slack @mention |

The `deliver` values are in [Delivery](./how-it-works.md#delivery), set per rule in [Queue rules](./config/queue-rules.md). [`trust`](./safety/trust.md#trusting-an-author) gives a trusted author's PR your setup and MCP, never a wider reach: its column stays as it is.

## Each `deliver`

- **`draft_pr`:** the worker commits and writes `.away/out/report.md` (first line the title), which later committing steps keep current. Awaywork adds an `Awaywork: <run id>` trailer, pushes the new branch and opens one draft PR into that base. No `report.md`, no publish. Never into someone else's PR or a fork's: there a chain that could commit is skipped with the reason; a report still works.
- **`pr`:** a `draft_pr` that opens ready for review, pinging whoever a ready PR pings, code owners included. It stays a draft, saying why, when a step failed, stopped or never ran, it [asked questions](./workflows/questions.md#questions) or said [`continue`](./workflows/questions.md#continue), [`verify`](./config/repos.md#repos-and-instructions) failed, a [loop](./config/chains.md#loops) ended before its `until` held, or a [gate](./workflows/gates.md) fired.
- **`report`:** no step commits; each writes `.away/out/report.md`, and the chain's reports, joined, go into the morning report.
- **`pending_review`:** a `report` that also lands on the PR, anyone's or a fork's: the last report and the line comments in `.away/out/review.json` become your pending review at the commit the clone read, seen only by you until you submit it. If GitHub refuses a line comment (one off the diff, say), they all go in the body. When a step failed, stopped or never ran, or GitHub refuses the review (you have one pending there already, say), the report goes alone with the reason.
- **`plan`:** a `report` whose step also writes `.away/out/plan.yml`: [Plans](./workflows/plans.md).
- **`push`:** the commits and `report.md`, pushed with the trailer onto your own open PR's branch as a fast-forward. The PR body isn't touched; `report.md` goes into the morning report. No `report.md`, no push. Under [`sync`](./config/chains.md#sync) the one commit is awaywork's merge of the PR's base; a worker runs only to resolve a [conflict](./config/chains.md#conflicts), without committing. It pushes only while ([`push`](./config/chains.md#push)):
  - the PR is yours, open, in the repo, without auto-merge;
  - its head is still where the clone started;
  - its branch isn't on a fork, the default branch, protected, or someone else's open PR's.

A PR's body gets its items' [`link`](./config/repos.md#linking-prs) lines and a footer naming awaywork, the run and the unit's items, which is how the next plan links it back.

## Commits

`deliver: draft_pr` (default), `pr` and `push` hand over what the chain committed; [Each `deliver`](#each-deliver) has all the values. A chain that committed nothing reports its `report.md` instead, unless a report step left one, or the committing step said `ask` or `continue` or wrote `questions.md`.

- **Ready PRs:** [`deliver: pr`](#each-deliver). A draft a later run [finishes](./workflows/questions.md#continue) turns ready.
- **[Task PRs](./workflows/tasks.md):** each approved task opens its own PR, per its `planned` rule's `deliver`, in the card's repo or [another](./workflows/tasks.md#across-repos) the config names, with `Part of <card>` instead of `Closes`.
- **Decision cards:** a fired gate tops the PR body with a "Needs a decision" card; with none fired, a `Gates: none fired (…)` line. On a `push` the body isn't awaywork's, so the card tops the report's summary and the push still happens.

## Files

A step leaves its files in `.away/out/`, and `report.md` is the one output: a PR's title and body, a push's summary, or a report. The [Files](./workflows/files.md) page has which files awaywork reads itself, what the store keeps and what comes back to the next step. A step's one-word `status` and `verdict` files are in [Skills](./skills.md#write-your-own).

With a [store](./workflows/files.md#the-store), a plan or report posts `summary.md` and a pinned link per file, and a PR's footer links what it pins. Without one the report posts inline, and the files stay in the run dir, for the [notify](#notify) hook. A `push` and a `pending_review` pin nothing.

## Posts

What awaywork writes on an item it can write to, marked as its own:

- **Review comments:** [`pending_review`](#each-deliver), unseen until you submit it.
- **[Questions](./workflows/questions.md#questions):** posted as a comment on your own item, your reply the answer; commits made first open as a draft that says so. On an item not yours they stay in the report.
- **[Plans](./workflows/plans.md):** `deliver: plan` posts `plan.yml`'s tasks under the report and contract on your card and waits: a reply starting `approve` approves, anything else replans; `wait: false` goes ahead unless a gate fires.
- **[Posts that wait](./workflows/posts.md#posts-that-wait):** a `report` rule with `wait: true` posts on your card and waits like a plan, holding its `on_done` move; your `approve` hands the card to the rule whose `where` says `approved: <skill>`. A fired [gate of the rule's own](./workflows/gates.md#gates-of-a-rule-s-own) tops a plan or report post with a "Needs a decision" card.
- **[Threads](./workflows/posts.md#threads):** `thread` moves the posts to a GitHub issue when the card can't take them.
- **Task posts:** a task has no item, so it writes to the card: questions headed `Questions from task api`, a reporting task's report headed `Result of task qa`, and a `planned` rule's `on_done` move.
- **[`on_done.comment`](./config/queue-rules.md#on-done):** `comment: result` posts the result (a report, or a link to the PR), before any move, with a `Status: done` line. A report that said `continue` posts `Status: continue (1 of 3)` and runs again.

## Signals

- **[`on_done.move`](./config/queue-rules.md#on-done):** sends your own items to a status, state, section or label once the chain published, never someone else's PR.
- **[`notify`](#notify):** your command, run as you after each step and each run.

## Notify

`notify.command` runs as you, with your environment, on two events in `AWAYWORK_EVENT`:

- **`run`**, when a run ends, dry runs included: `AWAYWORK_REPORT` is the morning report's path, with `report.json` beside it, and `AWAYWORK_RUN_ID` the run.
- **`unit`**, for every step of a unit once it published, before the next unit. None on a dry run; Ctrl-C stops the running one and fires no more.

```yaml
notify:                         # a line per step
  command: >-
    [ "$AWAYWORK_EVENT" = unit ] || exit 0;
    echo "$AWAYWORK_UNIT $AWAYWORK_STATUS $AWAYWORK_PR_URL" >> ~/awaywork.log
```

The command gets both events, so filter as above. `secrets` names the env vars it reads: workers never see them, and Actions passes them from repository secrets. Both events have `AWAYWORK_RUN_ID`; a `unit` event also has:

| Variable | Holds |
| --- | --- |
| `AWAYWORK_UNIT`, `AWAYWORK_SKILL`, `AWAYWORK_STATUS` | The step (`acme-api-12-review-1`), its skill, how it ended (`done`, `failed`, `skipped`...) |
| `AWAYWORK_PR_URL` | On every step of a unit that opened a PR; never on a [`push`](./config/chains.md#push), so a hook can't touch your own PR |
| `AWAYWORK_REPORT` | What the step wrote: its report, or the PR body |
| `AWAYWORK_ITEM_URL`, `AWAYWORK_ITEM_KEY`, `AWAYWORK_SOURCE` | One line per item, in order |
| `AWAYWORK_REPO` | `owner/name` |
| `AWAYWORK_VERDICT`, `AWAYWORK_OUT_DIR` | The step's verdict, and its kept `.away/out/`, which also holds earlier steps' files: check `$AWAYWORK_SKILL` first |

There are no built-in integrations. A failure or a run over a minute is logged (`notify failed for acme-api-1: Command failed with exit code 3: ...`) and the run still succeeds; anything left in the background is stopped. Recipes, ntfy, Slack and Notion among them, are in [Where results go](#examples).

### Nudge on a wait older than 3 days

A wait in `report.json` carries `since`, when it began, if known. Awaywork posts no reminders itself; a `run` hook can:

```yaml
notify:                         # ntfy, waits older than 3 days
  command: |
    [ "$AWAYWORK_EVENT" = run ] || exit 0
    late=$(jq -r 'now as $now | .plan.skipped[] | select(.needsYou and .since and $now - (.since | sub("\\.[0-9]+"; "") | fromdate) > 3 * 86400) | "\(.item.key) \(.reason)"' "$(dirname "$AWAYWORK_REPORT")/report.json")
    [ -n "$late" ] || exit 0
    curl -sf -H "Title: awaywork waits on you" -d "$late" "https://ntfy.sh/$NTFY_TOPIC"
  secrets: [NTFY_TOPIC]
```

### PR labels, reviewers and ready for review

Ready for review is [`deliver: pr`](./config/queue-rules.md). Otherwise a PR gets the agent's title and body, no labels or reviewers, into the base awaywork picked. `gh` in the hook adds the rest:

```yaml
notify:
  command: |
    set -e
    [ "$AWAYWORK_EVENT" = unit ] && [ -n "$AWAYWORK_PR_URL" ] || exit 0
    gh pr edit "$AWAYWORK_PR_URL" --add-label awaywork
    # every step of the PR fires: ask octocat once, and never on a draft
    skip=$(gh pr view "$AWAYWORK_PR_URL" --json isDraft,reviewRequests -q '.isDraft or any(.reviewRequests[]; .login == "octocat")')
    [ "$skip" = false ] || exit 0
    gh pr edit "$AWAYWORK_PR_URL" --add-reviewer octocat
```

- `set -e` stops at a failing `gh`; the next step tries again.
- `--base develop` moves the base too. Leave it out on a plan's [stacked tasks](./workflows/tasks.md#the-feature-block) and on a rule that takes up an awaywork PR: their PRs sit on another PR's branch, and moving the base breaks the stack.
- It's your token, not a worker's. A reviewer, and the CODEOWNERS a ready PR asks, get notified: treat that like a comment you'd post.

## Examples

Each is a `notify` block. A config has one `notify.command`, so put several in a script and point `command` at its full path. The `unit` event fires for every step, so each recipe first picks its steps. `AWAYWORK_ITEM_URL`, `AWAYWORK_ITEM_KEY` and `AWAYWORK_SOURCE` hold one line per item; most units have one.

- [The morning report on your phone](../examples/ntfy-report.md)
- [A Notion page per plan](../examples/notion-plans.md)
- [A Slack message when a review is ready](../examples/slack-reviews.md)
- [Acting on a skill's own output](../examples/skill-output.md)

## What awaywork won't do

- **Post to Notion or Slack itself:** every service has its own API and token, and your hook covers it in a few lines, with your token.
- **Submit a review, approve, or comment on someone else's PR:** its author wrote what the model read, so can steer what it says. A pending review waits for you to read it.
- **Let a skill pick where its result goes:** a skill writes into `.away/out/` and holds no write token. The rule's `deliver` and your hook decide.

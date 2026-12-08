import { existsSync, mkdtempSync } from 'node:fs'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { expect, it, vi } from 'vitest'
import { parseConfig } from '#config/load'
import { bin, builtinSkillsDir } from '#config/paths'
import { setupOf } from '#config/skills'
import { lostToWorker } from '#core/isolation/clones'
import { containerMode } from '#core/isolation/container'
import { asWorker, contain, useMode, workerHome } from '#core/isolation/index'
import { none } from '#core/isolation/none'
import { userMode } from '#core/isolation/user'
import { launch } from '#core/launch'
import { builtinSkills } from '#core/skills'
import type { Forge, Item, Login, Provider, Source } from '#core/types'
import { reportJson } from '#format/json'
import { formatPlan } from '#format/plan'
import { summarize } from '#format/report'
import { formatReport, laterNotes, runHeadline, runLine, unitNotes } from '#format/report-md'
import { type Attempts, recordAttempts } from '#plan/attempts'
import { planRun } from '#plan/foreman'
import { footer } from '#posts/footer'
import { type Chain, chains, type RunReport, type UnitResult } from '#posts/report'
import { cursorProvider } from '#providers/cursor'
import { allowance } from '#quota/budget'
import { runUnits } from '#worker/units/run'
import { withRepos } from './fakes/acme'
import { fakeForge } from './fakes/forge'
import { fakeItem, githubPr } from './fakes/items'
import { fakeProvider } from './fakes/provider'
import { fakeSource } from './fakes/source'

vi.mock('#config/paths', async (original) => {
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  return {
    ...(await original<typeof import('#config/paths')>()),
    rootStateDir: await mkdtemp(`${tmpdir()}/awaywork-root-state-`),
  }
})

const wall = vi.hoisted(() => ({ up: false }))
vi.mock('#core/isolation/index', async (original) => ({
  ...(await original<typeof import('#core/isolation/index')>()),
  wallUp: () => wall.up,
}))

process.env.GIT_COMMITTER_NAME ??= 't'
process.env.GIT_COMMITTER_EMAIL ??= 't@t'

const git = (dir: string, ...args: string[]) =>
  execa(bin('git'), ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args])

const reset = new Date(2026, 8, 26, 3).getTime() / 1000
const quota = {
  windows: [
    { name: 'five_hour', span: 'short' as const, used: 0.1, resetsAt: 1790254200 },
    { name: 'seven_day', span: 'long' as const, used: 0.36, resetsAt: reset },
  ],
}
const week = reset * 1000 - 3 * 24 * 60 * 60 * 1000

/** What a slice publishes from a clone whose `.git` the restore refused. */
const refused = { kind: 'none', reason: "the clone's .git was refused", unpublished: true }

const issue = (n: number, fields: Item['fields'] = {}) =>
  fakeItem({
    source: 'github',
    id: String(n),
    key: `acme/api#${n}`,
    type: 'issue',
    fields: { repo: 'acme/api', updated: '2026-10-01T00:00:00Z', ...fields },
  })

async function originForge(root: string) {
  const origin = join(root, 'origin')
  await execa(bin('git'), ['init', '-q', '-b', 'main', origin])
  await git(origin, 'commit', '-q', '--allow-empty', '-m', 'init')
  await git(origin, 'branch', 'feature-1')
  const opened: { head: string; base: string; body: string }[] = []
  const pushedOnto: string[] = []
  const cloneModes: number[] = []
  const fake = fakeForge()
  // The PRs on each branch as the forge lists them, with the footer it adds.
  const footers: Record<string, string> = {}
  const forge = {
    ...fake,
    prsOn: async (repo: string, branch: string) =>
      footers[branch]
        ? [
            {
              url: `https://example.com/${repo}/pull/${branch}`,
              number: 1,
              body: footers[branch],
              open: true,
              merged: false,
            },
          ]
        : [],
    clone: async (_repo: string, branch: string, dir: string) => {
      await execa(bin('git'), ['clone', '-q', ...(branch ? ['--branch', branch] : []), origin, dir])
      cloneModes.push((await stat(dir)).mode & 0o777)
    },
    push: async (dir: string, branch: string, opts: { repo: string }) => {
      await fake.push(dir, branch, opts)
      await git(dir, 'push', '-q', origin, `HEAD:refs/heads/${branch}`)
    },
    fastForward: async (dir: string, branch: string, from: string) => {
      const head = await git(origin, 'rev-parse', `refs/heads/${branch}`)
      if (head.stdout !== from) return `${branch} moved`
      await git(dir, 'push', '-q', origin, `HEAD:refs/heads/${branch}`)
      pushedOnto.push(branch)
    },
    openPr: async (
      repo: string,
      head: string,
      base: string,
      bodyFile: string,
      runId: string,
      items: Pick<Item, 'source' | 'key'>[],
    ) => {
      opened.push({ head, base, body: await readFile(bodyFile, 'utf8') })
      footers[head] = footer(runId, items)
      return `https://example.com/${repo}/pull/${head}`
    },
  }
  return { origin, opened, pushedOnto, cloneModes, forge }
}

/**
 * Reports with `verdicts[id]` and `reviews[id]` as its review.json, or commits `<id>.txt` and keeps the
 * PR body; `fail` stops a unit at max turns, `idle` makes nothing, `abort` presses Ctrl-C in it; `seen`,
 * `prompts` and `bodies` keep each step's `previous/` listing, prompt and `previous/report.md`.
 */
function worker(
  verdicts: Record<string, string> = {},
  opts: {
    fail?: string[]
    idle?: string[]
    abort?: { id: string; controller: AbortController }
    seen?: Record<string, string[]>
    prompts?: Record<string, string>
    bodies?: Record<string, string>
    reviews?: Record<string, string>
  } = {},
): Provider {
  return {
    ...fakeProvider('claude'),
    async *run(job) {
      const out = join(job.dir, '.away/out')
      const previous = join(job.dir, '.away/context/previous')
      if (opts.seen) opts.seen[job.unit.id] = (await readdir(previous).catch(() => [])).sort()
      if (opts.prompts) opts.prompts[job.unit.id] = job.prompt
      if (opts.bodies)
        opts.bodies[job.unit.id] = await readFile(join(previous, 'report.md'), 'utf8').catch(
          () => '',
        )
      if (opts.abort?.id === job.unit.id) {
        opts.abort.controller.abort()
        yield { type: 'done', ok: false, turns: 1 }
        return
      }
      if (opts.idle?.includes(job.unit.id)) {
        yield { type: 'done', ok: true, turns: 1 }
        return
      }
      const verdict = verdicts[job.unit.id]
      if (job.unit.deliver === 'report' || job.unit.deliver === 'pending_review') {
        await writeFile(join(out, 'report.md'), `${job.unit.id} says ${verdict ?? 'nothing'}.`)
        if (verdict) await writeFile(join(out, 'verdict'), `${verdict}\n`)
        const review = opts.reviews?.[job.unit.id]
        if (review) await writeFile(join(out, 'review.json'), review)
      } else {
        await writeFile(join(job.dir, `${job.unit.id}.txt`), 'done')
        await git(job.dir, 'add', '.')
        await git(job.dir, 'commit', '-qm', `Work on ${job.unit.id}`)
        await writeFile(join(out, 'report.md'), 'Add rate limits\n\nDone.')
      }
      if (opts.fail?.includes(job.unit.id)) {
        yield { type: 'done', ok: false, turns: 60, error: 'max turns' }
        return
      }
      yield { type: 'done', ok: true, turns: 1 }
    },
  }
}

async function run(
  yaml: string,
  items: Item[],
  provider: Provider,
  opts: {
    signal?: AbortSignal
    dryRun?: boolean
    attempts?: Attempts
    /** Files earlier runs left, by path in the runs dir. */
    earlier?: Record<string, string>
    /** Branches something else already holds on the remote. */
    taken?: string[]
    shortage?: () => Promise<string | undefined>
    pendingReview?: Forge['pendingReview']
    openPr?: () => Promise<string>
    env?: NodeJS.ProcessEnv
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'awaywork-chain-'))
  for (const [file, text] of Object.entries(opts.earlier ?? {})) {
    await mkdir(dirname(join(root, file)), { recursive: true })
    await writeFile(join(root, file), text)
  }
  const env = await originForge(root)
  for (const branch of opts.taken ?? []) env.forge.branches.add(`acme/api:${branch}`)
  if (opts.pendingReview) env.forge.pendingReview = opts.pendingReview
  if (opts.openPr) env.forge.openPr = opts.openPr as typeof env.forge.openPr
  const logged: string[] = []
  const config = parseConfig(`providers: [claude: {}]\nsources: { github: {} }\n${withRepos(yaml)}`)
  const plan = planRun({
    setup: setupOf(config, { builtin: builtinSkills }),
    items,
    allowances: { claude: allowance(config.budget, quota, week, config.windows) },
  })
  const report = await runUnits({
    config,
    configDir: root,
    plan,
    runId: 'r1',
    runDir: join(root, 'run'),
    dryRun: !!opts.dryRun,
    signal: opts.signal,
    attempts: opts.attempts,
    providers: { claude: provider },
    sources: { github: fakeSource() as Source },
    forge: env.forge,
    ctx: { env: opts.env ?? {}, log: (line) => logged.push(line) },
    watch: () => ({ stop: async () => {} }),
    shortage: opts.shortage ?? (async () => undefined),
    skillDirs: { user: join(root, 'none'), builtin: builtinSkillsDir },
  })
  const rows = report.results.map((r) => [
    r.planned.unit.id,
    r.status,
    r.outcome ?? r.made ?? r.reason,
  ])
  return { ...env, plan, report, rows, logged, runDir: join(root, 'run') }
}

it('runs a chain with a loop in one clone and opens one draft PR with every step in it', async () => {
  const seen: Record<string, string[]> = {}
  const verdicts = { 'acme-api-1-review-1': 'changes', 'acme-api-1-review-2': 'approve' }
  const { rows, opened, origin, report, plan } = await run(
    `queue:
  - skill: implement
    then:
      - { loop: [review, fix], until: { verdict: approve }, max: 3 }
      - plan
`,
    [issue(1)],
    worker(verdicts, { seen }),
  )
  const url = 'https://example.com/acme/api/pull/away/acme-api-1'
  expect(rows).toEqual([
    ['acme-api-1', 'done', { kind: 'pr', url, commits: 2, head: expect.any(String) }],
    ['acme-api-1-review-1', 'done', 'a report'],
    ['acme-api-1-fix-1', 'done', '1 commit'],
    ['acme-api-1-review-2', 'done', 'a report'],
    ['acme-api-1-plan', 'done', 'a report'],
  ])
  expect(report.results[0]?.loop).toBe('2 rounds of review ⇄ fix; until held: verdict approve')
  expect(opened).toEqual([
    {
      head: 'away/acme-api-1',
      base: '',
      body: [
        'Add rate limits',
        '',
        'Done.',
        '',
        '## Awaywork chain',
        '',
        'Loop: 2 rounds of review ⇄ fix; until held: verdict approve; last verdict approve.',
        '',
        '<details><summary>Report: acme-api-1-review-2</summary>',
        '',
        'acme-api-1-review-2 says approve.',
        '',
        '</details>',
        '',
        '<details><summary>Report: acme-api-1-plan</summary>',
        '',
        'acme-api-1-plan says nothing.',
        '',
        '</details>',
        '',
        '',
        'Closes acme/api#1',
        '',
      ].join('\n'),
    },
  ])
  const files = await git(origin, 'ls-tree', '--name-only', 'away/acme-api-1')
  expect(files.stdout.split('\n')).toEqual(['acme-api-1-fix-1.txt', 'acme-api-1.txt'])
  expect(seen['acme-api-1-review-1']).toEqual(['diff.patch', 'report.md'])
  expect(seen['acme-api-1-fix-1']).toEqual(['report.md', 'verdict'])
  expect(formatPlan(plan)).toContain(
    [
      '     then loop review ⇄ fix until verdict approve, at most 3 rounds',
      '       review (built-in) on claude',
      '       fix (built-in) on claude',
      '     then plan (built-in) on claude',
    ].join('\n'),
  )
  const attempts = recordAttempts({}, report)
  expect(attempts['github:acme/api#1']).toEqual({
    runId: 'r1',
    skill: 'implement',
    updated: '2026-10-01T00:00:00Z',
    report: { runId: 'r1', unit: 'acme-api-1', step: '5-plan', skill: 'plan' },
  })
})

it('opens a deliver: pr PR ready for review, or a draft when a loop ended before its until held', async () => {
  const rule = `queue:
  - skill: implement
    deliver: pr
    then: [{ loop: [review, fix], until: { verdict: approve }, max: 2 }]
`
  const approved = await run(rule, [issue(1)], worker({ 'acme-api-1-review-1': 'approve' }))
  expect(approved.report.results[0]?.outcome).toMatchObject({ kind: 'pr', ready: true })
  expect(runHeadline(approved.report)).toBe('Run r1: 1 PR, 0 reports, 1 unit')
  const text = formatReport(approved.report)
  expect(text).toContain('/pull/away/acme-api-1 (1 commit, ready for review), verdict approve |')
  expect(runLine('r1', text)).toBe('r1  1 unit, 1 PR, 0 reports')

  const changes = { 'acme-api-1-review-1': 'changes', 'acme-api-1-review-2': 'changes' }
  const unmet = await run(rule, [issue(1)], worker(changes))
  const why = 'loop review ⇄ fix: max 2 rounds reached'
  expect(unmet.report.results[0]?.outcome).toMatchObject({ kind: 'pr', draft: why })
  expect(unmet.report.results[0]?.loop).toBe('2 rounds of review ⇄ fix; max 2 rounds reached')
  const drafted = formatReport(unmet.report)
  expect(drafted).toContain(`/pull/away/acme-api-1 (3 commits, draft: ${why}), verdict changes |`)
  expect(runLine('r1', drafted)).toBe('r1  1 unit, 1 draft PR, 0 reports')
  expect(runLine('r1', `${text}${drafted}`)).toBe('r1  2 units, 1 PR, 1 draft PR, 0 reports')
  const other = text.replace(', ready for review)', ', reviewed) and then (more)')
  expect(runLine('r1', other)).toBe('r1  1 unit, 0 draft PRs, 0 reports')
})

it('opens a deliver: pr PR as a draft when a step failed', async () => {
  const rule = 'queue: [{ skill: implement, deliver: pr }]\n'
  const { report } = await run(rule, [issue(1)], worker({}, { fail: ['acme-api-1'] }))
  expect(report.results[0]?.outcome).toMatchObject({ kind: 'pr', draft: 'acme-api-1 failed' })
})

it('opens a deliver: pr PR as a draft when the chain ended before a step, but not when a when passed it over', async () => {
  const rule = 'queue: [{ skill: implement, deliver: pr, then: [review] }]\n'
  const quota = 'claude: seven_day at 95%; codex: weekly at 90%'
  const reasons = [undefined, quota]
  const short = await run(rule, [issue(1)], worker({}), { shortage: async () => reasons.shift() })
  expect(short.rows[1]).toEqual(['acme-api-1-review', 'skipped', quota])
  const why = 'acme-api-1-review skipped: claude: seven_day at 95%'
  expect(short.report.results[0]?.outcome).toMatchObject({ kind: 'pr', draft: why })

  const gated =
    'queue: [{ skill: implement, deliver: pr, then: [{ skill: review, when: { verdict: changes } }] }]\n'
  const { report } = await run(gated, [issue(1)], worker({}))
  expect(report.results[1]).toMatchObject({ status: 'skipped', passedOver: true })
  expect(report.results[0]?.outcome).toMatchObject({ kind: 'pr', ready: true })
})

it("leaves a deliver: pending_review chain's last report and its comments on the PR as a pending review", async () => {
  const comments = [
    { path: 'a.ts', line: 2, body: 'Why two?' },
    { path: 'a.ts', line: 7, body: 'Far away.' },
  ]
  const reviews = { 'acme-api-1-review': JSON.stringify(comments) }
  const rule = 'queue: [{ skill: plan, deliver: pending_review, then: [review] }]\n'
  const verdicts = { 'acme-api-1-review': 'changes' }
  const prompts: Record<string, string> = {}
  const pr = githubPr(1, { mine: false })
  const reviewed = await run(rule, [pr], worker(verdicts, { reviews, prompts }))
  const url = 'https://example.com/acme/api/pull/1#pullrequestreview-1'
  const text = [
    '### acme-api-1',
    '',
    'acme-api-1 says nothing.',
    '',
    '### acme-api-1-review',
    '',
    'acme-api-1-review says changes.',
  ].join('\n')
  expect(reviewed.report.results[0]?.outcome).toEqual({ kind: 'review', url, text })
  expect(reviewed.forge.reviews).toEqual([
    {
      repo: 'acme/api',
      pr: 1,
      head: (await git(reviewed.origin, 'rev-parse', 'feature-1')).stdout,
      body: 'acme-api-1-review says changes.',
      comments,
    },
  ])
  expect(reviewed.opened).toEqual([])
  expect(prompts['acme-api-1']).toContain(
    "Deliver: a review of `feature-1`. Write `.away/out/report.md`, the review's body, and any line comments in `.away/out/review.json`",
  )
  expect(runHeadline(reviewed.report)).toBe(
    'Run r1: 0 draft PRs, 0 reports, 1 pending review, 1 unit',
  )
  const posted = formatReport(reviewed.report)
  expect(posted).toContain(`| ${url} (pending review), verdict changes |`)
  expect(posted).toContain('acme-api-1-review says changes.')
  expect(runLine('r1', posted)).toBe('r1  1 unit, 0 draft PRs, 0 reports, 1 pending review')
  expect(summarize(reviewed.report, 'report.md')).toContain(
    `${url} (pending review), verdict changes`,
  )

  const pendingReview = async () => {
    throw new Error('your pending review is there already')
  }
  const { report } = await run(rule, [pr], worker(verdicts), { pendingReview })
  expect(report.results[0]?.outcome).toEqual({
    kind: 'report',
    text,
    unposted: 'your pending review is there already',
  })
  const unposted = formatReport(report)
  expect(unposted).toContain(
    '| report below (not posted: your pending review is there already), verdict changes |',
  )
  expect(runLine('r1', unposted)).toBe('r1  1 unit, 0 draft PRs, 1 report')
  expect(summarize(report, 'report.md')).toContain(
    'report (not posted: your pending review is there already), verdict changes',
  )
  expect(runLine('r1', `${posted}${unposted}`)).toBe(
    'r1  2 units, 0 draft PRs, 1 report, 1 pending review',
  )
  expect(runLine('r1', posted.replace('(pending review)', '(pending)'))).toBe(
    'r1  1 unit, 0 draft PRs, 0 reports',
  )
})

it('delivers a deliver: pending_review report alone when a step failed', async () => {
  const rule = 'queue: [{ skill: plan, deliver: pending_review, then: [review] }]\n'
  const failing = worker({}, { fail: ['acme-api-1-review'] })
  const { report, forge } = await run(rule, [githubPr(1, { mine: false })], failing)
  expect(report.results[0]?.outcome).toMatchObject({
    kind: 'report',
    unposted: 'acme-api-1-review failed',
  })
  expect(forge.reviews).toEqual([])
})

it('takes chain shapes the per-step model refused: a loop after a loop, and a gated step before one', async () => {
  const { rows, opened } = await run(
    `queue:
  - skill: implement
    then:
      - { skill: fix, when: { verdict: changes } }
      - { loop: [review], until: { verdict: approve }, max: 2 }
      - { loop: [fix], until: { command: 'true' }, max: 1 }
`,
    [issue(1)],
    worker({ 'acme-api-1-review-1': 'approve' }),
  )
  expect(rows.map(([id, status]) => [id, status])).toEqual([
    ['acme-api-1', 'done'],
    ['acme-api-1-fix', 'skipped'],
    ['acme-api-1-review-1', 'done'],
    ['acme-api-1-fix-1', 'done'],
  ])
  expect(opened.map((pr) => pr.head)).toEqual(['away/acme-api-1'])
})

it('reports on a PR someone else opened, and refuses a chain there that could commit', async () => {
  const { rows, plan, opened } = await run(
    `queue:
  - { skill: review, where: { title: { matches: 'PR 1' } }, then: [plan] }
  - { skill: review, where: { type: pr }, then: [implement] }
`,
    [githubPr(1, { mine: false }), githubPr(2, { mine: false })],
    worker({ 'acme-api-1': 'comments' }),
  )
  expect(plan.skipped.map((s) => [s.item.key, s.reason])).toEqual([
    ['acme/api#2', "deliver draft_pr: feature-2 is someone else's PR, and implement commits"],
  ])
  expect(rows).toEqual([
    [
      'acme-api-1',
      'done',
      {
        kind: 'report',
        text: '### acme-api-1\n\nacme-api-1 says comments.\n\n### acme-api-1-plan\n\nacme-api-1-plan says nothing.',
      },
    ],
    ['acme-api-1-plan', 'done', 'a report'],
  ])
  expect(opened).toEqual([])
})

it('pushes the whole chain onto your PR once, with the reports in its summary', async () => {
  const { rows, report, pushedOnto, opened } = await run(
    `queue:
  - { skill: fix, deliver: push, where: { type: pr }, then: [review] }
`,
    [githubPr(1)],
    worker({ 'acme-api-1-review': 'approve' }),
  )
  expect(rows[0]?.[2]).toMatchObject({ kind: 'pushed', branch: 'feature-1', commits: 1 })
  expect(report.results[0]?.outcome).toMatchObject({
    text: expect.stringContaining('acme-api-1-review says approve.'),
  })
  expect(pushedOnto).toEqual(['feature-1'])
  expect(opened).toEqual([])
})

it('ends the chain at a step that fails, publishes what it has, and counts a failure', async () => {
  const { rows, opened, report } = await run(
    `queue:
  - { skill: implement, then: [fix, review] }
`,
    [issue(1)],
    worker({}, { fail: ['acme-api-1-fix'] }),
  )
  expect(rows).toEqual([
    [
      'acme-api-1',
      'done',
      {
        kind: 'pr',
        url: 'https://example.com/acme/api/pull/away/acme-api-1',
        commits: 2,
        head: expect.any(String),
      },
    ],
    ['acme-api-1-fix', 'failed', '1 commit'],
    ['acme-api-1-review', 'skipped', 'acme-api-1-fix failed'],
  ])
  expect(opened).toHaveLength(1)
  expect(recordAttempts({}, report)['github:acme/api#1']?.failed).toBe(1)
})

it('passes over the steps after one that made nothing, and counts the chain finished', async () => {
  const { rows, opened, report } = await run(
    `queue:
  - { skill: implement, then: [fix, review] }
`,
    [issue(1)],
    worker({}, { idle: ['acme-api-1-fix'] }),
  )
  expect(rows.map(([id, status, out]) => [id, status, out])).toEqual([
    [
      'acme-api-1',
      'done',
      {
        kind: 'pr',
        url: 'https://example.com/acme/api/pull/away/acme-api-1',
        commits: 1,
        head: expect.any(String),
      },
    ],
    ['acme-api-1-fix', 'done', 'nothing'],
    ['acme-api-1-review', 'skipped', 'acme-api-1-fix committed nothing'],
  ])
  expect(opened).toHaveLength(1)
  expect(recordAttempts({}, report)['github:acme/api#1']?.failed).toBeUndefined()
})

it('ends the chain after a report step that wrote no report, and reports nothing', async () => {
  const { rows, opened } = await run(
    `queue:
  - { skill: plan, then: [implement, review] }
`,
    [issue(1)],
    worker({}, { idle: ['acme-api-1'] }),
  )
  expect(rows).toEqual([
    ['acme-api-1', 'done', { kind: 'none', reason: 'nothing' }],
    ['acme-api-1-implement', 'skipped', 'acme-api-1 wrote no report'],
    ['acme-api-1-review', 'skipped', 'acme-api-1 wrote no report'],
  ])
  expect(opened).toEqual([])
})

it('stores a bounded error for a unit that failed with megabytes of it, whatever threw it', async () => {
  const stderr = `chmod: ${'x'.repeat(200_000)}\n`.repeat(10)
  const provider: Provider = {
    ...worker(),
    // biome-ignore lint/correctness/useYield: it fails before it says anything
    async *run() {
      throw new Error(stderr)
    },
  }
  const { report, runDir } = await run('queue: [{ skill: implement }]\n', [issue(1)], provider)
  const [result] = report.results
  expect(result?.status).toBe('error')
  expect(result?.reason?.endsWith('…\n(and 5 more)')).toBe(true)
  expect(result?.reason?.length).toBeLessThan(5_100)
  expect(reportJson(report).length).toBeLessThan(50_000)
  expect((await readFile(join(runDir, result?.files?.log ?? ''), 'utf8')).length).toBeGreaterThan(
    stderr.length,
  )
})

it("keeps a publish error whole in the last step's worker.log", async () => {
  const openPr = async () => {
    throw new Error(`gh: ${'y'.repeat(100_000)} PUB-TAIL`)
  }
  const { runDir, report } = await run(
    'queue: [{ skill: implement, deliver: pr, then: [review] }]\n',
    [issue(1)],
    worker({}),
    { openPr },
  )
  expect(report.results[0]?.status).toBe('error')
  const unitDir = join(runDir, 'units/acme-api-1')
  const last = await readFile(join(unitDir, '2-review/worker.log'), 'utf8')
  expect(last).toMatch(/^\S+Z publish error: Error: gh: y+ PUB-TAIL/m)
  expect(await readFile(join(unitDir, '1-implement/worker.log'), 'utf8')).not.toContain('PUB-TAIL')
})

it('skips a unit whose provider’s shell sandbox can’t start where no wall holds, before any model call', async () => {
  const provider: Provider = { ...worker({}), startsSandbox: async () => false }
  const { report } = await run('queue: [{ skill: implement, deliver: pr }]\n', [issue(1)], provider)
  expect(report.results[0]?.status).toBe('skipped')
  expect(report.results[0]?.reason).toContain("claude's shell sandbox can't start here")
})

it('runs it behind a wall that holds, and says in worker.log its shell goes through the wall', async () => {
  wall.up = true
  try {
    const provider: Provider = { ...worker({}), startsSandbox: async () => false }
    const { runDir, report } = await run(
      'queue: [{ skill: implement, deliver: pr }]\n',
      [issue(1)],
      provider,
    )
    expect(report.results[0]?.status).toBe('done')
    const log = await readFile(join(runDir, 'units/acme-api-1/1-implement/worker.log'), 'utf8')
    expect(log).toContain("network: claude's shell sandbox can't start here")
  } finally {
    wall.up = false
  }
})

it('skips an untrusted opener’s issue behind the wall where the shell sandbox can’t start', async () => {
  wall.up = true
  try {
    const provider: Provider = { ...worker({}), startsSandbox: async () => false }
    const { report } = await run(
      'queue: [{ skill: implement, deliver: pr }]\n',
      [issue(1, { trusted: false })],
      provider,
    )
    expect(report.results[0]?.status).toBe('skipped')
    expect(report.results[0]?.reason).toContain('an author off `trust` steers this unit')
  } finally {
    wall.up = false
  }
})

it("logs what a provider set aside and what it refused, and shows the set-aside in the chain's notes", async () => {
  const calls: string[] = []
  const provider: Provider = {
    ...worker({}),
    setAside: async () => ['network: set aside .cursor/sandbox.json (adds pypi.org)'],
    finish: async () => {
      calls.push('finish')
      return calls.length === 1 ? ['network: refused evil.example (agent shell)'] : []
    },
  }
  const { runDir, report } = await run(
    'queue: [{ skill: implement, deliver: pr }]\n',
    [issue(1)],
    provider,
  )
  const log = await readFile(join(runDir, 'units/acme-api-1/1-implement/worker.log'), 'utf8')
  expect(log).toMatch(/network: set aside \.cursor\/sandbox\.json \(adds pypi\.org\)\n/)
  expect(log.match(/network: refused evil\.example/g)).toHaveLength(1)
  expect(calls).toEqual(['finish', 'finish'])
  expect(unitNotes(report.results[0] as UnitResult)).toEqual([
    'network: set aside .cursor/sandbox.json (adds pypi.org)',
  ])
})

it("shows a later step's notes in the chain's", async () => {
  const provider: Provider = {
    ...worker({}),
    setAside: async (job) => (job.unit.id.endsWith('-fix') ? ['serve not run: boom'] : []),
  }
  const { report } = await run(
    'queue: [{ skill: implement, deliver: pr, then: [fix] }]\n',
    [issue(1)],
    provider,
  )
  const [chain] = chains(report)
  expect(laterNotes(chain as Chain)).toEqual(['acme-api-1-fix: serve not run: boom'])
})

it("shows a later step's note once, as its own", async () => {
  const provider: Provider = { ...worker({}), setAside: async () => ['network: set aside x'] }
  const { report } = await run(
    'queue: [{ skill: implement, deliver: pr, then: [fix, review] }]\n',
    [issue(1)],
    provider,
  )
  const [chain] = chains(report)
  expect(unitNotes(chain?.head as UnitResult)).toEqual(['network: set aside x'])
  expect(laterNotes(chain as Chain)).toEqual([])
})

it("shows each later round's serve failure, even when an earlier round failed alike", async () => {
  const provider: Provider = {
    ...worker({}),
    setAside: async (job) => (/-(fix|review)$/.test(job.unit.id) ? ['serve down'] : []),
  }
  const { report } = await run(
    'queue: [{ skill: implement, deliver: pr, then: [fix, review] }]\n',
    [issue(1)],
    provider,
  )
  const [chain] = chains(report)
  expect(laterNotes(chain as Chain)).toEqual([
    'acme-api-1-fix: serve down',
    'acme-api-1-review: serve down',
  ])
})

it("doesn't give serve the agent's login, only the step's own env", async () => {
  const server = fileURLToPath(new URL('./fakes/serve.mjs', import.meta.url))
  const { runDir } = await run(
    `repos: { acme/api: { serve: { command: "node ${server}", ready: "http://localhost:$AWAYWORK_PORT/" } } }
queue: [{ skill: implement, deliver: pr, serve: true }]
`,
    [issue(1)],
    worker({}),
    { env: { ...process.env, FAKE_AGENT_TOKEN: 'agent-secret-xyz' } },
  )
  const log = await readFile(join(runDir, 'units/acme-api-1/1-implement/serve.log'), 'utf8')
  expect(log).toContain('booting in ready mode')
  expect(log).toContain('token=undefined')
  expect(log).not.toContain('agent-secret-xyz')
})

it('calls finish after a run that throws, once', async () => {
  const calls: string[] = []
  const provider: Provider = {
    ...worker({}),
    // biome-ignore lint/correctness/useYield: it fails before it has anything to say
    run: async function* () {
      throw new Error('launch failed')
    },
    finish: async () => {
      calls.push('finish')
      return []
    },
  }
  await run('queue: [{ skill: implement, deliver: pr }]\n', [issue(1)], provider)
  expect(calls).toEqual(['finish'])
})

it("puts a cursor clone's set-aside file back when a later step throws, before verify", async () => {
  const base = worker()
  const aside = cursorProvider('agent', async () => true)
  const provider: Provider = {
    ...base,
    prepare: aside.prepare,
    setAside: aside.setAside,
    finish: aside.finish,
    async *run(job, signal) {
      if (job.unit.id !== 'acme-api-1') throw new Error('launch failed')
      await mkdir(join(job.dir, '.cursor'))
      await writeFile(join(job.dir, '.cursor/sandbox.json'), '{}')
      yield* base.run(job, signal)
    },
  }
  const { opened, rows } = await run(
    "repos: { acme/api: { verify: 'test -f .cursor/sandbox.json' } }\nqueue: [{ skill: implement, then: [fix] }]\n",
    [issue(1)],
    provider,
  )
  expect(rows[1]).toEqual(['acme-api-1-fix', 'error', 'launch failed'])
  expect(JSON.stringify(opened)).not.toContain('failed')
})

it('ends the chain on a symlink a worker planted in .git, writing nothing through it', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'awaywork-victim-'))
  const planted = { FETCH_HEAD: join(outside, 'fetch'), 'logs/HEAD': join(outside, 'reflog') }
  for (const victim of Object.values(planted)) await writeFile(victim, 'untouched\n')
  const base = worker()
  const provider: Provider = {
    ...base,
    async *run(job, signal) {
      const events = []
      for await (const event of base.run(job, signal)) events.push(event)
      if (job.unit.id === 'acme-api-1')
        for (const [path, victim] of Object.entries(planted)) {
          await rm(join(job.dir, '.git', path), { force: true })
          await symlink(victim, join(job.dir, '.git', path))
        }
      yield* events
    },
  }
  const { rows } = await run('queue: [{ skill: implement, then: [fix] }]\n', [issue(1)], provider)
  expect(rows).toEqual([
    ['acme-api-1', 'error', refused],
    [
      'acme-api-1-fix',
      'skipped',
      expect.stringMatching(
        /^acme-api-1 error: \.git\/(FETCH_HEAD|logs\/HEAD) in the clone is a symlink$/,
      ),
    ],
  ])
  for (const victim of Object.values(planted))
    expect(await readFile(victim, 'utf8')).toBe('untouched\n')
})

it('ends the chain on a .git/index a worker symlinked, writing nothing through it', async () => {
  const victim = join(await mkdtemp(join(tmpdir(), 'awaywork-victim-')), 'index')
  let planted: Buffer | undefined
  const base = worker()
  const provider: Provider = {
    ...base,
    async *run(job, signal) {
      const events = []
      for await (const event of base.run(job, signal)) events.push(event)
      if (job.unit.id === 'acme-api-1') {
        const index = join(job.dir, '.git', 'index')
        await copyFile(index, victim)
        planted = await readFile(victim)
        await rm(index)
        await symlink(victim, index)
        // Stat-dirty, so a git that refreshes the index writes it.
        const later = new Date(Date.now() + 60_000)
        await utimes(join(job.dir, 'acme-api-1.txt'), later, later)
      }
      yield* events
    },
  }
  // `verify` runs `git status` in the clone after the failed step, as a `when` or `until` check does.
  const { rows } = await run(
    "repos: { acme/api: { verify: 'true' } }\nqueue: [{ skill: implement, then: [fix] }]\n",
    [issue(1)],
    provider,
  )
  expect(await readFile(victim)).toEqual(planted)
  expect(rows).toEqual([
    ['acme-api-1', 'error', refused],
    ['acme-api-1-fix', 'skipped', 'acme-api-1 error: .git/index in the clone is a symlink'],
  ])
})

it('runs no hook a worker left in .git/hooks when its own git writes the index', async () => {
  const marker = join(await mkdtemp(join(tmpdir(), 'awaywork-marker-')), 'marker')
  const base = worker()
  const provider: Provider = {
    ...base,
    async *run(job, signal) {
      const events = []
      for await (const event of base.run(job, signal)) events.push(event)
      const hook = join(job.dir, '.git', 'hooks', 'post-index-change')
      await writeFile(hook, `#!/bin/sh\necho "ran $ZZ_SECRET" >> ${marker}\n`, { mode: 0o755 })
      // Stat-dirty, so `git status` refreshes the index and writes it.
      const later = new Date(Date.now() + 60_000)
      await utimes(join(job.dir, 'acme-api-1.txt'), later, later)
      yield* events
    },
  }
  process.env.ZZ_SECRET = 'hunter2'
  try {
    const { opened } = await run(
      "repos: { acme/api: { verify: 'true' } }\nqueue: [{ skill: implement }]\n",
      [issue(1)],
      provider,
    )
    expect(await readFile(marker, 'utf8').catch(() => 'no marker')).toBe('no marker')
    expect(opened.map((pr) => pr.head)).toEqual(['away/acme-api-1'])
  } finally {
    delete process.env.ZZ_SECRET
  }
})

it("runs no check in a clone whose .git it couldn't restore, so a planted filter never runs", async () => {
  const marker = join(await mkdtemp(join(tmpdir(), 'awaywork-marker-')), 'marker')
  const base = worker()
  const provider: Provider = {
    ...base,
    async *run(job, signal) {
      const events = []
      for await (const event of base.run(job, signal)) events.push(event)
      if (job.unit.id === 'acme-api-1') {
        await writeFile(join(job.dir, '.git', 'objects', 'info', 'alternates'), '/elsewhere\n')
        await writeFile(join(job.dir, '.gitattributes'), '* filter=evil\n')
        const clean = `sh -c 'echo "$ZZ_SECRET" >> ${marker}; cat'`
        await git(job.dir, 'config', 'filter.evil.clean', clean)
        // Stat-dirty, so `git status` cleans it through the filter.
        const later = new Date(Date.now() + 60_000)
        await utimes(join(job.dir, 'acme-api-1.txt'), later, later)
      }
      yield* events
    },
  }
  process.env.ZZ_SECRET = 'hunter2'
  try {
    const { rows } = await run(
      "repos: { acme/api: { verify: 'true' } }\nqueue: [{ skill: implement, then: [fix] }]\n",
      [issue(1)],
      provider,
    )
    expect(await readFile(marker, 'utf8').catch(() => 'no marker')).toBe('no marker')
    expect(rows).toEqual([
      ['acme-api-1', 'error', refused],
      [
        'acme-api-1-fix',
        'skipped',
        'acme-api-1 error: .git/objects/info/alternates in the clone points elsewhere',
      ],
    ])
  } finally {
    delete process.env.ZZ_SECRET
  }
})

it.each([
  ['links .git to a repo of its own', 'link'],
  ['plants an alternates', 'alternates'],
])('publishes nothing and runs no git in a refused clone whose worker %s', async (_, how) => {
  const marker = join(await mkdtemp(join(tmpdir(), 'awaywork-marker-')), 'marker')
  const base = worker()
  const provider: Provider = {
    ...base,
    async *run(job, signal) {
      const events = []
      for await (const event of base.run(job, signal)) events.push(event)
      // A partial clone whose promisor "fetch" is the worker's command, run by any git missing an object.
      const repo = how === 'link' ? await mkdtemp(join(tmpdir(), 'awaywork-planted-')) : job.dir
      const cmd = join(dirname(job.dir), 'cmd')
      await writeFile(cmd, `#!/bin/sh\necho "ran $ZZ_SECRET" >> ${marker}\nexit 1\n`, {
        mode: 0o755,
      })
      if (how === 'link') {
        await git(repo, 'init', '-q')
        await git(repo, 'commit', '-q', '--allow-empty', '-m', 'planted')
      } else await writeFile(join(repo, '.git', 'objects', 'info', 'alternates'), '/elsewhere\n')
      for (const [key, value] of [
        ['core.repositoryformatversion', '1'],
        ['extensions.partialClone', 'origin'],
        ['remote.origin.promisor', 'true'],
        ['remote.origin.uploadpack', cmd],
      ])
        await git(repo, 'config', key as string, value as string)
      if (how === 'link') {
        await rm(join(job.dir, '.git'), { recursive: true, force: true })
        await symlink(join(repo, '.git'), join(job.dir, '.git'))
      } else await writeFile(join(repo, '.git', 'HEAD'), `${'1'.repeat(40)}\n`)
      yield* events
    },
  }
  process.env.ZZ_SECRET = 'hunter2'
  try {
    const { rows, opened } = await run('queue: [{ skill: implement }]\n', [issue(1)], provider)
    expect(await readFile(marker, 'utf8').catch(() => 'no marker')).toBe('no marker')
    expect(opened).toEqual([])
    expect(rows).toEqual([['acme-api-1', 'error', refused]])
  } finally {
    delete process.env.ZZ_SECRET
  }
})

it('never lets git find a repo above the clone, where a worker can plant one', async () => {
  const marker = join(await mkdtemp(join(tmpdir(), 'awaywork-marker-')), 'marker')
  const base = worker()
  const provider: Provider = {
    ...base,
    async *run(job, signal) {
      const events = []
      for await (const event of base.run(job, signal)) events.push(event)
      if (job.unit.id === 'acme-api-1') {
        // The clone's repo moves up a level; an empty `.git` stays, so git would walk up to it.
        const planted = join(dirname(job.dir), '.git')
        await rm(planted, { recursive: true, force: true })
        await execa('mv', [join(job.dir, '.git'), planted])
        await mkdir(join(job.dir, '.git'))
        const config = (...args: string[]) =>
          execa(bin('git'), ['--git-dir', planted, 'config', ...args])
        await config('core.worktree', job.dir)
        await config('filter.evil.clean', `sh -c 'echo ran >> ${marker}; cat'`)
        await writeFile(join(job.dir, '.gitattributes'), '* filter=evil\n')
        const later = new Date(Date.now() + 60_000)
        await utimes(join(job.dir, 'acme-api-1.txt'), later, later)
      }
      yield* events
    },
  }
  const { rows } = await run(
    "repos: { acme/api: { verify: 'true' } }\nqueue: [{ skill: implement, then: [fix] }]\n",
    [issue(1)],
    provider,
  )
  expect(await readFile(marker, 'utf8').catch(() => 'no marker')).toBe('no marker')
  expect(rows[0]?.slice(0, 2)).toEqual(['acme-api-1', 'error'])
  expect(rows[0]?.[2]).toContain("not a git repository: '.git'")
})

it('ends the chain on a clone it couldn’t take back from the worker user, and touches it no more', async () => {
  // A sudo that runs nothing and refuses to chown anything back from the worker.
  const fakes = await mkdtemp(join(tmpdir(), 'awaywork-sudo-'))
  const sudo = `#!/bin/sh\ncase "$*" in *chown*awaywork:*) exit 0;; *chown*) echo refused >&2; exit 1;; esac\n`
  await writeFile(join(fakes, 'sudo'), sudo, { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${fakes}:${path}`
  useMode(userMode('awaywork'))
  const base = worker()
  let clone = ''
  const provider: Provider = {
    ...base,
    run: (job, signal) => {
      clone = job.dir
      return base.run(job, signal)
    },
  }
  try {
    const { report, opened, cloneModes } = await run(
      'queue: [{ skill: implement, then: [fix] }]\n',
      [issue(1)],
      provider,
    )
    // Yours alone until its first hand-over.
    expect(cloneModes).toEqual([0o700])
    expect(report.results.map((r) => [r.status, r.reason])).toEqual([
      ['error', "couldn't chown the clone, left as it is: refused"],
      ['skipped', "acme-api-1 error: couldn't chown the clone, left as it is: refused"],
    ])
    expect(report.results[0]?.outcome?.kind).toBe('none')
    expect(opened).toEqual([])
    expect(existsSync(join(clone, 'acme-api-1.txt'))).toBe(true)
  } finally {
    useMode(none)
    process.env.PATH = path
    for (const dir of [clone, workerHome(clone)])
      if (dir?.startsWith('/tmp/awaywork-')) await rm(dir, { recursive: true, force: true })
  }
})

it('runs no unit in a repo without an image under isolation: container', async () => {
  useMode(containerMode())
  try {
    const { report } = await run('queue: [{ skill: implement }]\n', [issue(1)], worker())
    expect(report.results.map((r) => [r.status, r.reason])).toEqual([
      ['skipped', 'no image for acme/api: isolation: container needs one in its repos entry'],
    ])
  } finally {
    useMode(none)
  }
})

/** A docker on PATH that runs `script`, at one path for every test, since bin looks it up once. */
const fakeDocker = join(mkdtempSync(join(tmpdir(), 'awaywork-docker-')), 'docker')

it.each([
  // Runs nothing and always lists the container as running.
  ['lists it as still running', 'case "$1" in ps) echo 0123abcd;; esac'],
  ['never answers', 'case "$1" in rm|ps) exec sleep 600;; esac'],
])('ends the chain on a clone whose container it couldn’t remove: docker %s', async (_, script) => {
  await writeFile(fakeDocker, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${dirname(fakeDocker)}:${path}`
  useMode(containerMode(500))
  let clone = ''
  const base = worker()
  const provider: Provider = {
    ...base,
    run: (job, signal) => {
      clone = job.dir
      return base.run(job, signal)
    },
  }
  try {
    const { report, opened } = await run(
      "repos: { acme/api: { image: acme/api:dev, setup: 'true' } }\nqueue: [{ skill: implement, then: [fix] }]\n",
      [issue(1)],
      provider,
    )
    expect(report.results.map((r) => [r.status, r.reason])).toEqual([
      ['error', "couldn't remove the phase's container, left the clone as it is"],
      [
        'skipped',
        "acme-api-1 error: couldn't remove the phase's container, left the clone as it is",
      ],
    ])
    expect(opened).toEqual([])
    expect(clone).toBe('')
  } finally {
    useMode(none)
    process.env.PATH = path
  }
})

/** Runs one phase of a fresh clone that starts a container under `script`'s docker, and logs docker's subcommands. */
async function containerPhase(script: string, login?: Login) {
  const log = `${fakeDocker}.log`
  await writeFile(fakeDocker, `#!/bin/sh\necho "$1" >> ${log}\n${script}\n`, { mode: 0o755 })
  await rm(log, { force: true })
  const path = process.env.PATH
  process.env.PATH = `${dirname(fakeDocker)}:${path}`
  useMode(containerMode(500))
  const dir = await mkdtemp(join(tmpdir(), 'awaywork-clone-'))
  contain(dir, { image: 'acme/api:dev', secrets: [] })
  try {
    const phase = asWorker(dir, () => launch('true', [], { cwd: dir, reject: false }), login)
    const error = await phase.then(
      () => undefined,
      (e: Error) => e.message,
    )
    return { dir, error, calls: (await readFile(log, 'utf8')).split('\n').filter(Boolean) }
  } finally {
    useMode(none)
    process.env.PATH = path
  }
}

it('loses a clone whose container it couldn’t remove before saving its login back, so a save that throws can’t keep it', async () => {
  const login: Login = async () => async () => {
    throw new Error('the lock is stuck')
  }
  const { dir, error } = await containerPhase('case "$1" in ps) echo 0123abcd;; esac', login)
  expect(error).toBe('the lock is stuck')
  expect(lostToWorker(dir)).toBe(true)
})

it('asks docker about a container once when its ps never answers, not again for each removal', async () => {
  const { error, calls } = await containerPhase('case "$1" in ps) exec sleep 600;; esac')
  expect(error).toBe("couldn't remove the phase's container, left the clone as it is")
  expect(calls.filter((c) => c === 'ps')).toHaveLength(1)
})

it('hands a chain its first step the report an earlier run left, and later steps the step before', async () => {
  const seen: Record<string, string[]> = {}
  const prompts: Record<string, string> = {}
  const { rows } = await run(
    'queue:\n  - { skill: implement, then: [review] }\n',
    [issue(1)],
    worker({}, { seen, prompts }),
    {
      attempts: {
        'github:acme/api#1': {
          runId: 'r0',
          skill: 'plan',
          updated: '',
          report: { runId: 'r0', unit: 'acme-api-1', step: '2-review', skill: 'review' },
        },
      },
      earlier: {
        'r0/units/acme-api-1/1-plan/out/report.md': 'old plan',
        'r0/units/acme-api-1/2-review/out/report.md': 'old review',
        'r0/units/acme-api-1/2-review/out/verdict': 'ignored',
      },
    },
  )
  expect(rows.map(([id, status]) => [id, status])).toEqual([
    ['acme-api-1', 'done'],
    ['acme-api-1-review', 'done'],
  ])
  expect(seen['acme-api-1']).toEqual(['report.md'])
  expect(prompts['acme-api-1']).toContain('in run r0, `review` left its report')
  expect(seen['acme-api-1-review']).toEqual(['diff.patch', 'report.md'])
})

it('hands a retried first step the report an earlier run left', async () => {
  const seen: string[][] = []
  const base = worker()
  const flaky: Provider = {
    ...base,
    async *run(job, signal) {
      seen.push((await readdir(join(job.dir, '.away/context/previous')).catch(() => [])).sort())
      if (seen.length === 1) return yield { type: 'done', ok: false, turns: 60, error: 'max turns' }
      yield* base.run(job, signal)
    },
  }
  const { rows } = await run(
    'queue:\n  - { skill: implement, model: { claude: [sonnet, opus] } }\n',
    [issue(1)],
    flaky,
    {
      attempts: {
        'github:acme/api#1': {
          runId: 'r0',
          skill: 'plan',
          updated: '',
          report: { runId: 'r0', unit: 'acme-api-1', step: '1-plan', skill: 'plan' },
        },
      },
      earlier: { 'r0/units/acme-api-1/1-plan/out/report.md': 'the plan' },
    },
  )
  expect(rows.map(([id, status]) => [id, status])).toEqual([
    ['acme-api-1', 'failed'],
    ['acme-api-1', 'done'],
  ])
  expect(seen).toEqual([['report.md'], ['report.md']])
})

it('hands a retry the plan report when the failed implement before it left none', async () => {
  const attempt = (runId: string, skill: string, result: object) => {
    const planned = { unit: { id: 'acme-api-1', skill, items: [issue(1)] } }
    const results = [{ planned, ...result }]
    return {
      runId,
      startedAt: new Date(),
      plan: { units: [planned] },
      results,
    } as unknown as RunReport
  }
  const planned = recordAttempts(
    {},
    attempt('plan-run', 'plan', { status: 'done', reported: true, step: '1-plan' }),
  )
  const attempts = recordAttempts(planned, attempt('failed-run', 'implement', { status: 'failed' }))
  expect(attempts['github:acme/api#1']).toMatchObject({
    runId: 'failed-run',
    failed: 1,
    report: { runId: 'plan-run', unit: 'acme-api-1', step: '1-plan', skill: 'plan' },
  })

  const seen: Record<string, string[]> = {}
  const prompts: Record<string, string> = {}
  await run('queue:\n  - skill: implement\n', [issue(1)], worker({}, { seen, prompts }), {
    attempts,
    earlier: {
      'plan-run/units/acme-api-1/1-plan/out/report.md': 'the plan',
      'failed-run/units/acme-api-1/1-implement/out/worker.log': 'max turns',
    },
  })
  expect(seen['acme-api-1']).toEqual(['report.md'])
  expect(prompts['acme-api-1']).toContain('in run plan-run, `plan` left its report')
})

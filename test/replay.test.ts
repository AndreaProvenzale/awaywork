import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import { expect, it } from 'vitest'
import { parseConfig } from '#config/load'
import { bin, builtinSkillsDir } from '#config/paths'
import { setupOf } from '#config/skills'
import { containerMode } from '#core/isolation/container'
import { useMode, workerHome } from '#core/isolation/index'
import { none } from '#core/isolation/none'
import { userMode } from '#core/isolation/user'
import { builtinSkills } from '#core/skills'
import type { Provider, PrRef } from '#core/types'
import { type Exec, exec } from '#forge/gh'
import { githubForge } from '#forge/github'
import { planRun } from '#plan/foreman'
import { allowance } from '#quota/budget'
import { replayUnit } from '#worker/chain/replay'
import { runUnits } from '#worker/units/run'
import { withRepos } from './fakes/acme'
import { fakeForge } from './fakes/forge'
import { githubPr } from './fakes/items'
import { fakeProvider } from './fakes/provider'
import { fakeSource } from './fakes/source'

const git = (dir: string, ...args: string[]) =>
  execa(bin('git'), ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args])

/** A past run of one `fix` unit on acme/api, with `extra` config, for a replay to rebuild. */
async function pastRun(extra = '', env: NodeJS.ProcessEnv = {}) {
  const root = await mkdtemp(join(tmpdir(), 'awaywork-replay-'))
  const origin = join(root, 'origin')
  await execa(bin('git'), ['init', '-q', '-b', 'main', origin])
  await git(origin, 'commit', '-q', '--allow-empty', '-m', 'init')
  await git(origin, 'branch', 'feature-1')
  const forge = {
    ...fakeForge(),
    clone: async (_repo: string, branch: string, dir: string) => {
      await execa(bin('git'), ['clone', '-q', '--branch', branch, origin, dir])
    },
  }
  const prompts: string[] = []
  const worker: Provider = {
    ...fakeProvider('claude'),
    async *run(job) {
      prompts.push(job.prompt)
      await writeFile(join(job.dir, 'fix.txt'), 'fixed')
      await git(job.dir, 'add', 'fix.txt')
      await git(job.dir, 'commit', '-qm', 'Fix the build')
      await writeFile(join(job.dir, '.away/out/report.md'), 'Fix\n\nBody')
      yield { type: 'done', ok: true, turns: 1 }
    },
  }
  const config = parseConfig(`
providers: [claude]
sources: { github: {} }
queue:
  - { skill: fix, where: { checks: failing }, serve: true }
${withRepos(extra)}`)
  const quota = {
    windows: [
      { name: 'five_hour', span: 'short' as const, used: 0.1, resetsAt: 1790254200 },
      { name: 'seven_day', span: 'long' as const, used: 0.3, resetsAt: 1790391600 },
    ],
  }
  const now = 1790391600 * 1000 - 3 * 24 * 60 * 60 * 1000
  const plan = planRun({
    setup: setupOf(config, { builtin: builtinSkills }),
    items: [githubPr(1, { checks: 'failing' })],
    allowances: { claude: allowance(config.budget, quota, now, config.windows) },
  })
  const runDir = join(root, 'run')
  const skillDirs = { user: join(root, 'none'), builtin: builtinSkillsDir }
  const providers = { claude: worker }
  const ctx = { env: { PATH: process.env.PATH, ...env }, log: () => {} }
  const watch = () => ({ stop: async () => {} })
  const shared = { config, configDir: root, runDir, providers, forge, ctx, watch, skillDirs }
  const report = await runUnits({
    ...shared,
    plan,
    runId: '20260925-010000',
    dryRun: false,
    sources: { github: fakeSource() },
  })
  expect(report.results.map((u) => u.status)).toEqual(['done'])
  return { root, origin, forge, prompts, replay: { ...shared, unitId: 'acme-api-1', sources: {} } }
}

it('replays a unit on its base commit and saved context, and publishes nothing', async () => {
  const { origin, forge, prompts, replay } = await pastRun()
  const base = (await git(origin, 'rev-parse', 'HEAD')).stdout
  await git(origin, 'commit', '-q', '--allow-empty', '-m', 'moved on')
  const pushed = new Set(forge.branches)

  const result = await replayUnit(replay)

  expect(result.status).toBe('done')
  expect(result.commits).toBe(1)
  expect((await git(result.dir, 'rev-parse', 'HEAD~1')).stdout).toBe(base)
  expect((await git(result.dir, 'branch', '--show-current')).stdout).toBe('away/acme-api-1')
  expect(existsSync(join(result.dir, '.away/context/acme-api-1'))).toBe(true)
  expect(await readFile(join(result.out, 'report.md'), 'utf8')).toMatch(/^Fix/)
  expect(prompts).toHaveLength(2)
  expect(forge.branches).toEqual(pushed)
})

it("refuses a replay whose agent's shell sandbox can't start where no wall holds", async () => {
  const { replay } = await pastRun()
  const claude = { ...replay.providers.claude, startsSandbox: async () => false }
  await expect(replayUnit({ ...replay, providers: { claude } })).rejects.toThrow(
    "claude's shell sandbox can't start here",
  )
})

it('keeps the clone in a folder only you can open, its hooks removed without following a link', async () => {
  const { root, replay } = await pastRun()
  const hooks = join(root, 'hooks')
  await mkdir(hooks)
  await writeFile(join(hooks, 'post-checkout'), '#!/bin/sh\ntouch ran\n', { mode: 0o755 })
  const planting: Provider = {
    ...fakeProvider('claude'),
    async *run(job) {
      await rm(join(job.dir, '.git', 'hooks'), { recursive: true, force: true })
      await symlink(hooks, join(job.dir, '.git', 'hooks'))
      yield { type: 'done', ok: true, turns: 1 }
    },
  }

  const result = await replayUnit({ ...replay, providers: { claude: planting } })

  await git(result.dir, 'checkout', '-q', '-b', 'mine')
  expect(existsSync(join(result.dir, 'ran'))).toBe(false)
  expect(existsSync(join(hooks, 'post-checkout'))).toBe(true)
  expect((await stat(join(replay.runDir, 'replays'))).mode & 0o777).toBe(0o700)
  expect((await stat(dirname(result.out))).mode & 0o777).toBe(0o700)
})

it.each([
  ['its setup fails', 'setup', /setup failed/],
  ['its worker throws', 'worker', /^boom$/],
  ['its worker throws after a link in .git', 'link', /^boom$/],
] as const)(
  'puts back the kept clone’s .git when %s, and says where the clone is',
  async (_, how, error) => {
    const { root, replay } = await pastRun()
    const ran = join(root, 'ran')
    const plant = (dir: string) =>
      `git -C ${dir} config core.fsmonitor "touch ${ran}; true" && printf '#!/bin/sh\\ntouch ${ran}\\n' > ${dir}/.git/hooks/post-checkout && chmod +x ${dir}/.git/hooks/post-checkout`
    const throwing: Provider = {
      ...fakeProvider('claude'),
      async *run(job) {
        await execa('sh', ['-c', plant(job.dir)])
        if (how === 'link') await symlink(root, join(job.dir, '.git', 'info', 'x'))
        yield { type: 'log', line: 'planted' }
        throw new Error('boom')
      },
    }
    const setup = { 'acme/api': { setup: `${plant('.')} && exit 1` } }
    const lines: string[] = []
    const failing = {
      ...replay,
      config: how === 'setup' ? { ...replay.config, repos: setup } : replay.config,
      providers: { claude: throwing },
      ctx: { ...replay.ctx, log: (line: string) => void lines.push(line) },
    }

    await expect(replayUnit(failing as typeof replay)).rejects.toThrow(error)

    const [kept = ''] = await readdir(join(replay.runDir, 'replays'))
    const dir = join(replay.runDir, 'replays', kept, 'work')
    expect(lines).toContain(
      `the clone stays in ${dir}: run no git in it, not even git status; fetch its branch from your own checkout instead: git fetch ${dir} away/acme-api-1`,
    )
    if (how === 'link') {
      expect(lines.at(-1)).toBe(
        'its .git is as the worker left it: .git/info/x in the clone is a symlink',
      )
      return
    }
    expect(await readFile(join(dir, '.git', 'config'), 'utf8')).not.toContain('fsmonitor')
    expect(existsSync(join(dir, '.git', 'hooks'))).toBe(false)
    await git(dir, 'status')
    await git(dir, 'checkout', '-q', '-b', 'mine')
    expect(existsSync(ran)).toBe(false)
  },
)

it('keeps a replay’s fresh clone yours alone under isolation: user until its first hand-over', async () => {
  const { root, forge, replay } = await pastRun("repos: { acme/api: { setup: 'true' } }")
  // A sudo that runs nothing and refuses to chown anything back from the worker.
  const sudo = `#!/bin/sh\ncase "$*" in *chown*awaywork:*) exit 0;; *chown*) echo refused >&2; exit 1;; esac\n`
  await writeFile(join(root, 'sudo'), sudo, { mode: 0o755 })
  let clone = ''
  let mode = 0
  const cloning = {
    ...forge,
    clone: async (repo: string, branch: string, dir: string) => {
      clone = dir
      mode = (await stat(dir)).mode & 0o777
      await forge.clone(repo, branch, dir)
    },
  }
  const path = process.env.PATH
  process.env.PATH = `${root}:${path}`
  useMode(userMode('awaywork'))
  try {
    await expect(replayUnit({ ...replay, forge: cloning })).rejects.toThrow(
      "couldn't chown the clone, left as it is: refused",
    )
    expect(mode).toBe(0o700)
  } finally {
    useMode(none)
    process.env.PATH = path
    for (const dir of [clone, workerHome(clone)])
      if (dir?.startsWith('/tmp/awaywork-')) await rm(dir, { recursive: true, force: true })
  }
})

it('replays in a container of the repo’s image under isolation: container, and needs one', async () => {
  const { root, replay } = await pastRun(
    "repos: { acme/api: { image: acme/api:dev, setup: 'true' } }",
  )
  const calls = join(root, 'docker.log')
  await writeFile(join(root, 'docker'), `#!/bin/sh\necho "$*" >> ${calls}\n`, { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${root}:${path}`
  useMode(containerMode())
  try {
    const result = await replayUnit(replay)
    const log = await readFile(calls, 'utf8')
    expect(log).toContain(`--mount type=bind,source=${result.dir},target=${result.dir}`)
    expect(log).toMatch(/ acme\/api:dev \/bin\/sh -c true\n/)
    const bare = { ...replay, config: { ...replay.config, repos: {} } }
    await expect(replayUnit(bare)).rejects.toThrow(
      'no image for acme/api: isolation: container needs one in its repos entry',
    )
  } finally {
    useMode(none)
    process.env.PATH = path
  }
})

it('replays a fork unit on its saved commit after the PR moved', async () => {
  const root = await mkdtemp(join(tmpdir(), 'awaywork-replay-'))
  const [work, origin] = [join(root, 'work'), join(root, 'origin')]
  await execa(bin('git'), ['init', '-q', '-b', 'main', work])
  await git(work, 'commit', '-q', '--allow-empty', '-m', 'fork main')
  const head = (await git(work, 'rev-parse', 'HEAD')).stdout
  await execa(bin('git'), ['clone', '-q', '--bare', work, origin])
  await git(origin, 'update-ref', 'refs/pull/3/head', head)
  const run: Exec = (cmd, args) =>
    exec(
      cmd,
      args.map((a) => (a === 'https://github.com/acme/api.git' ? origin : a)),
    )
  const forge = { ...fakeForge(), clone: githubForge(run).clone }
  const prompts: string[] = []
  const worker: Provider = {
    ...fakeProvider('claude'),
    async *run(job) {
      prompts.push(job.prompt)
      await writeFile(join(job.dir, '.away/out/report.md'), 'Looks fine')
      yield { type: 'done', ok: true, turns: 1 }
    },
  }
  const config = parseConfig(`
providers: [claude]
repos: { acme/*: {} }
sources: { github: {} }
queue: [{ skill: review }]
`)
  const forked = githubPr(3)
  const fork = { ...(forked.linkedPrs[0] as PrRef), branch: 'main', head, fork: true }
  const quota = {
    windows: [
      { name: 'five_hour', span: 'short' as const, used: 0.1, resetsAt: 1790254200 },
      { name: 'seven_day', span: 'long' as const, used: 0.3, resetsAt: 1790391600 },
    ],
  }
  const now = 1790391600 * 1000 - 3 * 24 * 60 * 60 * 1000
  const plan = planRun({
    setup: setupOf(config, { builtin: builtinSkills }),
    items: [{ ...forked, linkedPrs: [fork] }],
    allowances: { claude: allowance(config.budget, quota, now, config.windows) },
  })
  const shared = {
    config,
    configDir: root,
    runDir: join(root, 'run'),
    providers: { claude: worker },
    forge,
    ctx: { env: { PATH: process.env.PATH }, log: () => {} },
    watch: () => ({ stop: async () => {} }),
    shortage: async () => undefined,
    skillDirs: { user: join(root, 'none'), builtin: builtinSkillsDir },
  }
  const report = await runUnits({
    ...shared,
    plan,
    runId: '20260925-010000',
    dryRun: false,
    sources: { github: fakeSource() },
  })
  expect(report.results.map((u) => u.status)).toEqual(['done'])
  await git(work, 'commit', '-q', '--allow-empty', '-m', 'moved on')
  await git(work, 'push', '-q', origin, 'main:refs/pull/3/head')

  const unitId = plan.units[0]?.unit.id ?? ''
  const result = await replayUnit({ ...shared, unitId, sources: {} })

  expect(result.status).toBe('done')
  expect((await git(result.dir, 'rev-parse', 'HEAD')).stdout).toBe(head)
  expect(prompts[1]).toContain('cut from #3 (from a fork).')
})

it("doesn't give a replay's serve the agent's login, only the step's own env", async () => {
  const server = fileURLToPath(new URL('./fakes/serve.mjs', import.meta.url))
  const { root, replay } = await pastRun(
    `repos: { acme/api: { serve: { command: "node ${server}", ready: "http://localhost:$AWAYWORK_PORT/" } } }`,
    { FAKE_AGENT_TOKEN: 'agent-secret-xyz' },
  )
  const result = await replayUnit(replay)
  const log = await readFile(join(result.out, '../serve.log'), 'utf8')
  expect(log).toContain('booting in ready mode')
  expect(log).toContain('token=undefined')
  expect(log).not.toContain('agent-secret-xyz')
  await rm(root, { recursive: true, force: true })
})

it('says a unit from before replay existed cannot be replayed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'awaywork-replay-'))
  await expect(
    replayUnit({ runDir: root, unitId: 'x' } as Parameters<typeof replayUnit>[0]),
  ).rejects.toThrow(/no replay.json/)
})

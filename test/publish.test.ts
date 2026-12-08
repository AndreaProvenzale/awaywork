import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execa } from 'execa'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bin } from '#config/paths'
import type { PrRef, Unit } from '#core/types'
import { publish } from '#worker/deliver/publish'
import { fakeForge } from './fakes/forge'
import { fakeItem } from './fakes/items'

const shim = vi.hoisted(() => ({ git: undefined as string | undefined }))
vi.mock('#config/paths', async (original) => {
  const paths = await original<typeof import('#config/paths')>()
  return { ...paths, bin: (name: string) => (name === 'git' && shim.git) || paths.bin(name) }
})

const clean = async () => undefined

const git = async (dir: string, ...args: string[]) =>
  (await execa(bin('git'), ['-C', dir, ...args])).stdout

const trailers = (dir: string) =>
  git(dir, 'log', '--format=%s|%(trailers:key=Awaywork,valueonly)', 'HEAD').then((log) =>
    log.split('\n').filter(Boolean),
  )

/** A fake forge that keeps the history of each HEAD it was handed to push. */
function pushingForge() {
  const forge = fakeForge()
  const pushed: string[][] = []
  const { push, fastForward } = forge
  return Object.assign(forge, {
    pushed,
    push: async (...args: Parameters<typeof push>) => {
      pushed.push(await trailers(args[0]))
      await push(...args)
    },
    fastForward: async (...args: Parameters<typeof fastForward>) => {
      pushed.push(await trailers(args[0]))
      return fastForward(...args)
    },
  })
}

const pr: PrRef = {
  repo: 'acme/api',
  number: 1,
  url: 'https://github.com/acme/api/pull/1',
  branch: 'feature-1',
  ours: false,
  mine: true,
  trusted: true,
  fork: false,
}

const unit = (deliver: Unit['deliver'] = 'draft_pr'): Unit => ({
  id: 'fake-1',
  items: [fakeItem({ linkedPrs: [pr] })],
  repo: 'acme/api',
  base: 'feature-1',
  foreign: false,
  untrusted: false,
  branch: 'away/FAKE-1',
  rule: { skill: 'fix', provider: [], skills: [], instructions: [] },
  skill: 'fix',
  skills: [],
  providers: ['fake'],
  instructions: [],
  deliver,
})

describe('publish', () => {
  let dir: string
  let start: string
  const commit = async (message: string) => {
    await writeFile(join(dir, `${message}.txt`), message)
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-qm', message)
  }
  const body = (text: string) => writeFile(join(dir, '.away/out/report.md'), text)

  beforeEach(async () => {
    const root = await mkdtemp(join(tmpdir(), 'awaywork-publish-'))
    const origin = join(root, 'origin')
    dir = join(root, 'clone')
    await execa(bin('git'), ['init', '-q', '-b', 'feature-1', origin])
    await git(
      origin,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'init',
    )
    await execa(bin('git'), ['clone', '-q', origin, dir])
    await git(dir, 'config', 'user.name', 'Dev')
    await git(dir, 'config', 'user.email', 'dev@example.com')
    await git(dir, 'config', 'core.hooksPath', '.husky')
    await git(dir, 'checkout', '-q', '-b', 'away/FAKE-1')
    await mkdir(join(dir, '.away/out'), { recursive: true })
    start = await git(dir, 'rev-parse', 'HEAD')
  })

  it('pushes the new branch with trailers and opens a draft PR into the base', async () => {
    await commit('first')
    await commit('second')
    await body('Fix the thing\n\nChecked: tests pass.')
    const forge = pushingForge()
    expect(await publish(unit(), dir, forge, clean, '20260925-010000', start)).toEqual({
      kind: 'pr',
      url: 'https://example.com/acme/api/pull/away/FAKE-1',
      commits: 2,
      head: expect.any(String),
    })
    expect(forge.branches).toEqual(new Set(['acme/api:away/FAKE-1']))
    expect(forge.pushed).toEqual([['second|20260925-010000', 'first|20260925-010000', 'init|']])
  })

  it("appends its items' link lines, once each, before the stack note, and names the items to the forge", async () => {
    await commit('first')
    await body('Fix the thing\n\nChecked: tests pass.')
    const forge = fakeForge()
    const drafted: { body: string; items: string[] }[] = []
    forge.openPr = async (_repo, head, _base, bodyFile, _runId, items) => {
      drafted.push({ body: await readFile(bodyFile, 'utf8'), items: items.map((i) => i.key) })
      return head
    }
    const linked = (key: string) => fakeItem({ source: 'linear', key, link: `Part of ${key}` })
    const items = [linked('ENG-12'), linked('ENG-12'), linked('ENG-13'), fakeItem()]
    const stacked = { ...unit(), items, stackedOn: 'https://github.com/acme/api/pull/9' }
    await publish(stacked, dir, forge, clean, 'r1', start)
    expect(drafted).toEqual([
      {
        body: 'Fix the thing\n\nChecked: tests pass.\n\nPart of ENG-12\n\nPart of ENG-13\n\nStacked on https://github.com/acme/api/pull/9: merge that first.\n',
        items: ['ENG-12', 'ENG-12', 'ENG-13', 'FAKE-1'],
      },
    ])
    expect(forge.stacked).toEqual([['https://github.com/acme/api/pull/9', 'away/FAKE-1']])
  })

  it('opens a deliver: pr PR ready for review unless something left it not ready, a draft_pr one never', async () => {
    await commit('first')
    await body('Fix the thing')
    const forge = fakeForge()
    const drafts: boolean[] = []
    forge.openPr = async (_repo, head, _base, _bodyFile, _runId, _items, draft) => {
      drafts.push(draft)
      return head
    }
    const opened = async (deliver: Unit['deliver'], notReady?: string) => {
      forge.branches.clear()
      return publish(unit(deliver), dir, forge, clean, 'r1', start, false, notReady)
    }
    expect(await opened('pr')).toMatchObject({ kind: 'pr', ready: true })
    expect(await opened('pr', 'verify failed')).toMatchObject({ draft: 'verify failed' })
    const drafted = await opened('draft_pr')
    expect(drafted).not.toHaveProperty('ready')
    expect(drafted).not.toHaveProperty('draft')
    expect(drafts).toEqual([false, true, true])
  })

  it('closes the GitHub issues, not the PRs', async () => {
    await commit('first')
    await body('Fix the thing')
    const forge = fakeForge()
    const bodies: string[] = []
    forge.openPr = async (_repo, head, _base, bodyFile) => {
      bodies.push(await readFile(bodyFile, 'utf8'))
      return head
    }
    const issue = fakeItem({ source: 'github', type: 'issue', key: 'acme/api#7' })
    const task = fakeItem({ source: 'github', type: 'pr', key: 'acme/api#8' })
    const slice = { ...unit(), items: [issue, task] }
    await publish(slice, dir, forge, clean, 'r1', start, true)
    expect(bodies).toEqual(['Fix the thing\n\nCloses acme/api#7\n'])
  })

  it('still opens the PR when the forge has no stacks for it', async () => {
    await commit('first')
    await body('Fix the thing')
    const forge = fakeForge()
    forge.stack = async () => {
      throw new Error('Stacked PRs are not enabled for this repository')
    }
    const stacked = { ...unit(), stackedOn: 'https://github.com/acme/api/pull/9' }
    expect(await publish(stacked, dir, forge, clean, 'r1', start)).toMatchObject({ kind: 'pr' })
  })

  it('publishes nothing without commits, without a PR body, or onto an existing branch', async () => {
    const forge = fakeForge()
    await body('Title')
    expect(await publish(unit(), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: 'nothing',
    })
    await commit('first')
    await body('')
    expect(await publish(unit(), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: '1 commit but no PR body, not pushed',
      unpublished: true,
    })
    await body('Title')
    forge.branches.add('acme/api:away/FAKE-1')
    expect(await publish(unit(), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: 'away/FAKE-1 already exists on acme/api, not pushed',
      unpublished: true,
    })
  })

  it("pushes nothing whose body or commits hold a secret's value, naming the secret and never the value", async () => {
    const token = 'sk-ant-oat01-abcdefghijklmnop'
    const leaked = async (text: string) =>
      text.includes(token) ? 'CLAUDE_CODE_OAUTH_TOKEN' : undefined
    const refused = (what: string, deliver: Unit['deliver'] = 'draft_pr') =>
      expect(publish(unit(deliver), dir, forge, leaked, 'r1', start)).resolves.toEqual({
        kind: 'none',
        reason: `${what} CLAUDE_CODE_OAUTH_TOKEN's value, not pushed: rotate it`,
        unpublished: true,
      })
    const forge = pushingForge()
    await commit('first')
    await body(`Fix it\n\n${token}`)
    await refused('the PR body holds')
    await refused('the push summary holds', 'push')
    await body('Fix it')
    await git(dir, 'commit', '-q', '--allow-empty', '-m', `wip ${token}`)
    await refused('the commits hold')
    await git(dir, 'reset', '-q', '--hard', 'HEAD~1')
    // Gone from the last tree, still in the history the push would carry.
    await writeFile(
      join(dir, 'key.bin'),
      Buffer.concat([Buffer.from([0, 255, 0]), Buffer.from(token)]),
    )
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-qm', 'add')
    await git(dir, 'rm', '-q', 'key.bin')
    await git(dir, 'commit', '-qm', 'remove')
    await refused('the commits hold')
    expect(forge.pushed).toEqual([])
    expect(forge.fastForwards).toEqual([])
  })

  it('scans the lines the commits change and who made them, not a value already in the repo beside them', async () => {
    const token = 'https://key@sentry.example/42'
    const leaked = async (text: string) => (text.includes(token) ? 'SENTRY_DSN' : undefined)
    await writeFile(join(dir, '.env'), `DSN=${token}\nA=1\nB=2\n`)
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-qm', 'dsn')
    start = await git(dir, 'rev-parse', 'HEAD')
    await writeFile(join(dir, '.env'), `DSN=${token}\nA=1\nB=3\n`)
    await git(dir, 'commit', '-qam', 'bump')
    await body('Bump')
    expect(await publish(unit(), dir, fakeForge(), leaked, 'r1', start)).toMatchObject({
      kind: 'pr',
    })
    await execa(bin('git'), ['-C', dir, 'commit', '-q', '--allow-empty', '-m', 'who'], {
      env: { GIT_AUTHOR_NAME: `n ${token}` },
    })
    expect(await publish(unit(), dir, fakeForge(), leaked, 'r1', start)).toEqual({
      kind: 'none',
      reason: "the commits hold SENTRY_DSN's value, not pushed: rotate it",
      unpublished: true,
    })
  })

  it("pushes nothing when git can't log the commits, and keeps what it printed out of the reason", async () => {
    const token = 'sk-ant-oat01-abcdefghijklmnop'
    const real = bin('git')
    shim.git = join(dir, '..', 'git')
    await writeFile(
      shim.git,
      `#!/bin/sh\ncase "$*" in *-U0*) echo ${token}; exit 1;; esac\nexec ${real} "$@"\n`,
    )
    await chmod(shim.git, 0o755)
    try {
      await commit('first')
      await body('Fix it')
      expect(await publish(unit(), dir, fakeForge(), clean, 'r1', start)).toEqual({
        kind: 'none',
        reason: "the commits couldn't be scanned for secrets (over 100 MB?), not pushed",
        unpublished: true,
      })
    } finally {
      shim.git = undefined
    }
  })

  it('fast-forwards the new commits with trailers onto your own PR branch, from where the clone started', async () => {
    const forge = pushingForge()
    await commit('first')
    expect(await publish(unit('push'), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: '1 commit but no summary, not pushed',
      unpublished: true,
    })
    await body('Fixed the flaky test.\n')
    for (const refused of [{ base: '' }, { foreign: true }])
      expect(
        await publish({ ...unit('push'), ...refused }, dir, forge, clean, 'r1', start),
      ).toEqual({
        kind: 'none',
        reason: "push goes only onto your own PR's branch, not pushed",
        unpublished: true,
      })
    expect(forge.fastForwards).toEqual([])

    expect(await publish(unit('push'), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'pushed',
      branch: 'feature-1',
      url: 'https://github.com/acme/api/pull/1',
      commits: 1,
      text: 'Fixed the flaky test.',
      head: expect.stringMatching(/^[0-9a-f]{40}$/),
    })
    expect(forge.fastForwards).toEqual([`acme/api:feature-1 (#1) from ${start}`])
    expect(forge.branches.size).toBe(0)
    expect(forge.pushed).toEqual([['first|r1', 'init|']])
  })

  it('leaves a push the forge refuses unpublished, with its reason', async () => {
    const forge = { ...fakeForge(), fastForward: async () => '#1 has auto-merge on' }
    await commit('first')
    await body('Fixed the flaky test.\n')
    expect(await publish(unit('push'), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: '#1 has auto-merge on, not pushed',
      unpublished: true,
    })
  })

  it('refuses commits that include a merge, pushed or as a draft PR', async () => {
    const forge = fakeForge()
    await commit('first')
    await git(dir, 'checkout', '-qb', 'side', start)
    await commit('side')
    await git(dir, 'checkout', '-q', '-')
    await git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge side', 'side')
    await body('Title')
    const merged = {
      kind: 'none',
      reason: '3 commits include a merge, not pushed',
      unpublished: true,
    }
    expect(await publish(unit('push'), dir, forge, clean, 'r1', start)).toEqual(merged)
    expect(await publish(unit(), dir, forge, clean, 'r1', start)).toEqual(merged)
    expect(forge.fastForwards).toEqual([])
    expect(forge.branches.size).toBe(0)
  })

  it("lets through only awaywork's own merge of the base, with the trailer on it alone", async () => {
    const forge = pushingForge()
    const parents: string[] = []
    const { fastForward } = forge
    forge.fastForward = async (...args) => {
      parents.push(await git(args[0], 'rev-parse', 'HEAD^@'))
      return fastForward(...args)
    }
    await git(dir, 'checkout', '-qb', 'main', start)
    await commit('base-1')
    await commit('base-2')
    const base = await git(dir, 'rev-parse', 'HEAD')
    await git(dir, 'checkout', '-q', 'away/FAKE-1')
    await git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge main into feature-1', base)
    await body('Merge main into feature-1: 2 commits.\n')
    const merging = { ...unit('push'), merge: 'main' }
    const synced = { ...merging, merged: await git(dir, 'rev-parse', 'HEAD') }
    // A merge other than the one awaywork made is a worker's.
    expect(await publish(unit('push'), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: '3 commits include a merge, not pushed',
      unpublished: true,
    })
    expect(await publish(merging, dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: 'awaywork made no merge of main, not pushed',
      unpublished: true,
    })
    expect(await publish(synced, dir, forge, clean, 'r1', start)).toMatchObject({
      kind: 'pushed',
      commits: 1,
      text: 'Merge main into feature-1: 2 commits.',
    })
    expect(forge.pushed.map((p) => p.sort())).toEqual([
      ['Merge main into feature-1|r1', 'base-1|', 'base-2|', 'init|'],
    ])
    expect(parents).toEqual([`${start}\n${base}`])

    await git(dir, 'checkout', '-qb', 'side', start)
    await commit('side')
    await git(dir, 'checkout', '-q', 'away/FAKE-1')
    await git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge side', 'side')
    const moved = {
      kind: 'none',
      reason: `the clone's head isn't awaywork's merge ${synced.merged.slice(0, 7)} any more, not pushed`,
    }
    expect(await publish(synced, dir, forge, clean, 'r1', start)).toMatchObject(moved)
    await git(dir, 'reset', '-q', '--hard', synced.merged)
    await git(dir, 'commit', '-q', '--amend', '-m', 'Merge main into feature-1, amended')
    expect(await publish(synced, dir, forge, clean, 'r1', start)).toMatchObject(moved)
    expect(forge.pushed).toHaveLength(1)
  })

  it('refuses a branch that no longer holds the commit the clone started from', async () => {
    const forge = fakeForge()
    await commit('first')
    await git(dir, 'reset', '-q', '--hard', start)
    await git(dir, 'commit', '-q', '--amend', '--allow-empty', '-m', 'rewritten')
    await commit('rebased')
    await body('Title')
    expect(await publish(unit(), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: `the branch no longer holds ${start.slice(0, 7)}, where the clone started, not pushed`,
      unpublished: true,
    })
    expect(forge.branches.size).toBe(0)
  })

  it('refuses a merge on a push even when the clone has a remote ref past it', async () => {
    const forge = fakeForge()
    await commit('first')
    await git(dir, 'checkout', '-qb', 'side', start)
    await commit('side')
    await git(dir, 'checkout', '-q', '-')
    await git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge side', 'side')
    await git(dir, 'update-ref', 'refs/remotes/origin/sneaky', 'HEAD')
    await commit('after')
    await body('Fixed.\n')
    expect(await publish(unit('push'), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: '4 commits include a merge, not pushed',
      unpublished: true,
    })
  })

  it("fetches from the clone's own .git, never a repo at the clone's root", async () => {
    await commit('first')
    await body('Title')
    await execa('sh', ['-c', 'cp -R .git/* .'], { cwd: dir })
    await rm(join(dir, '.git/HEAD'))
    await expect(publish(unit(), dir, fakeForge(), clean, 'r1', start)).rejects.toThrow(
      'does not appear to be a git repository',
    )
  })

  it("runs nothing the clone's config names, and diffs only the new commits", async () => {
    const ran = join(dir, '..', 'ran')
    const hook = join(dir, '..', 'hook.sh')
    await writeFile(hook, `#!/bin/sh\necho "$0" >> ${ran}\n`, { mode: 0o755 })
    await commit('first')
    await git(dir, 'config', 'core.fsmonitor', hook)
    await git(dir, 'config', 'diff.external', hook)
    await writeFile(join(dir, 'uncommitted.txt'), 'left behind')
    await body('Title')
    const forge = pushingForge()
    expect(await publish(unit('push'), dir, forge, clean, 'r1', start)).toMatchObject({
      kind: 'pushed',
    })
    await publish(unit(), dir, forge, clean, 'r1', start)
    expect(forge.pushed).toEqual([
      ['first|r1', 'init|'],
      ['first|r1', 'init|'],
    ])
    await expect(readFile(ran, 'utf8')).rejects.toThrow('ENOENT')
    const diff = await readFile(join(dir, '.away/out/diff.patch'), 'utf8')
    expect(diff).toContain('+++ b/first.txt')
    expect(diff).not.toContain('uncommitted')
  })

  it('marks every commit since the clone started, whatever remote refs the clone gained', async () => {
    await commit('first')
    await git(dir, 'update-ref', 'refs/remotes/origin/zzz', 'HEAD')
    await commit('second')
    await body('Title')
    const forge = pushingForge()
    expect(await publish(unit(), dir, forge, clean, 'r1', start)).toMatchObject({
      kind: 'pr',
      commits: 2,
    })
    expect(forge.pushed).toEqual([['second|r1', 'first|r1', 'init|']])
  })

  it('adds the trailer at the end of a message with a `---` line', async () => {
    await writeFile(join(dir, 'a.txt'), 'a')
    await git(dir, 'add', '.')
    await git(dir, 'commit', '-qm', 'Fix it\n\nBefore\n---\nAfter')
    await body('Title')
    let message = ''
    const forge = fakeForge()
    forge.push = async (repo) => {
      message = await git(repo, 'log', '-1', '--format=%B', 'HEAD')
    }
    await publish(unit(), dir, forge, clean, 'r1', start)
    expect(message).toBe('Fix it\n\nBefore\n---\nAfter\n\nAwaywork: r1')
  })

  it('refuses to write through a symlink in the clone', async () => {
    const outside = join(dir, '..', 'outside')
    await writeFile(outside, 'mine\n')
    await commit('first')
    await body('Title')
    await symlink(outside, join(dir, '.away/out/diff.patch'))
    const forge = fakeForge()
    await expect(publish(unit(), dir, forge, clean, 'r1', start)).rejects.toThrow(
      '.away/out/diff.patch in the clone is a symlink',
    )
    await rm(join(dir, '.away/out/report.md'))
    await symlink(outside, join(dir, '.away/out/report.md'))
    await expect(publish(unit(), dir, forge, clean, 'r1', start)).rejects.toThrow(
      '.away/out/report.md in the clone is a symlink',
    )
    expect(await readFile(outside, 'utf8')).toBe('mine\n')
    expect(forge.branches.size).toBe(0)
  })

  it('reads a FIFO left as the PR body as no body, without waiting on it', async () => {
    await commit('first')
    await mkdir(join(dir, '.away/out'), { recursive: true })
    await execa('mkfifo', [join(dir, '.away/out/report.md')])
    const forge = fakeForge()
    expect(await publish(unit(), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: '1 commit but no PR body, not pushed',
      unpublished: true,
    })
    expect(forge.branches.size).toBe(0)
  })

  it('returns the report for report delivery and pushes nothing', async () => {
    const forge = fakeForge()
    await commit('stray')
    expect(await publish(unit('report'), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'none',
      reason: 'no report written',
    })
    await writeFile(join(dir, '.away/out/report.md'), 'Approve.\n')
    expect(await publish(unit('report'), dir, forge, clean, 'r1', start)).toEqual({
      kind: 'report',
      text: 'Approve.',
    })
    expect(forge.branches.size).toBe(0)
  })
})

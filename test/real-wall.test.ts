import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { execa } from 'execa'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Phase } from '#core/isolation/egress'
import { isolateWalled, useMode, wallUp } from '#core/isolation/index'
import { none } from '#core/isolation/none'
import { WORKER } from '#core/isolation/sudo'
import { workerRoot } from '#core/isolation/user'
import { wallProblem } from '#core/isolation/user-wall'
import { runCommand } from '#worker/process/command'

const env = { PATH: process.env.PATH }

/** Linux with the worker user and the network wall (`scripts/worker-user.sh`); run with AWAYWORK_WORKER_TEST=1. */
describe.skipIf(!process.env.AWAYWORK_WORKER_TEST)('network wall, live', () => {
  let origin: Server
  let port: number
  let dir: string
  const lines: string[] = []
  const through = (hosts: string[]): Phase => ({
    name: 'setup',
    hosts,
    log: (line) => lines.push(line),
  })
  const curl = (url: string, egress: Phase) =>
    runCommand(`curl -sS -o /dev/null -w '%{http_code}' --max-time 5 ${url}`, dir, env, {
      secrets: [],
      egress,
    })

  beforeAll(async () => {
    // 127.0.0.2 is loopback too, and not in NO_PROXY, so the worker's curl goes through the proxy.
    origin = createServer((_, res) => res.end('hello')).listen(0, '127.0.0.2')
    await new Promise((ready) => origin.once('listening', ready))
    port = (origin.address() as AddressInfo).port
    await isolateWalled('user', process.env)
    dir = await workerRoot()
  })
  afterAll(() => {
    useMode(none)
    origin.close()
  })

  it('stands, probed as the worker', async () => {
    expect(wallUp()).toBe(true)
    expect(await wallProblem(WORKER)).toBeUndefined()
  })

  it('resolves no name for the worker, through DNS, systemd-resolved’s socket or D-Bus', async () => {
    const asks = [
      'getent hosts api.github.com',
      'resolvectl query api.github.com',
      `varlinkctl call /run/systemd/resolve/io.systemd.Resolve io.systemd.Resolve.ResolveHostname '{"name":"api.github.com"}'`,
      'busctl call org.freedesktop.resolve1 /org/freedesktop/resolve1 org.freedesktop.resolve1.Manager ResolveHostname isit 0 api.github.com 0 0',
    ]
    const script = asks
      .map((ask) => `${ask} > /dev/null 2>&1 && echo "resolved: ${ask}"`)
      .join('; ')
    const result = await runCommand(`${script}; true`, dir, env, {
      secrets: [],
      egress: through([]),
    })
    expect(result.output.trim()).toBe('')
  })

  it('points a launch at the proxy', async () => {
    const result = await runCommand('echo "$HTTPS_PROXY $http_proxy $NO_PROXY"', dir, env, {
      secrets: [],
      egress: through([]),
    })
    expect(result.output).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+ http:\/\/127\.0\.0\.1:\d+ localhost,127\.0\.0\.1,::1$/,
    )
  })

  it('reaches a host of the phase through the proxy', async () => {
    expect((await curl(`http://127.0.0.2:${port}/`, through(['127.0.0.2']))).output).toBe('200')
  })

  it('refuses a host outside the phase, and says so in the log', async () => {
    lines.length = 0
    const result = await curl(`http://127.0.0.2:${port}/`, through(['acme.test']))
    expect(result.output).toBe('403')
    expect(lines).toEqual([`network: refused 127.0.0.2:${port} (setup)`])
  })

  it('reaches nothing outside by itself, by IP or by a client that ignores the proxy', async () => {
    const direct = await curl('--noproxy "*" https://1.1.1.1', through(['*']))
    expect(direct.failed).toBeTruthy()
    const resolver = await runCommand(
      'timeout 3 bash -c "exec 3<>/dev/tcp/127.0.0.53/53" && echo reached',
      dir,
      env,
      { secrets: [], egress: through(['*']) },
    )
    expect(resolver.output).not.toContain('reached')
  })

  it('reaches no loopback port under 1024, where GitHub’s egress proxy listens on some hosted runners', async () => {
    const connect = 'timeout 3 bash -c "exec 3<>/dev/tcp/127.0.0.1/22" && echo reached'
    const own = await execa('bash', ['-c', connect])
    expect(own.stdout).toBe('reached')
    const worker = await runCommand(connect, dir, env, { secrets: [], egress: through(['*']) })
    expect(worker.output).not.toContain('reached')
  })
})

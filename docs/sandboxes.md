---
description: Research behind the network guide, covering what was run to check each agent's shell sandbox, awaywork's probes, the hosted runner's AppArmor, and the network walls under a worker user and in a container, with claims tagged by evidence.
---

# Sandboxes

The evidence behind [Network](./guide/safety/network.md): what was run, on which versions and hosts. Tags as in [Providers](./providers.md); `tested` means it was run.

## Claude Code

- With `allowUnsandboxedCommands` off, the clone's own settings can't widen the sandbox [V, tested on macOS, Claude Code 2.1.327].
- On Linux each command has a loopback of its own: tests reach a server started in the same command, not yours nor one an earlier command left running [V, tested on both].
- A host outside the list is refused and leaves `network: refused <host> (agent shell)` in `worker.log` [V, tested on macOS and Linux, Claude Code 2.1.328].
- Hosts go through the sandbox's proxy and names don't resolve inside it: `curl --noproxy` and Node's built-in `fetch` stay offline even under `*`, with no line in `worker.log` [V, tested on both].
- Commits and tests work through it [V, tested on macOS and a hosted runner]. `/tmp` is read-only, and the worker's `HOME` is writable through `sandbox.filesystem.allowWrite` [V, tested on a hosted runner].
- Without socat, Claude turns its sandbox off itself and Bash runs open [V, tested on a hosted runner].
- Where it runs, it leaves an empty `.git/objects/info/alternates`, and `.git/config.worktree` and `.claude-sandbox-noreplace` folders [V, tested on a hosted runner].

### The probe

`bwrap --unshare-user --unshare-net --unshare-pid --ro-bind / / --proc /proc --dev /dev bwrap --unshare-user --ro-bind / / socat -V`. The inner `bwrap` stands for the user namespace Claude's `apply-seccomp` helper nests, which AppArmor can refuse where the outer one starts; `socat -V` fails where socat is missing.

- **Docker:** in containers on Colima, Claude Code 2.1.327, the probe and Claude's Bash agreed on a default container, on one with seccomp and AppArmor unconfined, and as root with `SYS_ADMIN`, where both fail on the masked `/proc` [V, tested by hand]. A container can also refuse the nested namespace after the outer one starts [V, once, with `systempaths=unconfined`].
- **`ubuntu-latest` without the action:** bubblewrap and no socat, and AppArmor's `bwrap-userns-restrict` profile lets bwrap start but refuses the nested namespace, so every Bash call would fail with `apply-seccomp: write /proc/self/setgroups`; the probe fails there [V, tested: the probe and awaywork's Claude provider on a runner].
- **`ubuntu-24.04`** has no bubblewrap, and once installed its outer bwrap fails (`loopback: Failed RTM_NEWADDR`). **`ubuntu-22.04`** passes with bubblewrap and socat installed [V, tested].
- Setting `kernel.apparmor_restrict_unprivileged_userns=0` alone doesn't help; unloading the profile does [V, tested].
- **With the action's bwrap copy** (`/opt/awaywork/bin/bwrap`, with a profile granting `userns`, only where that sysctl is 1): the probe passed as the worker, and a real run saw the label `awaywork_bwrap`, no network, no secrets, `/tmp` read-only, commits working [V, tested on `ubuntu-latest` (26.04), 24.04 and 22.04, Claude Code 2.1.330]. Any local user can run that copy and get a user namespace with capabilities in it [I]. Cursor's step does the same for its helper.

## Codex

- A clone's `.codex/config.toml` can't widen the hosts under `--ignore-user-config` [V, tested on macOS, Codex 0.162.1, a file allowing pypi.org and httpbin.org].
- `worker.log` gets a command's first refused host only; when Codex rejects a command before it starts, the line comes from its stderr.
- The probe is `bwrap --unshare-user --unshare-net --unshare-pid --ro-bind / / --dev /dev true`. Without its sandbox Codex fails every command (`bwrap: No permissions to create new namespace`), so where the probe fails the sandbox is left out.
- On hosted runners Codex takes `bwrap` from `PATH` before its bundled copy: `ubuntu-latest` starts with either bwrap, 24.04 only with the action's copy, and 22.04, where the sysctl is 0, gets no copy [V, tested on Codex 0.171.0 with `codex sandbox` under strace: `/opt/awaywork/bin/bwrap` ran with the copy first, `/usr/bin/bwrap` without]. So its commands there run under the copy's unconfined `awaywork_bwrap` profile, behind the wall [I, not exercised for Codex behind the wall].
- In a default Docker container the probe fails, and the unsandboxed shell commits, reaches any host and writes `HOME`. With the VM's `kernel.apparmor_restrict_unprivileged_userns=0`, and `seccomp=unconfined`, `apparmor=unconfined`, it passes and the shell is walled [V, tested on Colima, Codex 0.162.1].
- Under `user`, `TMPDIR=/var/tmp` goes to the worker through sudo's argv, since sudo drops it.
- Codex shows a missing `.claude` or `.mcp.json` as empty files; with `core.excludesFile` pointed outside the clone, a commit leaves them out and the clone's `.git` is never written [V, tested on Colima under `user`, Codex 0.162.1].
- Codex's optional calls behind the wall, `ab.chatgpt.com` and `*.oaiusercontent.com`, are refused and it runs without them [V, tested, Codex 0.171.0].

## Cursor

- The sandbox's network, writes, refusal lines (read from Cursor's decision log once the step ends), loopback and commits [V, tested on macOS and Linux, Cursor 2026.11.19].
- A hook the edit tool wrote to `.claude/settings.json` ran with the network open in the next step, hence the edit tool's denies [V, tested on macOS].
- The sandboxed shell can't write `.cursor/sandbox.json`, `.cursor/hooks.json`, `.claude/settings.json` or `settings.local.json`, but writes other files in `.claude/` [V, tested on macOS]. Cursor's own profile exempts `.cursor/(rules|commands|worktrees|skills|agents)` from its `.cursor` write deny [V, profile text, not run].
- Asked to leave the sandbox, Cursor refused, which cost a turn in 4 of 28 calls.
- The probe is `cursorsandbox --policy … --preflight-only -- /bin/true`, the way Cursor's own startup check runs it. On a default Docker, awaywork's image included, it exits 2 [V, tested in Colima]. It starts with `kernel.apparmor_restrict_unprivileged_userns=0` and, in Docker, `seccomp=unconfined` and `apparmor=unconfined` [V, tested in Colima].

## The wall under `user`

- On a hosted runner, `scripts/worker-user.sh` puts the rules in: the worker's connection to `1.1.1.1:443` refused, name lookups failing, the proxy reachable [V, tested on `ubuntu-latest`]. `resolvectl`, `varlinkctl`, `busctl` and `getent` all fail for the worker [V, tested on `ubuntu-latest` and in Colima (Ubuntu 24.04)].
- The `iptables` rules don't survive a reboot unsaved [I, not run]. The ACL is renewed at boot by the `tmpfiles.d` line and kept across a `systemd-resolved` restart [V, tested on Ubuntu 24.04].
- **The probe:** awaywork first connects to `api.github.com` and resolves it itself, so it can tell. Then, as the worker, the connection must be refused at once (not time out), and the name must not resolve by `getent`, nor through systemd-resolved's socket or D-Bus name (`busctl call … ResolveHostname`), and no nscd socket (`/var/run/nscd/socket`, `/run/nscd/socket`) may be writable to it. IPv6 gets the same where awaywork's own user has a route.
- **nscd:** a world-writable nscd socket resolves names for the worker, though `getent -s dns` skips it [V, tested, nscd on Ubuntu 24.04].
- **IPv6:** the refusal logic is tested; none of the boxes tested had an IPv6 route [V].
- **The agent's sandbox behind the wall:** Codex's proxy chains to `HTTPS_PROXY`: a curl to an allowed host reached awaywork's proxy and got a 200 [V, tested on Linux 6.8, Codex 0.171.0]. Claude's chains to it: a listed host 200, another refused, a client with `--noproxy` offline [V, tested on a hosted runner, Claude Code 2.1.330]. Cursor's doesn't: a listed host fails with a 502 and never reaches awaywork's proxy [V, tested on a hosted runner]; with its sandbox left out, a listed host 200, another refused, `--noproxy` offline [V, tested].
- **Private addresses:** in the image, a listed name resolving to a peer container got a 200, and the gateway accepted [V, tested].
- **Domain fronting** works through an allowed host, since nothing inspects TLS [I].

## The wall in a container

- The internal network has no route out, Docker's DNS answers nothing for outside names, and the bridge gets no address on the docker host (`inhibit_ipv4`, IPv6 off) [V, tested on Docker Desktop 28.3.2, Colima 0.8.1 and inside Colima's VM as native Linux, Docker 27.4.0]. Without that option the gateway answers with the host's services on all three. The forwarder also sits on Docker's default network, so it is the only way out.
- The token guards the proxy's loopback listener too, which on a Mac a container reaches through `host.docker.internal` [V, tested]. curl, git, npm, pip, wget and Node's `fetch` take the token URL as is [V, tested].
- On Docker Desktop and Colima the proxy listens on loopback, which the engine's `host-gateway` reaches [V, tested on Docker Desktop 28.3.2 and Colima 0.8.1]. Where docker runs on awaywork's machine, it listens on `docker0` (`172.17.0.1` unless you changed it), and the forwarder's `host.docker.internal` is that address, not Docker's own `host-gateway`, which Colima points at the Mac [V, tested inside Colima's VM, Docker 27.4.0].
- **The probe:** a throwaway container on the network must be refused at once connecting to `1.1.1.1:443` and to the proxy's own address on the host, resolve neither `registry.npmjs.org` nor `host.docker.internal`, connect to no port of its network's gateway, one of them a listener the probe starts on the docker host's own network (`docker run --network host`), and reach the forwarder, which must ask for the token and, given it, refuse a host outside any phase. One on Docker's default network must reach `1.1.1.1:443` and that listener, or the probe can't tell.

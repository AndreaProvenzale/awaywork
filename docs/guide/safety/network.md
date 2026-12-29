---
description: "What the agent's shell and, under a worker user or a container, setup and the checks can reach: network hosts, writable paths, each agent's sandbox and awaywork's network walls."
---

# Network

The agent's shell reaches only the hosts [`network`](../config/repos.md) lists, none by default. Each agent's own sandbox enforces it: [Claude's](#claude-s-shell-is-offline), [Codex's](#codex-s-shell-is-offline), [Cursor's](#cursor-s-shell-is-offline). Under `isolation: user` or `container`, a wall of awaywork's own covers setup, the checks, the agent CLI and MCP servers too, through its proxy: [a kernel one under `user`](#the-network-under-user), [an internal Docker network in a container](#the-network-in-a-container). Awaywork's image holds the wall like `user`, and refuses to run without it.

- **Hosts:** top level, repo and rule add up. `x` is that name, `*.x` its subdomains (Cursor's opens `x` too), `*` everything.
- **An allowed host is a way out.** A steered agent can send what it reads to any host listed, the vendor's, a registry or GitHub. The filter reads hostnames only.
- **Not on an untrusted author's PR or issue:** its unit gets no hosts.
- **Fails loudly.** A unit runs only if its agent's sandbox starts or awaywork's wall holds. Behind the wall alone, its shell gets the agent CLI's hosts and `network`, and `worker.log` says so. Otherwise it's skipped with the fix in the reason, and so is an untrusted author's unit whose sandbox can't start, wall or not. `doctor` runs the same probes.
- **A refused host** leaves `network: refused <host> (agent shell)` in `worker.log`, so you know what to add.
- **Names don't resolve** in the agents' sandboxes: a client that ignores `HTTPS_PROXY` (`curl --noproxy`, Node's built-in `fetch`) stays offline even under `*`, with no line in `worker.log`.

What was run to check each of these, with versions and hosts: [Sandboxes](../../sandboxes.md).

## Writable paths

[`writable`](../config/repos.md) opens paths outside the clone to the agent's shell, empty by default. A cache you list, `~/.npm` say, is shared with your own unwalled installs, so what a steered agent writes there can run for you later. None on an untrusted author's PR or issue.

## Claude's shell is offline

Whatever the isolation, Claude's Bash runs in Claude Code's own sandbox, offline but for `network`, with the login and the unit's MCP secrets unset in each command. `allowUnsandboxedCommands` is off, so the agent can't retry outside it, and the clone's own settings can't widen it. The agent CLI itself still reaches its API.

- **The login file:** only the environment is cleared; a login file in `~/.claude` stays readable to its Bash.
- **Loopback** is open on macOS, so tests can start a server and reach it, from a later command too. That opens every loopback port on the machine (your dev servers, databases) and the Mac's LAN IP, on an untrusted author's PR too. `sandbox.network.allowLocalBinding: false` in your [`settings`](../config/providers.md) closes it. On Linux each command has a loopback of its own: tests reach a server started in the same command, not yours.
- **Writes:** the clone, its own temp dir and, under `user`, the worker's `/tmp/awaywork-*` `HOME`; `/tmp` is read-only. Under `none` it can't write `HOME`, so tools that cache there (Go's build cache, `npx`, pnpm's store) fail unless [`writable`](#writable-paths) lists the folder; under `container`, `HOME` is in the clone.
- **Outside it:** setup, the checks, MCP servers and the judge gate's Claude, which never gets the list. Only awaywork's walls cover them.
- **Leftovers:** it leaves an empty `.git/objects/info/alternates`, and `.git/config.worktree` and `.claude-sandbox-noreplace` folders under `.git`. Awaywork removes the empty `alternates` when it puts the clone's git config back, and still refuses one with content or a link.

It needs Seatbelt on macOS, and bubblewrap, socat and unprivileged user namespaces on Linux. Before a Claude unit runs where Linux does (as the worker user, as you, or in a container, on a macOS host too), awaywork probes the namespaces Claude's sandbox sets up, once per process for each image or user. It fails:

- **On a default Docker,** awaywork's image included, which has no bubblewrap.
- **On a GitHub-hosted runner without the action:** Ubuntu's AppArmor refuses the nested user namespace. The action installs bubblewrap and socat and, where Ubuntu restricts user namespaces, puts a copy of bwrap at `/opt/awaywork/bin/bwrap`, first on `PATH`, with an AppArmor profile that allows them; the system bwrap stays as Ubuntu ships it. The cost: any local user, the worker included, can run that copy and get a user namespace with capabilities in it, which Ubuntu's restriction exists to stop.

## Codex's shell is offline

Codex runs with a permissions profile instead of `--sandbox danger-full-access`: its shell reads everything, writes the clone (`.git` too, so commits work), the temp dir and, under `user`, the worker's `HOME`, and reaches only the `network` hosts through Codex's proxy. Loopback stays open for test suites. A refused host fails the command with `Network access to "<host>" was blocked: domain is not on the allowlist for the current sandbox mode.`, which the model reads; `worker.log` gets a command's first refused host.

- **The clone's `.codex/config.toml`** can't widen the hosts: `--ignore-user-config` keeps it unread.
- **The clone's `.claude`, `.mcp.json`, `.codex` and `.agents`** are read-only to it, so it can't plant hooks or MCP servers for a later round, nor edit a repo's own Codex skills.
- **MCP servers** run outside it, and their tools are approved without asking, since a profile fails any tool that isn't read-only otherwise.
- **Under `none`** it can't write `HOME`: `npm install` needs `~/.npm`, and fails even with its host listed unless `writable` lists the folder.

On Linux it needs bubblewrap and unprivileged user namespaces, probed as for Claude; it fails in a default Docker container. Codex finds `bwrap` on `PATH` before its bundled copy, so on a hosted runner it uses the action's copy too. Under `user`, awaywork sets `TMPDIR=/var/tmp` for Codex, which won't make its sandbox helper with `CODEX_HOME` under the temp dir. Where the clone has no `.claude` or `.mcp.json`, Codex shows them as empty files, so awaywork points git's `core.excludesFile` for Codex's shell at a file outside the clone and a commit leaves them out; under `none` that replaces your global git ignore for the shell.

## Cursor's shell is offline

Whatever the isolation, Cursor's shell runs in Cursor's own sandbox: offline but for `network`, writing only the clone, its temp dir and the `writable` paths. Its `HOME` is in the clone, so what it caches there starts cold. Awaywork turns the sandbox on with `networkAccess: user_config_only`, which drops Cursor's built-in list of registries and GitHub, writes the hosts to a `.cursor/sandbox.json` in the run's `HOME`, and leaves `Shell(*)` out of `allow`: a command that matches an allow rule runs unsandboxed. Loopback is always on the list, as macOS's sandbox refuses it otherwise. A subagent's shell is walled too, but its refusals don't reach `worker.log`.

- **The clone's `.cursor/sandbox.json`** would add its hosts, so awaywork sets it aside for the run and puts it back before anything is published; `worker.log` and `awaywork report` say `network: set aside .cursor/sandbox.json (adds pypi.org)`.
- **The edit tool** runs outside the sandbox, so it's denied `**/.cursor/**` and `**/.claude/**`: Cursor loads `.claude/settings.json` hooks at the next step's start, unsandboxed. The cost: it can't edit `.cursor/rules`, `.cursor/skills` or the repo's Claude config.
- **The prompt** tells the model it's sandboxed. Asked to leave it, Cursor refuses, which now and then costs a turn.

It needs Seatbelt on macOS and unprivileged user namespaces on Linux. Awaywork probes it the way Cursor's own startup check does, with no model call; it fails on a default Docker, awaywork's image included. On GitHub's `ubuntu-latest` the action loads an AppArmor profile for Cursor's helper alone. Behind awaywork's wall Cursor's sandbox is left out: [The agent's shell behind the wall](#the-agent-s-shell-behind-the-wall).

## The network under `user`

Under `user` the kernel leaves the worker user loopback and nothing else, and awaywork runs a small proxy there that connects only to the hosts of the phase that runs. Every launch gets `HTTPS_PROXY` and `HTTP_PROXY` (lowercase too) pointing at it, `NO_PROXY=localhost,127.0.0.1,::1`, and `NODE_USE_ENV_PROXY=1` so Node's `fetch` takes it. They replace any proxy variables of your own: it doesn't chain to a corporate proxy, and `doctor` warns when yours are set. Names don't resolve for the worker.

| Phase | Hosts |
| --- | --- |
| Setup | the package registries (`registry.npmjs.org`, `registry.yarnpkg.com`, `pypi.org`, `files.pythonhosted.org`, `proxy.golang.org`, `sum.golang.org`, `crates.io`, `static.crates.io`, `index.crates.io`, `rubygems.org`) and GitHub for git dependencies (`github.com`, `codeload.github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`), plus `network` |
| The agent CLI | its vendor's (Claude: `api.anthropic.com`, `platform.claude.com`, `claude.ai`; Codex: `chatgpt.com`, `auth.openai.com`, `api.openai.com`; Cursor: `*.cursor.sh`, `*.cursorapi.com`, `*.cursor-cdn.com`), the host of each HTTP MCP server's `url`, `network`, and each stdio server's [`network`](../config/mcp.md) |
| `verify`, `until`, `when`, gate scripts | `network` |
| A gate's judge | its vendor's |

- **The setup list** is built in and not configurable.
- **Ports and addresses:** an allowed host takes any port. A link-local destination (`169.254.0.0/16`, where clouds keep their metadata service, and `fe80::/10`) is refused, under `*` too; every other address is reached under `*`, your machine's loopback services and the LAN included, since the proxy runs as you.
- **An untrusted author:** on their PR setup doesn't run; on their issue it does, with the registries alone. Their checks get no `network`, their agent its vendor's hosts alone.
- **A refused connection** fails the request (a 403, or a closed connection for link-local) and leaves `network: refused <host>:<port> (<phase>)` in `worker.log`, once per host and phase; a `verify`'s shows in `verify.log` as the command's own failure. A CLI's optional calls are refused too, like Codex's `ab.chatgpt.com` and `*.oaiusercontent.com`, which it runs without, and awaywork turns Claude's telemetry off behind the wall.
- **Node 22** prints `[UNDICI-EHPA] Warning: EnvHttpProxyAgent is experimental` to stderr for `NODE_USE_ENV_PROXY`: a test asserting empty stderr sees it.

### The rules

The rules are the part you run, for IPv4 and IPv6: loopback stays open, so the proxy and a test suite's own servers stay reachable, except its ports under 1024: normally only root can listen there, so what answers is a service of the machine (a resolver, a web server, GitHub's egress proxy on some hosted runners) and not the worker's; everything else the worker sends is rejected. Two more lines deny the worker systemd-resolved's varlink socket and D-Bus name, which `iptables` can't see; the ACL needs the `acl` package, which the lines install on Debian and Ubuntu. `doctor` prints them for your worker user until its probe passes, `run` refuses before any phase, and the daemon probes again at each run. The probe checks that the worker's connections are refused at once and that no name resolves for it, by any of those routes; a box where awaywork itself can't reach `api.github.com` proves nothing, and counts as no wall.

<!-- Generated by `pnpm docs:gen` from scripts/screens/configuration.ts. Do not edit. -->

<!-- Generated by `pnpm docs:gen` from scripts/screens.ts. Do not edit. -->

```text config-doctor-network-wall
✖  network wall: awaywork isn't walled from the network (awaywork reaches api.github.com), so setup, the checks and MCP servers reach any host; run these once as root, and keep them past a reboot (iptables-persistent saves them):
    sudo iptables -C OUTPUT -m owner --uid-owner awaywork -j REJECT 2> /dev/null || sudo iptables -I OUTPUT -m owner --uid-owner awaywork -j REJECT
    sudo iptables -C OUTPUT -m owner --uid-owner awaywork -o lo -j ACCEPT 2> /dev/null || sudo iptables -I OUTPUT -m owner --uid-owner awaywork -o lo -j ACCEPT
    sudo iptables -C OUTPUT -m owner --uid-owner awaywork -o lo -p udp --dport 0:1023 -j REJECT 2> /dev/null || sudo iptables -I OUTPUT -m owner --uid-owner awaywork -o lo -p udp --dport 0:1023 -j REJECT
    sudo iptables -C OUTPUT -m owner --uid-owner awaywork -o lo -p tcp --dport 0:1023 -j REJECT 2> /dev/null || sudo iptables -I OUTPUT -m owner --uid-owner awaywork -o lo -p tcp --dport 0:1023 -j REJECT
    sudo ip6tables -C OUTPUT -m owner --uid-owner awaywork -j REJECT 2> /dev/null || sudo ip6tables -I OUTPUT -m owner --uid-owner awaywork -j REJECT
    sudo ip6tables -C OUTPUT -m owner --uid-owner awaywork -o lo -j ACCEPT 2> /dev/null || sudo ip6tables -I OUTPUT -m owner --uid-owner awaywork -o lo -j ACCEPT
    sudo ip6tables -C OUTPUT -m owner --uid-owner awaywork -o lo -p udp --dport 0:1023 -j REJECT 2> /dev/null || sudo ip6tables -I OUTPUT -m owner --uid-owner awaywork -o lo -p udp --dport 0:1023 -j REJECT
    sudo ip6tables -C OUTPUT -m owner --uid-owner awaywork -o lo -p tcp --dport 0:1023 -j REJECT 2> /dev/null || sudo ip6tables -I OUTPUT -m owner --uid-owner awaywork -o lo -p tcp --dport 0:1023 -j REJECT
    [ ! -d /run/systemd/resolve ] || command -v setfacl > /dev/null || sudo apt-get install -y acl
    [ ! -d /run/systemd/resolve ] || sudo setfacl -m u:awaywork:--- /run/systemd/resolve
    [ ! -d /run/systemd/resolve ] || printf 'd /run/systemd/resolve 0755 systemd-resolve systemd-resolve -\na+ /run/systemd/resolve - - - - u:awaywork:---\n' | sudo tee /etc/tmpfiles.d/awaywork-awaywork.conf > /dev/null
    [ ! -d /etc/dbus-1/system.d ] || echo '<busconfig><policy user="awaywork"><deny send_destination="org.freedesktop.resolve1"/></policy></busconfig>' | sudo tee /etc/dbus-1/system.d/awaywork-awaywork.conf > /dev/null
    sudo systemctl reload dbus 2> /dev/null || true
```

The `iptables` rules last until a reboot unless you save them (`iptables-persistent`'s `netfilter-persistent save`, or your firewall's own tool); a `tmpfiles.d` line renews the ACL at each boot. Re-running the lines adds nothing. On a hosted runner the action puts them in, and awaywork's [image](./isolation.md#a-worker-user-in-awaywork-s-image) sets them at start.

### The agent's shell behind the wall

- **Where its sandbox starts,** it stays tighter than its CLI: offline unless `network` lists hosts, and a listed host goes through awaywork's proxy too, so it has to be on the agent phase's list, which `network` is. Claude's and Codex's sandbox proxies chain to it.
- **Cursor's doesn't:** a listed host fails with a 502. So behind the wall awaywork leaves Cursor's sandbox out and says so in `worker.log`. Its shell then gets the agent phase's list, `network` included, can write outside the clone and `writable`, and loses the edit tool's `.cursor` and `.claude` denies, though it still runs as the worker behind the kernel wall. An untrusted author's unit is skipped instead, and `doctor` warns.
- **Where its sandbox can't start,** its shell gets its CLI's hosts and `network`, and `worker.log` says so in a line.

### Still open

- **An allowed host is a way out.** Anyone can use `github.com`, a registry or the vendor's own API with an account of their own, an attacker's API key included. With no TLS inspection, domain fronting works.
- **Loopback** stays open for test suites, bar ports under 1024: your dev servers and databases, and any HTTP proxy listening there (your own Claude sandbox's, another profile's awaywork proxy during its phase, a corporate-proxy helper such as cntlm).
- **Other resolvers' sockets:** only systemd-resolved's are denied. The probe also fails the wall when the worker can write an nscd socket, and checks no other daemon's.
- **IPv6** is probed only where awaywork's own user has a route out over it; with none, there's no way out over it.
- **A name that resolves to a private address** is reached when it's on the list, since the proxy resolves it as you. Under `*` that includes your loopback services and the LAN and, in the image, the other containers on its compose network and the Docker host (on Coolify, its proxy and whatever shares the network). Link-local stays refused.
- **What awaywork publishes** (commits, the PR body, reports) is checked only for a secret's verbatim value ([No secret goes out](./index.md#no-secret-goes-out)); **MCP tools' own destinations** and **what the model provider sees** aren't filtered.

## The network in a container

Every container joins one internal Docker network with no route out, no outside names, and no address on the docker host, so the host's own services aren't reachable through its gateway. Its only other member is a forwarder, the official `node:26-alpine` image pinned by digest running a few lines of awaywork's, which pipes each connection to awaywork's proxy on the host; the proxy applies the [same phase lists](#the-network-under-user). Every launch gets the same proxy variables as under `user`, pointing at the forwarder.

- **The token:** the proxy listens beyond loopback here, so each process gets a random token in its proxy URL (`http://awaywork:<token>@awaywork-egress:3128`), and the proxy answers nothing without it. curl, git, npm, pip, wget and Node's `fetch` take the URL as is.
- **Where the proxy listens:** on Docker Desktop, Colima and wherever the bridge's gateway isn't this machine's address, on loopback; where docker runs on awaywork's own machine (Linux), on the default bridge's gateway (`docker0`), never `0.0.0.0`.
- **Fails loudly:** before a run raises the wall, it removes what a dead awaywork left, then probes it with throwaway containers: no way out, no names, no port on the gateway, and a forwarder that wants the token and refuses an unlisted host. If any of it fails, the run is refused before any model call, with the reason, and `doctor`'s `network wall` line fails the same way ([In a container](./isolation.md#in-a-container)).
- **Cleanup:** the network and the forwarder go with the run, also when awaywork dies on an exception. A kill leaves them, labelled `awaywork.wall=<host>:<pid>`, and the next start removes those of this machine whose process is gone.
- **The agent's shell:** Docker's default seccomp keeps Claude's and Codex's sandboxes from starting, so their shell gets the CLI's hosts and `network` through the wall, and Cursor's sandbox is left out, as [behind the wall under `user`](#the-agent-s-shell-behind-the-wall).
- **Proxy-ignoring clients** fail to resolve or connect even for an allowed host, with no line in `worker.log`. A refused host leaves `network: refused <host>:<port> (setup)`.

# Candy Mountain

## Source of truth

The architecture overview at <https://github.com/crab-shack/platform/blob/main/docs/architecture.md> is the source of truth, above this repository's conventions and older plans. When the two disagree, follow the overview and tell Jack what disagreed. The code uses the overview's words (plugin, connection, module, workspace, access level); Candy Mountain's own word for a workspace, the one a person reads, is a project.

A product built on the Crab Shack platform: its description as data, its brand, and thin apps that assemble the installed platform with the installed capabilities. A pnpm workspace (`apps/*`, `packages/*`) whose tasks run through [Turborepo](https://turborepo.com). Neither the platform nor the capabilities are here. Both are installed from the private registry: the platform as the `@crab-shack/platform-*` packages (see [The platform](#the-platform)), and each plugin and connection as its own `@crab-shack/plugin-*` or `@crab-shack/connection-*` package (see [The capabilities](#the-capabilities)).

## Layout

The product as data, and thin apps that join it with the installed platform and capabilities.

| Package | What it is |
| --- | --- |
| `packages/candy-mountain` | The product as plain data: `CANDY_MOUNTAIN_PRODUCT` (its name, theme and word for a workspace, and the ids of the capabilities, modules, connection types and layers it includes), the module definitions and the product's settings. |
| `apps/daemon` | The daemon distribution: `runDaemon` over the product package and the capability definitions listed in `src/definitions.ts`, each imported from an installed capability package, plus the product's own tests. |
| `apps/web` | The web distribution: a `nuxt.config.ts` extending `@crab-shack/platform-web` and every layer the product lists, each found in an installed capability package named in its `package.json`, plus the brand assets under `public/`. |
| `apps/cli` | The `candy-mountain` bin: `runCli` with this repository's paths and the product. |

Dependencies point one way: the apps depend on the product package, the platform and the capability packages; the product package on the platform's SDK alone. `pnpm lint` enforces it (`crab-packages` for script files, explained in the platform's `packages/platform-daemon/README.md`: an installed capability is imported only where a `package.json` lists it, and only through its root entry; `crab-layers` for the web app, explained in its `packages/platform-web/README.md`).

## The capabilities

Candy Mountain installs shared plugins and connections developed in [crab-shack/capabilities](https://github.com/crab-shack/capabilities) and published to GitHub Packages. Each package has its own version.

| Kind | Packages |
| --- | --- |
| Plugin | `@crab-shack/plugin-issues`, `@crab-shack/plugin-github-issues`, `@crab-shack/plugin-jira-issues`, `@crab-shack/plugin-chat-claude-code`, `@crab-shack/plugin-chat-codex`, `@crab-shack/plugin-agents`, `@crab-shack/plugin-agents-slack`, `@crab-shack/plugin-uptime`, `@crab-shack/plugin-deployments` |
| Plugin with no screen | `@crab-shack/plugin-acp`, `@crab-shack/plugin-worktrees` |
| Connection, bringing the connection type its id names | `@crab-shack/connection-repository`, `@crab-shack/connection-github`, `@crab-shack/connection-jira`, `@crab-shack/connection-slack`, `@crab-shack/connection-claude-code`, `@crab-shack/connection-codex`, `@crab-shack/connection-heroku`, `@crab-shack/connection-netlify` |

Each is pinned to one exact version in `apps/daemon/package.json` and in `apps/web/package.json`, the same version in both; taking a new version of a capability is changing those two lines and running `pnpm install` ([below](#taking-a-new-version-of-a-capability)). The Claude Code ACP shim, `@crab-shack/claude-acp`, is not listed: it arrives as a dependency of `@crab-shack/plugin-acp`, at the version `pnpm-lock.yaml` records.

A capability is part of Candy Mountain when every list names it: the two dependency lines, its entry in `apps/daemon/src/definitions.ts`, and its ids in the product package (`capabilities`, `layers`, `connectionTypes` for a connection, and a module for a plugin with a screen). A missed list names itself: the daemon refuses to boot while the product data and the definitions disagree, naming the capability; `apps/daemon/src/capability-packages.test.ts` fails, naming the package, when a capability is installed but not in the definitions; and a capability the definitions import that the daemon's `package.json` does not list fails `pnpm lint` and `pnpm test`, by name too. `apps/daemon/README.md` has the steps for adding and removing one.

Each capability's `README.md` describes its routes, background work, tables, settings and environment variables. Shared packages carry their READMEs in the capabilities repository and in `node_modules`. The published GitHub packages use the existing capability, connection type and layer ids, so they can read saved connections and grants as-is. The platform upgrade adds the core `chat_thread_choices` table.

The shared Jira packages load existing connections and grants under the same ids. Jira agent actions return the issue's Candy Mountain address in `productUrl`, using the web origin set by `CRAB_WEB_URL`.

### Upgrading from Bots and Team

This distribution uses platform 0.67.6. The capability releases taken with platform 0.65.0 retired Bots and replaced Team with Agents in Slack. Agent Hub includes Agents, Agents in Slack, Claude Code and Codex; working copies remain provided by Worktrees. Agents in Slack configuration is admin-only (its module access level is `none`). Administrators set up Slack in each agent's settings on the Agents page. Slack conversations read the local checkout, and members can read Jira issues through the agent wherever the Jira plugin is ready. Jira writes from Slack are refused.

Before first starting this upgrade against an existing installation, stop the daemon and back up its data directory. Existing Bots and Team configuration is not converted into Slack exposures automatically. Set up the agent definitions under **Agents**, then open each agent’s **Slack** section to configure its connection, members and permissions. Old capability tables are left in the database; this product change does not delete them. See the installed `@crab-shack/plugin-agents-slack/README.md` for configuration and work-branch requirements.

### Upgrading Agents and Agents in Slack to 0.6

Back up the data directory with the daemon stopped. On the first start the Slack migrations move conversation-only settings to the agent and copy each saved Slack branch policy to agents still on Default. A branch rule already set on the agent wins. These settings now apply in product chat too. Review them on the Agents page after upgrading.

The Slack access level `setup` is gone. Candy Mountain keeps the default `none`. Administrators can change settings. Grant `status` alongside `agents.manage` only to let a manager see whether Slack is enabled and connected. The Agents plugin now reserves its ask and handoff tools for the platform assistant. Claude Code and Codex sessions no longer receive them.

### Taking a new version of a capability

Capabilities have independent versions, so one can move without the others.

1. See what exists. `pnpm view @crab-shack/plugin-team versions` lists the published versions of one package (it uses your `~/.npmrc` token); the organisation's packages page, `https://github.com/orgs/crab-shack/packages`, lists them all, and the README of the capabilities repository has a generated catalogue of every package with its current version. `pnpm platform-list` lists them from inside this repository: every published plugin and connection with its current version, marking the ones Candy Mountain has and, when it is behind, the version it is on.
2. Read what changed. Each package's `CHANGELOG.md` sits beside it in the capabilities repository (`packages/plugin-<id>/CHANGELOG.md` or `packages/connection-<id>/CHANGELOG.md`) and is published inside the package, so after an install it is also at `node_modules/@crab-shack/<name>/CHANGELOG.md`.
3. Change its version in both places Candy Mountain lists it, the same version in each: `apps/daemon/package.json` and `apps/web/package.json`. To find them:

   ```sh
   grep -rn '"@crab-shack/plugin-team"' --include=package.json . --exclude-dir=node_modules
   ```

   A new version may raise a peer range on another capability (`plugin-chat-claude-code` 0.2.0 wants `connection-claude-code` `^0.2.2`); that one moves in both places too.
4. `pnpm install`. The lockfile changes; commit it with the two lines.
5. Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build`.

The Claude Code shim, `@crab-shack/claude-acp`, is not a line here: it arrives as a dependency of `@crab-shack/plugin-acp`, so it moves when that package does.

### Trying an unreleased capability change

To see a change to a capability before it is released, link Candy Mountain to the local capabilities checkout, work there, then unlink. The commands come from the installed `@crab-shack/platform-config`; its `docs/linking.md` in the base is the full reference. Candy Mountain is not beside the `crab-shack/` folder, so the default locations find nothing: pass the path (or set `CAPABILITIES_CHECKOUT`). The checkout must be installed (`pnpm install` in it).

```sh
pnpm platform-link --capabilities /home/kingrea/work/crab-shack/capabilities
pnpm dev
pnpm platform-unlink
```

The link points every capability package Candy Mountain installs at its directory in the checkout, which runs from source: no build, and `pnpm dev` restarts the daemon and reloads the web app when a file there changes. While linked, Candy Mountain also runs the platform release that checkout pins, not the one pinned here. It changes `pnpm-workspace.yaml`, `pnpm-lock.yaml` and `node_modules` in Candy Mountain and nothing in either checkout; `package.json` files are untouched. Linking never adds a capability, only redirects the packages already installed (the shim, `@crab-shack/claude-acp`, among them, since the lockfile has it). The built daemon (`node apps/daemon/dist/index.mjs`) does not run linked: unlink to run it.

Unlink before committing. A linked state is never committed: `pnpm platform-check-linked` fails while it lasts, naming each file, `pnpm lint` runs it first, and `pnpm install` installs it as a `pre-commit` hook block. After `pnpm platform-unlink`, `git status` shows what it showed before the link.

A fix a capability needs is made in the capabilities repository and released, then taken here as above; the link is for trying it first.

## The platform

The daemon platform, the web shell, the SDK, the tooling presets and the CLI live in the base repository, [crab-shack/platform](https://github.com/crab-shack/platform), and are published to GitHub Packages as `@crab-shack/platform-daemon`, `@crab-shack/platform-web`, `@crab-shack/platform-sdk`, `@crab-shack/platform-config` and `@crab-shack/platform-cli`. They share one version line and this repository pins them to one exact version in every `package.json` that uses them; upgrading is changing that version everywhere and running `pnpm install`, as the base's `docs/upgrade-path.md` describes. Their READMEs are the conventions documents: `packages/platform-daemon/README.md` for a capability's daemon half, `packages/platform-web/README.md` for its layer and the theme contract, and `packages/plugin-template/README.md` for the plugin author's guide, all in the base.

The committed `.npmrc` maps the `@crab-shack` scope to `https://npm.pkg.github.com`, which serves the platform and the capabilities alike; everything else resolves from the public registry. Installing needs a read-only token in your user-level `~/.npmrc` (never in this repository), as the base's `docs/registry-access.md` describes:

```ini
//npm.pkg.github.com/:_authToken=<a classic personal access token with read:packages>
```

pnpm holds back any release younger than a day. `pnpm-workspace.yaml` exempts the `@crab-shack` scope with one entry, so a platform or capability release installs the day it is published; every other package keeps the minimum age.

A fix the platform needs is made in the base and released as a patch, never patched, vendored or overridden here.

## Commands

Run from the repo root:

| Command | What it runs |
| --- | --- |
| `pnpm install` | Installs the workspace, with the platform and capability packages from the registry (see [The platform](#the-platform)); the web app's `postinstall` runs `nuxt prepare`, which its lint and typecheck need. |
| `pnpm build` | `turbo run build`: each app's `build`. The daemon builds to `apps/daemon/dist/index.mjs`, which plain `node` starts and which imports the installed capabilities from `node_modules`; the web app builds to `apps/web/.output`. |
| `pnpm test` | `turbo run test`: each package's `vitest run`. |
| `pnpm lint` | `turbo run lint lint:root`: each package's `eslint .` plus the root's own files (`lint:root`). |
| `pnpm typecheck` | `turbo run typecheck --concurrency=1`: each package's typecheck, one package at a time. |
| `pnpm dev` | The apps' dev servers in parallel (`scripts/dev.mjs`): the daemon on `127.0.0.1:4310` and the web app on `http://127.0.0.1:4300`. When either port is already taken (Echelon Hub's dev servers use the same defaults), it takes the next free one, prints which, and hands both apps the result through `CRAB_DAEMON_PORT`, `NUXT_PORT` and `CRAB_WEB_URL`. A port you set yourself is used as given. |

The web app's dev server listens on `127.0.0.1` only, as the daemon does, so it is reachable from this machine alone (under WSL, a browser on the Windows side still reaches it at `http://localhost:4300`). To reach it from another device, ask for it with `NUXT_HOST=0.0.0.0 pnpm dev`, or name one address instead of `0.0.0.0`. Under the default development auth strategy that exposes an admin session to everyone on that network: anyone who can reach the port reads and changes everything through the web app's proxy to the daemon.

Both dev servers use file polling every 500 ms by default, including the daemon's `tsx watch` and the web app's Nuxt/Vite/Nitro watchers. This reduces pressure on Linux's per-user inotify watch limit (`ENOSPC: System limit for number of file watchers reached`); hot reload still works. Polling uses more CPU than native filesystem events. Set `CHOKIDAR_INTERVAL=1000 pnpm dev` to poll less often, or `CHOKIDAR_USEPOLLING=0 pnpm dev` to use native watchers when capacity is available. These overrides also work when running either app's dev script directly.

Nuxt's CLI still uses native watchers for its configuration and build directories. If other applications exhaust the quota completely, free watches by closing unused editor workspaces or raise the host limit with `sudo sysctl -w fs.inotify.max_user_watches=1048576`. To retain that limit after reboot, put `fs.inotify.max_user_watches=1048576` in `/etc/sysctl.d/99-local-dev-inotify.conf` and run `sudo sysctl --system`.

Every application setting Candy Mountain reads from the environment starts `CRAB_` (the variables are listed in `apps/daemon/README.md`, [Configuration](apps/daemon/README.md#configuration)). Until Candy Mountain moved to platform 0.30.0 they started `CM_`; an old name is never read, and while one is set the daemon refuses to start, naming the new name for each. An existing install renames them in its environment file, after backing up its data directory: [From a version before the CRAB_ names](apps/daemon/README.md#from-a-version-before-the-crab_-names).

Typecheck runs serially on purpose: parallel `tsc` and `nuxt typecheck` runs use enough memory to be killed on a developer machine. Do not raise its concurrency.

To run a task for one package and what it depends on, filter it: `pnpm turbo run test --filter=<package name>...`. `--force` ignores the cache; `--dry` shows the task graph and hashes without running anything.

## Caching

`turbo.json` declares the tasks. Results are cached locally in `.turbo/` (git-ignored, as are the per-package `.turbo/` log folders). A task's hash covers its package's files (git-tracked plus untracked, minus git-ignored) and, through the dependency graph, the files of every workspace package it depends on, so changing a package re-runs its own tasks and its dependents' and replays everything else from the cache. `pnpm turbo run <task> --dry` lists which tasks would miss.

- `build` depends on dependencies' `build` and caches `dist/**` and `.output/**`.
- `test`, `lint` and `typecheck` depend on dependencies' `transit`, a task no package defines: it orders nothing but carries each dependency's files into the hash. The product package exports TypeScript source, so these tasks need no prior build; the installed platform and capability packages are already built, and a change of their versions reaches the hash through `pnpm-lock.yaml`.
- `CRAB_*` variables are part of the `build` and `test` hashes (plus `NUXT_*` for build); other environment variables pass through without affecting the cache.

## Adding a package

Put it under `apps/` or `packages/`, depend on `@crab-shack/platform-config` (the pinned platform version, dev dependency) and extend its presets in `tsconfig.json`, `eslint.config.*` and `vitest.config.ts` (see the package's README in the base). Then declare the scripts the pipeline runs; a package without one of them is skipped for that task:

```json
"scripts": {
  "build": "tsdown",
  "typecheck": "tsc --noEmit",
  "lint": "eslint .",
  "test": "vitest run"
}
```

A package with nothing to build leaves out `build`. Its tests are found by its own `vitest.config.ts`; there is no root list to register in.

<!-- PR test: harmless README tweak -->

# agentdeck

[Tiếng Việt](README.vi.md) · MIT licensed · version 0.1.x (early)

A VS Code extension that shows how you use [Claude Code](https://claude.com/claude-code): tokens and cost per repo/submodule, running sessions (title, context usage, a compact recommendation, idle-session warning), subagent progress, and machine RAM/CPU. It has a built-in Settings page, a bilingual (Vietnamese/English) UI, and optional self-update from GitHub Releases.

> Not affiliated with or endorsed by Anthropic. Status: early (0.1.x), tested on Windows only. See [Not yet verified](#not-yet-verified).

## What it does

- **Usage per repo:** tokens and cost grouped by repo/submodule (the `cwd` of each transcript line is matched to submodule paths from `.gitmodules`; the longest prefix wins).
- **Sessions:** each running session is a card with title, model, status (busy/waiting), a context bar with 70% / 85% marks and a short recommendation (OK, consider `/compact`, strong warning). Closed sessions can be shown on demand.
- **Idle-session warning:** a local VS Code notification when a live session is at a high context level, has been idle for a while and has no recent handoff. No network, no usage cost, and it never runs `claude`.
- **Resource warnings:** a local VS Code notification when RAM or a fixed drive passes a threshold (default 75%), with the heaviest processes by name for RAM, a live RAM / drive / process view in the Machine panel, and a **Scan drive** button that lists the largest folders. One notification across all your VS Code windows. See [Resource monitor](#resource-monitor).
- **Subagents and hardware:** subagent progress, machine RAM/CPU, and an optional capacity block read from a `capacity.json` written by [llm-bench](https://github.com/havv-workspaces/llm-bench).
- **Settings page** (gear button in the header): language, update mode, context windows and thresholds, idle-warning options, and an editor for the session-handoff plugin's own config file (see [Session-handoff integration](#session-handoff-integration)).
- **Bilingual UI:** Vietnamese and English (`agentdeck.language`: `auto` / `vi` / `en`, switchable from the header).

## Install

Requires VS Code 1.90 or later. The `code` command must be on your PATH for the command-line steps below.

**Option 1: release (`.vsix`).** Download `agentdeck-x.y.z.vsix` from the [Releases](https://github.com/havv-workspaces/agentdeck/releases) page, then run:

```
code --install-extension agentdeck-x.y.z.vsix
```

Or in VS Code: Extensions, `...` menu, "Install from VSIX...". Restart VS Code, then open AgentDeck from the activity bar or run `AgentDeck: Open Panel`.

**Option 2: build from source** (Node 20 or later; `corepack` ships with Node). Run in the repository root; the `.vsix` is created there.

| OS | Command |
|---|---|
| Windows (PowerShell) | `corepack pnpm install --ignore-workspace; corepack pnpm package; code --install-extension (Get-ChildItem agentdeck-*.vsix).FullName` |
| macOS / Linux | `corepack pnpm install --ignore-workspace && corepack pnpm package && code --install-extension ./agentdeck-*.vsix` |

If several `.vsix` files are present, install the one you just built by name.

Building the `.vsix` also builds the drive scanner (`scan/`), which needs [Rust](https://rustup.rs) (stable). Without Rust, run `corepack pnpm build` and then `corepack pnpm exec vsce package --no-dependencies --allow-missing-repository`: the extension works the same, only the **Scan drive** button is unavailable.

## Commands

Run from the VS Code Command Palette.

| Command | Does |
|---|---|
| `AgentDeck: Open Panel` | open the UI as a panel |
| `AgentDeck: Refresh` | rescan now |
| `AgentDeck: Language / Ngôn ngữ` | choose vi / en / auto |
| `AgentDeck: Enable Auto-update` / `Disable Auto-update` | turn self-update on/off |
| `AgentDeck: Set GitHub Token` | store (or clear) a GitHub token for self-update |
| `AgentDeck: Check for Updates Now` | check for a new version now |

## Configuration

Search for `agentdeck` in VS Code Settings. Settings marked **machine** are read from user settings only: a workspace `.vscode/settings.json` cannot override them. This prevents a cloned repository from redirecting the update source, the `~/.claude` location or other file paths. They are also restricted in untrusted workspaces.

| Setting | Default | Scope | Notes |
|---|---|---|---|
| `agentdeck.language` | `auto` | any | `auto` / `vi` / `en` |
| `agentdeck.update.mode` | `off` | machine | `off` / `notify` / `auto` |
| `agentdeck.update.repo` | `havv-workspaces/agentdeck` | machine | GitHub Releases source |
| `agentdeck.update.intervalHours` | `24` | machine | check interval (minimum 1) |
| `agentdeck.claudeDir` | empty | machine | empty = `~/.claude` |
| `agentdeck.repos` | empty | machine | override the repo list used for cost grouping (empty = submodules in `.gitmodules`) |
| `agentdeck.capacityPath` | empty | machine | path of the `capacity.json` written by llm-bench |
| `agentdeck.contextWindows` | `{"default":1000000}` | any | per-model windows; a key matches when the model name contains it, e.g. `{"default":1000000,"haiku":200000}` |
| `agentdeck.contextThresholds` | `{"compact":70,"warn":85}` | any | recommendation thresholds (percent) |
| `agentdeck.pricing` | `{}` | any | USD per million tokens; only used when Claude Code reports `hasUnknownModelCost` |
| `agentdeck.idleWarning.enabled` | `true` | any | enable the idle-session warning |
| `agentdeck.idleWarning.idleMinutes` | `15` | any | idle time before a session counts as idle (1-1440) |
| `agentdeck.idleWarning.threshold` | `0` | any | context percent (1-100); `0` follows the session-handoff plugin's `remindAt` (plugin default 70) |
| `agentdeck.idleWarning.recentMinutes` | `60` | any | a handoff newer than this counts as recent |
| `agentdeck.idleWarning.cooldownMinutes` | `60` | any | minimum time between warnings for one session |
| `agentdeck.resourceWarning.enabled` | `true` | machine | enable the RAM and drive warnings |
| `agentdeck.resourceWarning.ramPercent` | `75` | machine | RAM used percent (1-100) from which to warn |
| `agentdeck.resourceWarning.diskPercent` | `75` | machine | percent used of a fixed drive (1-100) from which to warn |
| `agentdeck.resourceWarning.criticalPercent` | `90` | machine | from here the notification is an error; never lower than the two thresholds above |
| `agentdeck.resourceWarning.cooldownMinutes` | `30` | machine | minutes before the same warning shows again (it also returns after 5 more points) |
| `agentdeck.resourceWarning.excludeDrives` | `[]` | machine | drives not monitored, for example `["E:"]` |

The default 1,000,000-token context window is an assumption and is labelled as such in the UI. Idle warnings: at most one notification at a time; per session it repeats only after the cooldown and about 5 more percentage points of context; "Dismiss this session" lasts until the session ends.

## Resource monitor

- **What is watched:** RAM (every 10 s), every fixed drive (every 30 s) and, only while a view is open, the five heaviest processes by name (every 15 s). RAM at or above `ramPercent`, or a drive at or above `diskPercent`, raises a VS Code notification; from `criticalPercent` it is shown as an error. The thresholds, the cooldown and the excluded drives are on the Settings page ("Resource warnings").
- **Not nagging:** a resource warns once when it crosses its threshold and again only after 5 more points or the cooldown; it is forgotten only after it falls 5 points below the threshold (so 74/76% oscillation warns once). The **Ignore** button silences it until it drops. The "already warned" state lives in a file in the extension's global storage, so several VS Code windows show one notification, not one each.
- **Scan drive:** the button next to a drive runs `agentdeck-scan`, a small Rust program bundled in the `.vsix` (Windows x64 only). It lists the largest folders; click a folder to scan it, click a breadcrumb to go back up, **Show in file manager** reveals one. It runs only when you press the button, at lowered CPU and I/O priority, and reads file metadata only: it never opens, changes or deletes a file. Symlinks, junctions and mount points are not entered, and files that exist only in the cloud are not counted. Sizes are file lengths and hardlinks are counted once per name, so a scan of `C:\` can add up to more than the space used on the drive; both numbers are shown. Results stay in memory.
- **Heaviest processes:** names and memory only, never command lines. Memory shared between processes with the same name may be counted twice, so the list is an estimate. RAM warnings use the system's own figure, not this list.

## Privacy

- Everything is read locally; there is no telemetry. The network is used only for self-update, and only if you turn it on. Update requests carry an `Authorization` header and a generic `User-Agent`, never session data.
- It reads numeric and status fields only: `message.usage`, `cost-state` records, `cwd`, timestamps and statuses from `~/.claude/projects/*/*.jsonl`, `sessions/*.json` and `subagents/*.meta.json`. It does not read conversation content, and it never reads `ide/*.lock` (they contain an auth token).
- Session names and titles (a name you set, or the latest `ai-title`) are shown locally in the webview and in the idle-warning notification. They are never logged or sent anywhere.
- The handoff check reads only file names and modification times in the handoff folder, never their content.
- The resource monitor reads RAM, drive space and process names with their memory; it never reads process command lines. The drive scan reads file metadata (names and sizes) only, and its results are kept in memory, never written to disk or logged.

## Self-update (off by default)

`agentdeck.update.mode`:

- `off` (default): no network access.
- `notify`: asks before installing.
- `auto`: downloads, checks size and SHA-256, and installs through VS Code; you press Reload.

Source: the GitHub Releases of `agentdeck.update.repo`, checked at startup and every `agentdeck.update.intervalHours`. It only ever moves to a newer version, and it does not run while the extension is under development.

- **Fail-closed on checksums:** a release without a SHA-256 checksum (the asset `digest` field, or a `.sha256` / `SHA256SUMS` asset) is refused, and a checksum mismatch discards the download.
- **GitHub token:** the current version always needs a token before it checks for updates. Store it with `AgentDeck: Set GitHub Token` (kept in VS Code SecretStorage, never passed through the webview; leave empty to clear) or set the `GITHUB_TOKEN` environment variable before starting VS Code. Without a token nothing is requested. The extension does not run `gh` and does not read credential files. Token-less checks are possible now that the repository is public, but are not implemented.

Releases: `.github/workflows/version-bump.yml` bumps the patch version on `dev` once per release cycle, and `.github/workflows/release.yml` publishes a Release (with the `.vsix` and a SHA-256 file) daily at 02:17 UTC when the version on `main` has no tag yet. Pushing a `vX.Y.Z` tag also releases it.

## Security notes

- Untrusted workspaces are supported in a limited mode: `agentdeck.update.*`, `claudeDir`, `capacityPath`, `repos` and `resourceWarning.*` are restricted there (see [Configuration](#configuration)).
- Virtual workspaces are supported in a limited mode.
- The GitHub token lives only in SecretStorage or the process environment; it is not written to settings or logs.
- Self-update verifies a SHA-256 checksum before installing and is off unless you enable it.

## Session-handoff integration

The Settings page can edit the config file of the `session-handoff` Claude Code plugin ([session-handoff](https://github.com/havv-workspaces/session-handoff)); this is the plugin's file, not VS Code settings. It also reads `~/.claude/plugins/installed_plugins.json` only to learn whether the plugin is installed and its version.

- Write targets: User = `~/.claude/session-handoff.json` (or `$CLAUDE_CONFIG_DIR/session-handoff.json`), Workspace = `<first workspace folder>/.claude/session-handoff.json`, or a known submodule. The target path is shown on the page.
- **User-only keys:** `mode`, `remindAt`, `autoAt`, `contextWindow`, `continue`, `continueMode`, `maxChain` and `gitnexusIndex` are honoured only from `~/.claude/session-handoff.json` (plugin 0.2.1 and later). A project config cannot set them: the Settings page hides them for Workspace/Submodule targets, and a project file that contains them is flagged as ignored by the plugin.
- `handoffDir` in a project file must be a relative path inside the repo. In the user file, sensitive locations are refused (`~/.claude/{commands,skills,agents,hooks,plugins}`, `settings*.json`, `~/.ssh`, `~/.config`, `~/.aws`, `~/.gnupg`), as are system directories.
- Saving validates against the plugin's rules, keeps unknown keys, writes atomically and writes only keys already present or different from the default. Unlike the plugin, which silently falls back to defaults, the Settings page rejects invalid values with a per-field error.

## Not yet verified

- The `~/.claude` file formats are undocumented: unknown record types are skipped. Only `busy` has been seen as a session `status` value; other running names (working, running, thinking...) are guesses and unknown values are treated as not busy.
- The default 1,000,000-token window, the 70/85 thresholds and the idle rule are hand-picked defaults, not verified per model.
- The effective plugin config order for the idle warning (user, then repo root `.claude`, then submodule `.claude`) mirrors the plugin's rules but was not compared against a real Claude Code run.
- Self-update has not been confirmed end to end against a real Release (`installFromVSIX`, asset download through GitHub redirects, the asset `digest` field).
- The Settings page, the folder picker and Global settings writes were tested with mocks and Chromium, not everywhere in a real VS Code.
- Resource monitor: the notifications, the one-notification-for-all-windows rule and the Settings card were covered by unit tests, mocks and a Chromium stub of the webview, not by a real VS Code window. The cost of the monitor with no view open has not been measured. The drive list uses PowerShell `Get-CimInstance` and the process list uses `tasklist`; non-English number formats were tested with fixtures only.
- Drive scan: one real run on a Windows system drive (about 1.07 million files in 44 s at lowered priority). It ships for Windows x64 only; the crate tests also run on Linux in CI but no Linux or macOS binary is built. The new CI and release jobs for it have not run on GitHub yet.
- Tested on Windows only; macOS and Linux should work (home paths are per OS) but are unverified. GPU is not measured (shown as n/a).

## Development

```
corepack pnpm install --ignore-workspace
corepack pnpm typecheck
corepack pnpm test           # vitest run
cargo test --manifest-path scan/Cargo.toml   # the drive scanner (Rust)
corepack pnpm package        # build + scanner + agentdeck-<version>.vsix
```

`scan/` is the Rust crate `agentdeck-scan`; the tests that run the real binary are skipped when it is not built, unless `AGENTDECK_REQUIRE_SCAN=1`.

Layout: `src/extension/` (extension host: reads `~/.claude`, watches files, hardware, updater, idle warning), `src/i18n/` (all strings, vi + en), `webview/` (React + Vite UI), `test/` (fake fixtures only). Design notes: [docs/design.md](docs/design.md).

## License

[MIT](LICENSE), copyright 2026 Vu Van Ha.

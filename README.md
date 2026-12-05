# agentdeck

[Tiếng Việt](README.vi.md) · MIT licensed · version 0.1.x (early, personal-scale project)

A VS Code extension that shows how you use [Claude Code](https://claude.com/claude-code): tokens and cost per repo/submodule, running sessions (name, context %, a compact/clear recommendation, idle-session warning), subagent progress, and machine RAM/CPU. It has a built-in Settings page, a bilingual (Vietnamese/English) UI, and optional self-update from GitHub Releases.

> Not affiliated with or endorsed by Anthropic. Status: early (0.1.x), tested on Windows only. See [Not yet verified](#not-yet-verified). Design notes: [docs/design.md](docs/design.md).

## What it does

- **Usage per repo:** tokens and cost grouped by repo/submodule (the `cwd` of each transcript line is matched to submodule paths from `.gitmodules`, longest prefix wins).
- **Sessions:** each running session is a card with title, model, status (busy/waiting), a context bar with 70%/85% marks and a short recommendation (OK / consider `/compact` / strong warning). Closed sessions can be shown on demand.
- **Idle-session warning:** a local VS Code notification when a live session is at a high context level, has been idle for a while and has no recent handoff (see [session-handoff](https://github.com/havv-workspaces/session-handoff)). No network, no usage cost, never runs `claude`.
- **Subagents and hardware:** subagent progress, machine RAM/CPU, and an optional capacity block read from a `capacity.json` written by [llm-bench](https://github.com/havv-workspaces/llm-bench).
- **Settings page** (gear button): language, update mode, context windows and thresholds, idle-warning options, and an editor for the session-handoff plugin's own config file. Plugin 0.2.1 rules apply: `mode`, `remindAt`, `autoAt`, `contextWindow`, `continue`, `continueMode`, `maxChain` and `gitnexusIndex` are only effective in the User scope (hidden with a note in Workspace/Submodule); a project `handoffDir` must be relative inside the repo; sensitive user `handoffDir` locations are refused.
- **Bilingual UI:** Vietnamese and English (`agentdeck.language`: `auto` / `vi` / `en`, switchable from the header).

## Privacy

- Everything is read locally; there is no telemetry. The network is used only for self-update, and only if you turn it on.
- It reads numeric fields only: `message.usage`, `cost-state`, `cwd`, timestamps and statuses from `~/.claude/projects/*/*.jsonl`, `sessions/*.json` and `subagents/*.meta.json`. Session names/titles are shown locally in the webview and are never logged or sent anywhere.
- It does not read conversation content, and it never reads `ide/*.lock` (they contain an auth token).

## Install

Requires VS Code >= 1.90 and the `code` command on your PATH.

**Option 1: release (`.vsix`).** Download `agentdeck-x.y.z.vsix` from the [Releases](https://github.com/havv-workspaces/agentdeck/releases) page, then:

```
code --install-extension agentdeck-x.y.z.vsix
```

or in VS Code: Extensions → `...` → "Install from VSIX...". Restart VS Code, then open AgentDeck from the activity bar or run `AgentDeck: Open Panel`.

**Option 2: build from source** (Node >= 20; `corepack` ships with Node):

| OS | Command |
|---|---|
| Windows (PowerShell) | `corepack pnpm install --ignore-workspace; corepack pnpm package; code --install-extension (Get-ChildItem agentdeck-*.vsix).FullName` |
| macOS / Linux | `corepack pnpm install --ignore-workspace && corepack pnpm package && code --install-extension ./agentdeck-*.vsix` |

## Commands (Command Palette)

| Command | Does |
|---|---|
| `AgentDeck: Open Panel` | open the UI as a panel |
| `AgentDeck: Refresh` | rescan now |
| `AgentDeck: Language / Ngôn ngữ` | choose vi / en / auto |
| `AgentDeck: Enable Auto-update` / `Disable Auto-update` | turn self-update on/off |
| `AgentDeck: Set GitHub Token` | store (or clear) a GitHub token for self-update |
| `AgentDeck: Check for Updates Now` | check for a new version now |

## Context recommendation

Every session with usage data shows a context bar and a one-line recommendation: fine, suggest `/compact` from 70%, strong warning from 85% (configurable via `agentdeck.contextThresholds`). The default context window is 1,000,000 tokens and is marked as an assumption; for models with a different window set `agentdeck.contextWindows`, for example `{"default":1000000,"haiku":200000}` (matched when the model name contains the key).

## Idle-session warning settings

`agentdeck.idleWarning.enabled` (true), `.idleMinutes` (15), `.threshold` (0 = follow the session-handoff plugin's `remindAt`, default 70), `.recentMinutes` (60), `.cooldownMinutes` (60). At most one notification at a time; per session it repeats only after the cooldown and about 5 more percentage points of context; "Dismiss this session" lasts until the session ends. The handoff check reads only file names and modification times in the handoff folder, never the content.

## Self-update (off by default)

`agentdeck.update.mode`: `off` (default, no network) / `notify` (asks before installing) / `auto` (downloads, checks size and SHA-256, installs through VS Code; you press Reload). Source: the GitHub Releases of `agentdeck.update.repo` (default `havv-workspaces/agentdeck`), checked at startup and every `agentdeck.update.intervalHours` (24). It only ever moves to a newer version. A release without a SHA-256 checksum (asset `digest` or `.sha256` file) is refused. The update, `claudeDir`, `capacityPath` and `repos` settings are machine-scoped: only user settings count, a workspace `.vscode/settings.json` cannot change them, and they are restricted in untrusted workspaces.

**Current limitation:** this version always asks for a GitHub token before checking (store it with `AgentDeck: Set GitHub Token` or via the `GITHUB_TOKEN` environment variable; it is kept in VS Code SecretStorage and never goes through the webview). The repository is public now, so token-less checks are possible but are not implemented yet. Without a token nothing is requested. The extension does not run `gh` and does not read credential files.

## Settings

| Setting | Default | Notes |
|---|---|---|
| `agentdeck.language` | `auto` | `auto` / `vi` / `en` |
| `agentdeck.update.mode` | `off` | `off` / `notify` / `auto` |
| `agentdeck.update.repo` | `havv-workspaces/agentdeck` | Releases source |
| `agentdeck.update.intervalHours` | `24` | check interval |
| `agentdeck.contextWindows` | `{"default":1000000}` | per-model windows (key contained in the model name) |
| `agentdeck.contextThresholds` | `{"compact":70,"warn":85}` | recommendation thresholds |
| `agentdeck.idleWarning.*` | see above | idle-session warning |
| `agentdeck.capacityPath` | empty | path of the `capacity.json` written by llm-bench |
| `agentdeck.repos` | empty | override the repo list used for cost grouping (empty = submodules in `.gitmodules`) |
| `agentdeck.pricing` | `{}` | USD per million tokens, only used when Claude Code reports `hasUnknownModelCost` |
| `agentdeck.claudeDir` | empty | empty = `~/.claude` |

## Not yet verified

- The `~/.claude` file formats are undocumented: unknown record types are skipped. Only `busy` has been seen as a `status` value; other running names (working, running, thinking...) are guesses and unknown values are treated as not busy.
- The default 1,000,000-token window, the 70/85 thresholds and the idle rule are hand-picked defaults, not verified per model.
- The effective plugin config order for the idle warning (user < repo root `.claude` < submodule `.claude`) mirrors the plugin's rules but was not compared against a real Claude Code run.
- Self-update has not been confirmed end to end against a real Release (`installFromVSIX`, asset download through GitHub redirects, the asset `digest` field).
- The Settings page, the folder picker and Global settings writes were tested with mocks and Chromium, not everywhere in a real VS Code.
- Tested on Windows only; macOS/Linux should work (home paths are per OS) but are unverified. GPU is not measured (shown as n/a).

## Development

```
corepack pnpm install --ignore-workspace
corepack pnpm typecheck && corepack pnpm test
corepack pnpm package        # build + agentdeck-<version>.vsix
```

Layout: `src/extension/` (extension host: reads `~/.claude`, watches files, hardware, updater, idle warning), `src/i18n/` (all strings, vi + en), `webview/` (React + Vite UI), `test/` (fake fixtures only).

Releases: `.github/workflows/version-bump.yml` bumps the patch version on `dev` once per release cycle, and `.github/workflows/release.yml` publishes a Release (with the `.vsix` and a SHA-256 file) once a day when the version on `main` has no tag yet. Pushing a `vX.Y.Z` tag also releases it.

## License

[MIT](LICENSE) © 2026 Vu Van Ha

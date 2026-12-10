# CLI Reference

**English** · [Tiếng Việt](../vi/reference/cli.md) · [Docs Home](../index.md)

The unified `custgrav` binary lives at `packages/cli/bin.mjs` (registered under `"bin": { "custgrav": "packages/cli/bin.mjs" }` in root `package.json`). Install globally via `npm i -g custgrav`, invoke via `npx custgrav`, or link from a source checkout via `npm link --ignore-scripts`.

## Usage

```bash
custgrav                       # Open interactive numbered menu in a terminal (help in non-TTY)
custgrav up [options]          # One-command host apply, proxy reload & doctor (plus build check in source)
custgrav <command> [args...]
# or without global install / npm link:
npx custgrav <command> [args...]
node packages/cli/bin.mjs <command> [args...]
```

Global options (every subcommand also accepts `-h` / `--help` and exits with code `0`):

- `-h`, `--help` — Show command usage summary
- `-v`, `--version` — Print CLI version (`2.0.0`, read from package metadata)

## Command Hierarchy

| Command | Script (`packages/cli/`) | Summary & Flags |
| --- | --- | --- |
| `custgrav up [args...]` / `custgrav apply [args...]` | `commands/up.mjs` | Auto-detect Desktop/IDE/Zero-Patch host, rebuild stale dist (source checkouts only; `--build` fails with `PREBUILT_PACKAGE` inside npm installs), apply config, launch Desktop/IDE (`--launch`), open browser UI (`--open`, incl. Zero-Patch), restart proxy, and run `doctor`. Flags: `--mode <auto\|ide\|desktop\|zero-patch>`, `--build`, `--no-build`, `--no-restart`, `--no-doctor`, `--launch`, `--open`, `--show-token`, `--dry-run`, `--json`, `--resources`, `--settings`, `--executable`, `--data-dir`, `--port`, `--settings-only`, `--allow-unverified-commit`, `--patch-language-server`, `--model-url`, `--no-model-url`, `--help`. |
| `custgrav` (TTY) / `custgrav menu [args...]` | `commands/menu.mjs` | Launch interactive numbered quick-action menu (`1` up/reload, `2` launch, `3` web UI, `4` assign Orchestrator/Executor roles, `5` doctor, `6` CLI help). Flags: `--port <n>`, `--data-dir <path>`, `--help`. |
| `custgrav host [args...]` | `commands/host.mjs` | Patch, check, or restore desktop `app.asar`. Flags: `--check`, `--restore`, `--resources <path>`, `--patch-language-server`, `--help`. |
| `custgrav host update <check\|prepare> --resources <path>` | `patcher/update-preflight.mjs` | **Windows-only** preflight check/prepare before a vendor update (`PROCESS_CHECK_UNAVAILABLE` on macOS/Linux). **`--resources <path>` is required.** Flags: `--resources <path>`, `--settings <path>`, `--data-dir <path>`, `--json`, `--help`. |
| `custgrav host clone-mac [args...]` | `patcher/macos-clone.mjs` | Clone, patch, and ad-hoc re-sign a macOS `.app` bundle without altering the original. Flags: `--source <app>`, `--target <app>`, `--help`. |
| `custgrav ide <check\|apply\|restore\|status\|launch>` | `commands/ide.mjs` | Manage standalone IDE host endpoint settings & launcher env (`CLOUD_CODE_URL`, `AICODE_ENDPOINT_URL`). Flags: `--resources`, `--executable`, `--settings`, `--settings-only`, `--data-dir`, `--proxy-url`, `--port`, `--allow-unverified-commit`, `--help`. |
| `custgrav ide mcp <apply\|status\|restore>` | `commands/ide-mcp.mjs` | Register, inspect, or remove the delegation stdio MCP server (`packages/cli/mcp/delegation.mjs`) under key **`"custom-models"`** in IDE `mcp_config.json`. Flags: `--config <path>`, `--data-dir <path>`, `--help`. |
| `custgrav zero-patch <detect\|status\|sync-ide\|launch\|install\|uninstall>` | `commands/zero-patch.mjs` | Opt-in zero-patch IDE fallback without modifying IDE binary/JS files (`status` is fail-closed; omits raw `#token=` unless `--show-token`). Flags: `--settings`, `--executable`, `--data-dir`, `--port`, `--model-url`, `--no-model-url`, `--show-token`, `--dry-run`, `--json`, `--keep-proxy`, `--help`. |
| `custgrav proxy <start\|stop\|restart\|status\|run>` | `commands/proxy.mjs` | Start (background), stop, restart, inspect, or run (foreground `run`) the standalone loopback proxy (omits raw `#token=` by default). Flags: `--port <n>`, `--data-dir <path>`, `--open`, `--model-url`, `--show-token`, `--help`. |
| `custgrav hub <setup\|start\|serve\|stop\|status\|health\|config\|logs>` | `commands/hub.mjs` | Manage the centralized `@custgrav/hub` router and Web Console (bare `custgrav hub` prints help and exits). Subcommands: `setup [--non-interactive]`, `start [--foreground]`, `serve`, `stop`, `status`, `health`, `config [get KEY \| set KEY VALUE]`, `logs [list]`, `--help`. |
| `custgrav models <list\|detect-local\|add\|test-tools\|roles> [args...]` | `commands/models.mjs` | List, detect, add, probe tools (`test-tools` requires `--name` or `--provider` + `--model`), or manage roles (`roles show\|set\|reset\|model`). General flags: `--json`, `--add`, `--name`, `--display-name`, `--provider`, `--api-format`, `--auth-mode`, `--api-url`, `--model`, `--api-key-env`, `--reasoning-effort`, `--native-roles`, `--stream`, `--no-round-trip`, `--data-dir`, `--help`. **`models roles set` flags (14):** `--fallback`, `--mode`, `--placement`, `--filter-catalog`, `--role-id-mode`, `--native-orchestrators`, `--native-executors`, `--pinned-orchestrators`, `--pinned-executors`, `--exclude-orchestrators`, `--exclude-executors`, `--swarm-default-worker <name\|none\|off\|default>`, `--include-swarm-suggested <true\|false>`, `--swarm-models <names\|all\|none\|off\|default>` (exact saved `model.name` CSV up to `64` items, `all`, or `none`/`off`/`default`/empty to clear; rejects contradictory pairs with `--include-swarm-suggested`). |
| `custgrav doctor [args...]` | `commands/doctor.mjs` | Read-only diagnostics on build manifest, config, Orchestrator/Mendel state, and endpoints. Flags: `--json`, `--resources`, `--models`, `--proxy-url`, `--gateway-url`, `--help`. |
| `custgrav workers-ai <wizard\|existing\|create\|verify-only> [args...]` | `commands/workers-ai.mjs` | Provision, verify, create, or rotate Cloudflare Workers AI credentials and models (defaults to `wizard` when called with no args). Flags: `--account-id`, `--token-file`, `--bootstrap-file`, `--select`, `--rotate`, `--expires-in-days`, `--expires-on`, `--data-dir`, `--help`. |
| `custgrav mcp telemetry [args...]` | `mcp/telemetry.mjs` | Launch read-only telemetry stdio MCP server (`byom_status`, `byom_stats`, `byom_routes`). Flags: `--data-dir <path>`, `--proxy-port <n>`. |
| `custgrav mcp delegation [args...]` | `mcp/delegation.mjs` | Launch text-only model delegation stdio MCP server (`list_custom_models`, `delegate_to_model`). Flags: `--data-dir <path>`. |

> **Security note on `--show-token`:** By default, `custgrav proxy`, `custgrav zero-patch`, and `custgrav up` redact raw `/_addon/#token=<64-hex>` fragments from CLI stdout and `--json` reports. Pass `--show-token` only when you intentionally need the tokenized URL printed.

## Root `npm` Script Aliases

| `npm run <script>` | Action |
| --- | --- |
| `kernel:build` | Compile `@custgrav/kernel` (ESM + CJS) |
| `runtime:build` | Compile `@custgrav/runtime`, sync vendored kernel, bundle `overlay.js`, emit deterministic `build-info.js` & `manifest.json` |
| `build` | Run `kernel:build` then `runtime:build` |
| `dev` | Watch & rebuild `packages/runtime/dist/overlay.js` |
| `hub:build` | Build `@custgrav/kernel`, compile `@custgrav/hub`, and vendor ESM kernel (`sync-hub-kernel.mjs`) |
| `hub` | Run `custgrav hub` (pass subcommand after `--`, e.g. `npm run hub -- start --foreground`) |
| `gateway:install` | Compatibility alias running `npm install --ignore-scripts` |
| `gateway:build` | Compatibility alias running `npm run hub:build` |
| `gateway:test` | Compatibility alias running `npm run hub:test` |
| `gateway` | Compatibility alias running `custgrav hub` (pass subcommand after `--`) |
| `prepublishOnly` | Run `npm run build && npm run hub:build` prior to npm publish |
| `test` / `test:watch` | Run Vitest suites across `@custgrav/kernel` and `@custgrav/runtime` |
| `hub:test` | Run isolated `@custgrav/hub` test suite (`run-hub.ts`) |
| `test:integration` | Run end-to-end proxy -> hub -> upstream smoke check |
| `lint` / `lint:fix` | Run ESLint across workspace TypeScript files (`packages/{kernel,runtime}`) |
| `format` / `format:check` | Run Prettier across `packages/*/src/**/*.ts` |
| `clean` | Remove compiled `packages/kernel/dist` and `packages/hub/dist` directories |
| `doctor` / `doctor:repair` | Run `custgrav doctor` / `custgrav host` |
| `patch:check` / `patch:restore` | Run `custgrav host --check` / `custgrav host --restore` |
| `mac:clone` | Run `custgrav host clone-mac` |
| `update:check` / `update:prepare` | Run `custgrav host update check` / `prepare` (pass `-- --resources <path>`; Windows-only) |
| `ide:check` / `ide:apply` / `ide:restore` / `ide:status` / `ide:launch` / `ide:mcp` | Thin aliases to `custgrav ide ...` |
| `up` / `apply` | Run `custgrav up` (one-command build check, apply, proxy restart & doctor) |
| `menu` | Open interactive numbered quick-action menu (`custgrav menu`) |
| `proxy:start` / `proxy:stop` / `proxy:restart` / `proxy:status` | Thin aliases to `custgrav proxy ...` |
| `models:cli` | Run `custgrav models <subcommand>` (for example `npm run models:cli -- list`) |
| `workers-ai:setup` | Run `custgrav workers-ai` |
| `telemetry:mcp` / `model:mcp` | Run `custgrav mcp telemetry` / `custgrav mcp delegation` |

## Exit Codes

- `0` — Command succeeded (including `-h` / `--help`, or diagnostics returned healthy status)
- `1` — Invalid command/flags, failed verification, or fatal runtime error

## Related Documentation

- [Desktop Host Setup](../start/desktop-host.md)
- [IDE Host Setup](../start/ide-host.md)
- [MCP Tools](mcp-tools.md)

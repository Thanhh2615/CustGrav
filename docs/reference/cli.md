# CLI Reference

**English** · [Tiếng Việt](../vi/reference/cli.md) · [Docs Home](../index.md)

The unified `custgrav` binary lives at `packages/cli/bin.mjs` (registered under `"bin": { "custgrav": "packages/cli/bin.mjs" }` in root `package.json`).

## Usage

```bash
custgrav <command> [args...]
# or without npm link:
node packages/cli/bin.mjs <command> [args...]
```

Global options:

- `-h`, `--help` — Show command usage summary
- `-v`, `--version` — Print CLI version (`2.0.0`)

## Command Hierarchy

| Command | Script (`packages/cli/`) | Summary & Common Flags |
| --- | --- | --- |
| `custgrav host [args...]` | `commands/host.mjs` | Patch, check, or restore desktop `app.asar`. Flags: `--check`, `--restore`, `--resources <path>`, `--patch-language-server`, `--help`. |
| `custgrav host update <check\|prepare>` | `patcher/update-preflight.mjs` | Inspect or prepare a desktop/IDE host update safely. Flags: `--resources <path>`, `--settings <path>`, `--data-dir <path>`, `--json`. |
| `custgrav host clone-mac [args...]` | `patcher/macos-clone.mjs` | Clone and patch a macOS `.app` bundle without altering the original. Flags: `--source`, `--target`, `--force`, `--sign`, `--deep`, `--entitlements`, `--timestamp`, `--verify`, `--strict`, `--xml`, `--help`. |
| `custgrav ide <check\|apply\|restore\|status\|launch>` | `commands/ide.mjs` | Manage standalone IDE host endpoint settings. Flags: `--app`, `--resources`, `--executable`, `--settings`, `--settings-only`, `--user-data-dir`, `--data-dir`, `--proxy-url`, `--port`, `--hub`, `--cloud`, `--csrf`, `--subclient`, `--allow-unverified-commit`. |
| `custgrav ide mcp [args...]` | `commands/ide-mcp.mjs` | Register or remove the `custgrav-delegation` stdio MCP server in the IDE. Flags: `--config`, `--data-dir`. |
| `custgrav proxy <start\|stop\|status>` | `commands/proxy.mjs` | Start, stop, or inspect the standalone loopback proxy. Flags: `--port <n>`, `--data-dir <path>`, `--open`. |
| `custgrav hub [args...]` | `commands/hub.mjs` | Start or manage the centralized `@custgrav/hub` router and Web Console. |
| `custgrav models [args...]` | `commands/models.mjs` | List, add, or probe custom models. Flags: `--json`, `--add`, `--name`, `--display-name`, `--provider`, `--api-format`, `--api-url`, `--model`, `--api-key`, `--api-key-env`, `--reasoning-effort`, `--stream`, `--no-round-trip`, `--data-dir`. |
| `custgrav doctor [--json]` | `commands/doctor.mjs` | Read-only diagnostics on build manifest, config, and endpoints. Flags: `--json`, `--resources`, `--models`, `--proxy-url`, `--gateway-url`, `--patch-language-server`. |
| `custgrav workers-ai [args...]` | `commands/workers-ai.mjs` | Provision or rotate Cloudflare Workers AI credentials and models. Flags: `--account-id`, `--token-file`, `--bootstrap-file`, `--select`, `--rotate`, `--expires-in-days`, `--expires-on`, `--data-dir`, `--help`. |
| `custgrav mcp telemetry` | `mcp/telemetry.mjs` | Launch read-only telemetry stdio MCP server (`byom_status`, `byom_stats`, `byom_routes`). |
| `custgrav mcp delegation` | `mcp/delegation.mjs` | Launch text-only model delegation stdio MCP server (`list_custom_models`, `delegate_to_model`). |

## Root `npm` Script Aliases

| `npm run <script>` | Action |
| --- | --- |
| `kernel:build` | Compile `@custgrav/kernel` (ESM + CJS) |
| `runtime:build` | Compile `@custgrav/runtime`, sync vendored kernel, bundle `overlay.js`, write `manifest.json` |
| `build` | Run `kernel:build` then `runtime:build` |
| `dev` | Watch & rebuild `packages/runtime/dist/overlay.js` |
| `hub:build` | Build `@custgrav/kernel` then `@custgrav/hub` |
| `hub` | Run `custgrav hub` |
| `test` / `test:watch` | Run Vitest suites across `@custgrav/kernel` and `@custgrav/runtime` |
| `hub:test` | Run isolated `@custgrav/hub` test suite (`run-hub.ts`) |
| `test:integration` | Run end-to-end proxy -> hub -> upstream smoke check |
| `lint` / `lint:fix` | Run ESLint across workspace TypeScript files |
| `format` / `format:check` | Run Prettier across workspace source files |
| `clean` | Clean TypeScript build cache (`tsc --build --clean`) |
| `doctor` / `doctor:repair` | Run `custgrav doctor` / `custgrav host` |
| `patch:check` / `patch:restore` | Run `custgrav host --check` / `custgrav host --restore` |
| `mac:clone` | Run `custgrav host clone-mac` |
| `update:check` / `update:prepare` | Run `custgrav host update check` / `prepare` |
| `ide:check` / `ide:apply` / `ide:restore` / `ide:status` / `ide:launch` / `ide:mcp` | Thin aliases to `custgrav ide ...` |
| `proxy:start` / `proxy:stop` / `proxy:status` | Thin aliases to `custgrav proxy ...` |
| `models:cli` | Run `custgrav models` |
| `workers-ai:setup` | Run `custgrav workers-ai` |
| `telemetry:mcp` / `model:mcp` | Run `custgrav mcp telemetry` / `custgrav mcp delegation` |

## Exit Codes

- `0` — Command succeeded (or diagnostics returned healthy status)
- `1` — Invalid command/flags, failed verification, or fatal runtime error

## Related Documentation

- [Desktop Host Setup](../start/desktop-host.md)
- [IDE Host Setup](../start/ide-host.md)
- [MCP Tools](mcp-tools.md)

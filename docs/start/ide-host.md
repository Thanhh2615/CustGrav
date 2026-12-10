# IDE Host Setup

**English** · [Tiếng Việt](../vi/start/ide-host.md) · [Docs Home](../index.md)

Use **Standalone IDE Mode** when running an Antigravity IDE / VS Code-based host without patching an Electron `app.asar` archive. In this mode, CustGrav starts a dedicated loopback proxy (`127.0.0.1`), updates `jetski.cloudCodeUrl`, and injects `CLOUD_CODE_URL` + `AICODE_ENDPOINT_URL` (supporting Cloud Code and AICode Mendel routing) cleanly.

## Fast Path (One Command)

Once `custgrav` is installed (`npm i -g custgrav`) or linked from source (`npm link --ignore-scripts`), apply or reload everything in one step:

```bash
custgrav up
# Also launch Antigravity IDE immediately:
custgrav up --launch
# Open the browser Model Manager UI:
custgrav proxy restart --open
```

The sections below document the individual subcommands when you need fine-grained control.

## 1. Check IDE Host Discovery

Run a read-only probe first:

```bash
custgrav ide check
```

Optional overrides:

- `--resources <path>` — target IDE installation directory
- `--settings <path>` — explicit IDE `settings.json` file
- `--executable <path>` — explicit Antigravity IDE executable path (for `ide launch`)
- `--data-dir <path>` — custom proxy data/configuration directory
- `--proxy-url <url>` / `--port <number>` — target loopback proxy address
- `--settings-only` — write `jetski.cloudCodeUrl` without injecting hub launcher environment variables
- `--allow-unverified-commit` — opt in to unrecognized IDE build commits when matching a supported launcher layout

## 2. Start or Restart the Standalone Loopback Proxy

Start or reload the background proxy and optionally open the browser-based management UI:

```bash
custgrav proxy start
custgrav proxy restart --open
```

Check running status or stop it at any time:

```bash
custgrav proxy status
custgrav proxy stop
```

> **Token redaction (`--show-token`):** To prevent leaking persistent bearer tokens into terminal logs or CI output, `custgrav proxy`, `custgrav zero-patch`, and `custgrav up` omit the raw `/_addon/#token=<64-hex>` URL fragment from stdout and `--json` by default. Use `--open` to launch the browser directly, or pass `--show-token` only when you explicitly need the tokenized management URL printed.

Browser management sessions store their loopback token under `sessionStorage["custgrav-session-token"]` with strict origin and CSRF checks. Inside **Settings → Models & Usage**, you have the same inline **Orchestrator** / **Executor** / **Swarm** row toggles, **Swarm** badge pill, 4-tab **Roles & Swarm** modal (**Models**, **Swarm**, **Advanced**, **Preview**), and **Restart** button to reload the proxy runtime and model catalog in place.

## 3. Apply IDE Endpoint Configuration

Write the proxy endpoint routing to the IDE configuration (use `--settings-only` to limit changes strictly to `settings.json`, excluding hub launcher environment variables):

```bash
custgrav ide apply
```

Verify active configuration and launch:

```bash
custgrav ide status
custgrav ide launch
```

## Zero-Patch Fallback Mode (Opt-In)

If an IDE build rejects launcher edits (or you prefer zero modifications to IDE binaries/JS files), opt into Zero-Patch mode (requires restoring `custgrav ide restore` first if primary IDE mode was active):

```bash
custgrav zero-patch detect
custgrav zero-patch install
custgrav zero-patch launch
custgrav zero-patch status
custgrav zero-patch uninstall
# Or apply + open browser UI in one command:
custgrav up --mode zero-patch --open
```

Zero-Patch mode pairs `jetski.cloudCodeUrl` in `settings.json` with clean launch environment overrides (`CLOUD_CODE_URL`, `GOOGLE_GEMINI_BASE_URL`, `AICODE_ENDPOINT_URL`, and `GEMINI_API_KEY`, which defaults to `custgrav-zero-patch-local` when unset) and advertises `gemini-api://` model URLs via `--model-url`. Pass `--show-token` only if you want the tokenized management URL included in CLI output.

## 4. Optional: Register Delegation MCP Server

If you want the IDE to call saved custom models as independent **text-only** helper tasks via stdio MCP:

```bash
custgrav ide mcp apply
custgrav ide mcp status
custgrav ide mcp restore
```

This registers `packages/cli/mcp/delegation.mjs` under the `"custom-models"` key in the IDE MCP configuration (`~/.gemini/config/mcp_config.json`). See [MCP Tools](../reference/mcp-tools.md) for the exact tool contract and payload limits (`65,536` UTF-8 bytes, `120s` timeout, no child file/terminal/tool access).

## 5. Manage Models & Roles from the Terminal

You can inspect models, assign Orchestrator/Executor roles interactively via `custgrav` (option `4`), or configure roles and Swarm defaults directly from the terminal (custom Swarm suggestions are merge-only when the upstream host supplies `native-swarm-suggested-models` and leave explicit `/swarm` `args.model` selectors untouched):

```bash
custgrav models list --json
custgrav models add --name "my-model" --provider openai --model gpt-4o --api-key-env OPENAI_API_KEY
custgrav models roles show
custgrav models roles model models/my-model orchestrator,executor
custgrav models roles set --swarm-models models/my-model --swarm-default-worker my-model
```

## 6. Restore Original IDE Settings

Revert the IDE configuration back to its pre-CustGrav backup:

```bash
custgrav ide restore
```

## Related Documentation

- [CLI Reference](../reference/cli.md)
- [MCP Tools](../reference/mcp-tools.md)
- [Remote & Centralized Hub](remote-hub.md)

# IDE Host Setup

**English** · [Tiếng Việt](../vi/start/ide-host.md) · [Docs Home](../index.md)

Use **Standalone IDE Mode** when running an Antigravity IDE / VS Code-based host without patching an Electron `app.asar` archive. In this mode, CustGrav starts a dedicated loopback proxy (`127.0.0.1`) and updates the IDE endpoint configuration cleanly.

## 1. Check IDE Host Discovery

Run a read-only probe first:

```bash
node packages/cli/bin.mjs ide check
```

Optional path overrides:

- `--app <path>` or `--resources <path>` — target IDE installation directory
- `--settings <path>` — explicit IDE `settings.json` file
- `--user-data-dir <path>` — custom IDE user data directory
- `--data-dir <path>` — custom CustGrav state directory (or set `CUSTGRAV_STATE_DIR`)
- `--proxy-url <url>` / `--port <number>` — target loopback proxy address

## 2. Start the Standalone Loopback Proxy

Start the background proxy and optionally open the browser-based management UI:

```bash
node packages/cli/bin.mjs proxy start
node packages/cli/bin.mjs proxy start --open
```

Check running status or stop it at any time:

```bash
node packages/cli/bin.mjs proxy status
node packages/cli/bin.mjs proxy stop
```

Browser management sessions store their ephemeral loopback token under `sessionStorage["custgrav-session-token"]` with strict origin and CSRF checks.

## 3. Apply IDE Endpoint Configuration

Write the proxy endpoint routing to the IDE configuration (use `--settings-only` to limit changes strictly to `settings.json`):

```bash
node packages/cli/bin.mjs ide apply
```

Verify active configuration and launch:

```bash
node packages/cli/bin.mjs ide status
node packages/cli/bin.mjs ide launch
```

## 4. Optional: Register Delegation MCP Server

If you want the IDE to call saved custom models as independent **text-only** helper tasks via stdio MCP:

```bash
node packages/cli/bin.mjs ide mcp apply
```

This registers `packages/cli/mcp/delegation.mjs` under the IDE MCP configuration. See [MCP Tools](../reference/mcp-tools.md) for the exact tool contract and payload limits (`65,536` UTF-8 bytes, `120s` timeout, no child file/terminal/tool access).

## 5. Manage Models from the Terminal

You can inspect or add models without opening a browser:

```bash
node packages/cli/bin.mjs models --json
node packages/cli/bin.mjs models --add --name "my-model" --provider openai --model gpt-4o --api-key-env OPENAI_API_KEY
```

## 6. Restore Original IDE Settings

Revert the IDE configuration back to its pre-CustGrav backup:

```bash
node packages/cli/bin.mjs ide restore
```

## Related Documentation

- [CLI Reference](../reference/cli.md)
- [MCP Tools](../reference/mcp-tools.md)
- [Remote & Centralized Hub](remote-hub.md)

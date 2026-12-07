# MCP Tools

**English** · [Tiếng Việt](../vi/reference/mcp-tools.md) · [Docs Home](../index.md)

CustGrav ships two local **stdio** Model Context Protocol (MCP) servers powered by `@modelcontextprotocol/sdk`:

1. **`custgrav-telemetry`** (`packages/cli/mcp/telemetry.mjs`) — read-only diagnostics, usage metrics, and routing map inspection.
2. **`custgrav-delegation`** (`packages/cli/mcp/delegation.mjs`) — independent, text-only task delegation to enabled custom models.

Both servers communicate exclusively over loopback (`127.0.0.1`) with the local CustGrav proxy and **never return API credentials**.

## 1. Telemetry Server (`custgrav-telemetry`)

### Launch

```bash
node packages/cli/bin.mjs mcp telemetry
# or alias:
npm run telemetry:mcp
```

### Exposed Tools (All Read-Only, Zero Arguments)

Every tool sets `additionalProperties: false` and rejects any argument keys.

| Tool | Annotations | Description |
| --- | --- | --- |
| `byom_status` | `readOnlyHint: true`, `idempotentHint: true` | Proxy status: mode (`standalone`, `desktop-readonly`, or `offline`), endpoint, uptime, in-flight requests, metrics, circuit breakers, and saved model counts. |
| `byom_stats` | `readOnlyHint: true`, `idempotentHint: true` | Usage statistics: token/cache summary, recent models, and up to 25 sanitized recent requests. Never returns prompt/response text or credentials. |
| `byom_routes` | `readOnlyHint: true`, `idempotentHint: true` | Routing map: saved models, wire formats, fallback chains, native roles, and fallback routing warnings. |

## 2. Delegation Server (`custgrav-delegation`)

### Launch or Register in IDE

```bash
node packages/cli/bin.mjs mcp delegation
# or auto-register in IDE MCP settings:
node packages/cli/bin.mjs ide mcp apply
```

> **Important:** The owned CustGrav loopback proxy must already be running (`custgrav proxy start` or desktop host). Delegation sends an independent **text-only** request — it does **not** spawn an IDE-native subagent or grant file, terminal, or tool access to the child model.

### `list_custom_models`

Returns one page of up to **100** enabled, saved custom models (zero API credentials).

- **Annotations:** `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`
- **Input Schema (`additionalProperties: false`):**

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `cursor` | `integer` (`>= 0`) | No | Optional `nextCursor` returned by the previous page; omit for the first page. |

### `delegate_to_model`

Sends one independent text-only task to an enabled, saved custom model (use the exact `name` returned by `list_custom_models`).

- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: true`
- **Hard Limits:**
  - Combined `prompt` + `context`: max **`65,536` UTF-8 bytes**
  - Request timeout: **`120` seconds**
  - Tool calls forbidden: if the child model emits a `functionCall` part, the server fails the request without executing any tool
- **Input Schema (`additionalProperties: false`):**

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string` (`minLength: 1`) | Yes | Exact saved model name returned by `list_custom_models` |
| `prompt` | `string` (`1..65536`) | Yes | Independent task for the text-only child model |
| `context` | `string` (`<= 65536`) | No | Optional explicit text context sent alongside the task |

Any extra keys (such as URLs, API keys, or custom tools) are rejected immediately.

### Example Client MCP Configuration

```json
{
  "mcpServers": {
    "custgrav-telemetry": {
      "command": "node",
      "args": ["/absolute/path/to/CustGrav/packages/cli/bin.mjs", "mcp", "telemetry"]
    },
    "custgrav-delegation": {
      "command": "node",
      "args": ["/absolute/path/to/CustGrav/packages/cli/bin.mjs", "mcp", "delegation"]
    }
  }
}
```

## Related Documentation

- [IDE Host Setup](../start/ide-host.md)
- [CLI Reference](cli.md)
- [Security Model](../architecture/security-model.md)

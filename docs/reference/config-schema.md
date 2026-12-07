# Configuration Schema

**English** · [Tiếng Việt](../vi/reference/config-schema.md) · [Docs Home](../index.md)

This page documents CustGrav's primary runtime configuration file (`custom_models.json`), runtime/installer environment variables, and `@custgrav/hub` `.env` keys.

## 1. Custom Models File (`~/.gemini/antigravity/custom_models.json`)

Validated strictly by `packages/runtime/src/vault/schema-validator.ts` on load and save.

### Model Entry Fields

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Unique internal model slug used by routing and MCP delegation |
| `displayName` | `string` | No | Label rendered inside the Google Antigravity model picker |
| `provider` | `string` | No | Provider identifier (e.g. `openai`, `anthropic`, `openrouter`, `nvidia`, `groq`, `ollama`, `workers-ai`, `google`) |
| `apiFormat` | `'openai' \| 'openai-responses' \| 'anthropic' \| 'ollama' \| 'google'` | Yes | Upstream wire translator |
| `apiUrl` | `string` | Conditional | Upstream base URL (HTTP/HTTPS); optional for built-in presets or native Google routes |
| `model` | `string` | Yes | Exact upstream model identifier sent in requests |
| `enabled` | `boolean` | No | Controls whether the model is injected into the picker and callable via delegation (default `true`) |
| `apiKey` | `string` | No | Encrypted API key reference managed by `vault/crypto-store.ts` |
| `apiKeyEnv` | `string` | No | Name of an environment variable holding the API key at runtime |
| `reasoningEffort` | `string` | No | Validated against `VALID_REASONING_EFFORTS` from `@custgrav/kernel/reasoning` (`minimal`, `low`, `medium`, `high`, `xhigh`, `max`) |
| `contextWindow` | `number` | No | Optional maximum context token limit used for display & compaction guidance |
| `maxOutputTokens` | `number` | No | Optional output token ceiling |
| `headers` | `Record<string, string>` | No | Optional extra upstream HTTP headers |
| `stream` | `boolean` | No | Preferred streaming mode |

> **Tip:** Prefer `apiKeyEnv` when syncing configs across machines, or enter keys via `custgrav models --add` / the overlay so `vault/crypto-store.ts` encrypts them locally.

## 2. Runtime & CLI Environment Variables

| Variable | Owner | Description |
| --- | --- | --- |
| `CUSTGRAV_STATE_DIR` | CustGrav CLI / installer | Overrides the OS local state directory (`custgrav`) used for `app.asar` backups and standalone proxy state files |
| `ANTIGRAVITY_IDE_RESOURCES` | Host protocol (preserved) | Explicit path to the Google Antigravity `resources/` directory |
| `ANTIGRAVITY_INSTALL_ROOT` | Host protocol (preserved) | Explicit root path to the Google Antigravity installation |
| `ANTIGRAVITY_SERVER_CSRF_TOKEN` | Host protocol (preserved) | CSRF token exchanged with the Google Antigravity Language Server |
| `ANTIGRAVITY_SELF_PID` | Host protocol (preserved) | Host process identifier propagated during launch |
| `ANTIGRAVITY_VSCODE_HOST` | Host protocol (preserved) | Host marker flag inside VS Code / IDE environments |
| `ANTIGRAVITY_INTERNAL_ONLY` | Host protocol (preserved) | Host internal environment marker |
| `ANTIGRAVITY_AUTH_SUCCESS_APP` | Host protocol (preserved) | OAuth return target token for the desktop host |

## 3. `@custgrav/hub` Environment Keys (`packages/hub/src/config.ts`)

| Key | Purpose |
| --- | --- |
| `API_PORT` | HTTP port for Hub API endpoints and Web Console |
| `PROXY_PORT` | Port for the Hub proxy listener |
| `LOG_LEVEL` | Logging verbosity (`debug`, `info`, `warn`, `error`) |
| `DASHBOARD_USER` | Web Console login username |
| `DASHBOARD_PASSWORD` | Web Console login password |
| `PROVIDER` | Default upstream provider identifier |
| `PROVIDER_PRIORITY` | Comma-separated failover order of provider IDs |
| `OPENROUTER_API_KEY` | API key for OpenRouter upstream |
| `OPENROUTER_BASE_URL` | Base URL override for OpenRouter |
| `NVIDIA_API_KEY` | API key for NVIDIA NIM upstream |
| `NVIDIA_BASE_URL` | Base URL override for NVIDIA NIM |
| `REQUEST_TIMEOUT_MS` | Per-request upstream timeout in milliseconds |
| `PROXY_RETRIES` | Retry count for retryable upstream failures |
| `PROXY_BACKOFF_MS` | Base retry backoff delay in milliseconds |
| `RATE_LIMIT_GLOBAL` | Maximum requests per window globally |
| `RATE_LIMIT_PROVIDER` | Maximum requests per window per provider |
| `RATE_LIMIT_WINDOW_MS` | Sliding/fixed rate-limit window duration in milliseconds |
| `CONTEXT_STRIP_MODE` | Optional context compaction/stripping mode |
| `FAILOVER_WEBHOOK_URL` | Optional outbound failover webhook URL (validated & SSRF-pinned to public IPs) |

## 4. Build Manifest Schema (`packages/runtime/dist/manifest.json`)

```json
{
  "version": 1,
  "files": [
    {
      "path": "host/desktop-hook.js",
      "sha256": "<64-char lowercase hex digest>"
    }
  ]
}
```

Generated deterministically in sorted lexicographical order with LF (`\n`) line endings by `packages/cli/build/bundle-overlay.mjs`.

## Related Documentation

- [Providers & Model Catalog](../guides/providers-and-models.md)
- [Remote & Centralized Hub](../start/remote-hub.md)
- [CLI Reference](cli.md)

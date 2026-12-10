# Configuration Schema

**English** · [Tiếng Việt](../vi/reference/config-schema.md) · [Docs Home](../index.md)

This page documents CustGrav's primary runtime configuration files (`custom_models.json`, `orchestrator_roles_config.json`), runtime/installer environment variables, and `@custgrav/hub` `.env` keys.

## 1. Custom Models File (`~/.gemini/antigravity/custom_models.json`)

Validated strictly by `packages/runtime/src/vault/schema-validator.ts` on load and save. When auto-created on first run, the file is written atomically with `0700` directory / `0600` file permissions.

### Model Entry Fields

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Unique internal model slug (`models/...`) used by routing and MCP delegation |
| `displayName` | `string` | No | Label rendered inside the Google Antigravity model picker |
| `description` | `string` | No | Optional human-readable notes or model summary |
| `provider` | `string` | Yes | Provider identifier (e.g. `openai`, `openai-codex`, `anthropic`, `openrouter`, `nvidia`, `groq`, `ollama`, `workers-ai`, `google-cloudcode`) |
| `apiFormat` | `'openai' \| 'openai-responses' \| 'anthropic' \| 'google'` | No | Upstream wire translator (defaults to provider preset; `ollama` uses `openai` wire translation; `google-cloudcode` requires `google`; `workers-ai` requires `openai`) |
| `authMode` | `'api-key' \| 'codex-local'` | No | Authentication mode (`codex-local` reuses `$CODEX_HOME/auth.json` or `~/.codex/auth.json` OAuth for `openai-codex`, requires `openai-responses` and pinned `https://chatgpt.com/backend-api/codex/responses`) |
| `apiUrl` | `string` | Yes | Upstream base URL (HTTP/HTTPS, without embedded credentials) |
| `rawUrl` | `boolean` | No | Send requests directly to `apiUrl` without appending standard provider path suffixes |
| `gateway` | `boolean` | No | Marks an entry routed through a centralized gateway / `@custgrav/hub` endpoint |
| `allowUnauthorized` | `boolean` | No | Allow self-signed TLS certificates on custom endpoints (**forbidden** when `authMode` is `codex-local`) |
| `externalModelName` | `string` | No | Upstream model identifier sent to the provider |
| `enabled` | `boolean` | No | Controls whether the model is injected into the picker and callable via delegation (default `true`) |
| `apiKey` | `string` | No | Encrypted API key managed by `vault/crypto-store.ts` (never store plain-text keys by hand) |
| `supportsVision` | `boolean` | No | Explicit image/vision attachment capability override |
| `supportsPdf` | `boolean` | No | Explicit PDF document attachment capability override |
| `supportsThinking` | `boolean` | No | Explicit thinking capability override (`false` hides Thinking effort UI and suppresses reasoning params) |
| `supportedReasoningEfforts` | `('none' \| 'minimal' \| 'low' \| 'medium' \| 'high' \| 'xhigh' \| 'max' \| 'ultra')[]` | No | Unique declared effort levels (`1..8` entries); synced from provider or customized manually |
| `defaultReasoningEffort` | `string` | No | Provider default reasoning level (must be inside `supportedReasoningEfforts` when declared) |
| `reasoningEffort` | `string` | No | Selected reasoning level (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`) |
| `thinkingBudget` | `number` | No | Explicit thinking token budget (`0..1,000,000,000`; for `anthropic`, must be `0` to disable or `>= 1024` and `< maxOutputTokens`) |
| `compactionReasoningEffort` | `string` | No | Reasoning effort override during context compaction (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`) |
| `compactionThresholdPercent` | `number` | No | Integer `10..90` overriding context compaction threshold percentage (requires `contextWindow` and sufficient input headroom) |
| `nativeRoles` | `('orchestrator' \| 'executor')[]` | No | Opt-in list adding this model to native Orchestrator / Executor dropdowns |
| `backgroundGuard` | `{ enabled: boolean; effort?: 'minimal' \| 'low' \| 'medium'; maxApproxTokens?: number }` | No | On short auxiliary text-only turns (`openai-responses`, no tools/media), lowers `reasoningEffort` to `effort` (default `'low'`) when estimated **input tokens** are `<= maxApproxTokens` (`64..64000`, default **`4000`**). Does **not** cap `max_output_tokens`. |
| `contextWindow` | `number` | No | Optional maximum context token limit (`1..1,000,000,000`) used for display & compaction guidance |
| `maxOutputTokens` | `number` | No | Optional output token ceiling (`1..1,000,000,000`; must be `< contextWindow` when both are set) |
| `timeout` | `number` | No | Per-request upstream timeout in milliseconds (`1..3,600,000`) |
| `idleTimeout` | `number` | No | Streaming idle timeout in milliseconds (`1..3,600,000`) |
| `retryBudgetMs` | `number` | No | Total retry time budget in milliseconds (`1..3,600,000`) |
| `maxRetries` | `number` | No | Maximum retry attempts for retryable upstream failures (`0..5`) |
| `fallbackModels` | `string[]` | No | Ordered list of up to `20` saved fallback model names tried after upstream failure |
| `circuitBreaker` | `{ enabled?: boolean; failureThreshold?: number; cooldownMs?: number }` | No | Per-model circuit breaker settings (`failureThreshold` and `cooldownMs` are integers `1..3,600,000`) |
| `customHeaders` | `Record<string, string>` | No | Optional extra upstream HTTP headers (redacted/encrypted when stored; blocks reserved hop-by-hop headers and `Authorization` overrides for `google-cloudcode` / `codex-local`) |
| `anthropicBetas` | `string[]` | No | Optional array of valid Anthropic beta header tokens sent via `anthropic-beta` |
| `anthropicCacheTtl` | `'5m' \| '1h'` | No | Prompt cache TTL parameter for Anthropic Messages endpoints |
| `extraBody` | `Record<string, unknown>` | No | Additional top-level JSON fields merged into upstream requests (cannot override reserved keys such as `model`, `messages`, `contents`, `system`, `systemInstruction`, `tools`, `stream`, or `input`/`instructions` on `openai-responses`; recursively rejects `__proto__`, `constructor`, `prototype`) |
| `systemPrompt` | `string` | No | Optional extra system prompt text (at most `20,000` characters) |
| `pricing` | `{ input?: number; output?: number; cacheRead?: number; cacheWrite?: number; currency?: string }` | No | Optional token pricing metadata (`0..1,000,000` finite numbers; `currency` is a `3..10` letter code) |
| `googleProject` | `string` | No | Optional Google Cloud project identifier for `google-cloudcode` models |
| `googleAccounts` | `GoogleAccount[]` | No | Up to `50` Google OAuth pool entries (unique `id`, optional `label`, `email`, encrypted `refreshToken`/`accessToken`/`clientSecret`, `clientId`, `project`, `authMode`: `'custom' \| 'antigravity'`, official `cloudCodeEndpoint`, `expiresAt`, `enabled`) |
| `googlePool` | `{ nativeFailoverEnabled?: boolean; preferredAccountId?: string; strategy?: 'round-robin' \| 'least-loaded' \| 'quota' \| 'adaptive'; maxConcurrency?: number; cooldownMs?: number; stickyLimit?: number }` | No | Pool failover policy (`maxConcurrency`: `1..100`, `stickyLimit`: `1..50`, `cooldownMs`: `1..3,600,000`; `preferredAccountId` must match an entry in `googleAccounts`) |

> **Tip:** Enter keys in the Settings overlay or pass `custgrav models add ... --api-key-env <ENV_VAR>` (raw `--api-key` flags are rejected; CLI reads `<ENV_VAR>` once and persists an encrypted `apiKey` via `vault/crypto-store.ts`).

## 1b. Orchestrator Roles File (`~/.gemini/antigravity/orchestrator_roles_config.json`)

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `schemaVersion` | `1` | `1` | Config schema version |
| `fallbackSynthesis` | `'auto' \| 'never'` | `'auto'` | Whether to synthesize Cloud Code / AICode role flags when absent upstream |
| `mode` | `'merge' \| 'replace'` | `'merge'` | Merge opted-in custom models with native seeds or replace native seeds |
| `customPlacement` | `'append' \| 'prepend'` | `'append'` | Place custom models after (`append`) or before (`prepend`) native seeds |
| `filterByUpstreamCatalog` | `boolean` | `true` | Drop unavailable static seed IDs based on the live upstream catalog |
| `roleIdMode` | `'exact' \| 'group' \| 'both'` | `'exact'` | Emit exact placeholder IDs, capability group IDs, or both |
| `nativeSeeds` | `{ orchestrators?: string[]; executors?: string[] }` | built-in list | Override built-in native Orchestrator/Executor seed IDs per role |
| `pinned` | `{ orchestrators?: string[]; executors?: string[] }` | omitted | Native/custom IDs always pinned ahead of custom role entries |
| `exclude` | `{ orchestrators?: string[]; executors?: string[] }` | omitted | IDs stripped from final synthesized role lists |
| `swarmDefaultWorkerModel` | `string` | omitted (OFF) | **Opt-in (default OFF).** Saved custom model name used to fill omitted/empty `args.model` on `swarm{action:"add"}` calls (max `128` chars; empty clears; rejects control chars and prototype keys; fails closed when missing/disabled/pool-exhausted; never overwrites an explicit `args.model`) |
| `includeCustomInSwarmSuggestedModels` | `boolean` | omitted / `false` (OFF) | **Opt-in (default OFF).** When `true`, merges deduplicated enabled custom `catalogId`s into an *existing* `native-swarm-suggested-models` flag in Cloud Code (`listExperiments`) and AICode Mendel (`:fetchConfig`) responses (never synthesizes the flag when absent, does not act as a host-wide worker allowlist, and leaves explicit `/swarm` `args.model` selectors untouched). Modes: `off` (both omitted/`false` or empty `[]`), `all` (`true` with `swarmSuggestedModels` omitted), or `selected` (`true` with non-empty `swarmSuggestedModels`) |
| `swarmSuggestedModels` | `string[]` | omitted | **Opt-in (selected mode).** Exact saved `model.name` allowlist for enabled custom models included when `includeCustomInSwarmSuggestedModels` is `true` (max `64` unique items, max `128` chars/item; rejects duplicates, control chars, and prototype keys; setting `[]` or `includeCustomInSwarmSuggestedModels: false` clears both Swarm suggestion fields) |

## 2. Runtime & CLI Environment Variables

| Variable | Owner | Description |
| --- | --- | --- |
| `CUSTGRAV_STATE_DIR` | CustGrav CLI / installer | Overrides the OS local state directory (`custgrav`) used for `app.asar` backups and standalone proxy state files |
| `CUSTGRAV_PROXY_TOKEN` | CustGrav proxy / telemetry MCP | Optional bearer token guarding proxy `/metrics` (also read by `custgrav mcp telemetry`) |
| `CUSTGRAV_CREDENTIAL_MODE` | CustGrav vault (`crypto-store.ts`) | Controls credential encryption backend: `auto` (default), `portable` (local AES-256-GCM key file), or `safe-storage` (Electron `safeStorage`) |
| `CUSTGRAV_ALLOWED_FILE_DIRS` | CustGrav runtime (`file-resolver.ts`) | Path-delimiter-separated list of extra directories allowlisted for local `file://` attachments (also used alongside host-persisted Antigravity `storage.json` when verifying request workspace paths, in addition to `os.tmpdir()`, `~/.gemini/antigravity/{brain,artifacts,attachments,scratch}`, and non-root/non-home `cwd`) |
| `CUSTGRAV_TRUST_REQUEST_WORKSPACES` | CustGrav runtime (`file-resolver.ts`) | **Opt-in (default OFF).** Set to `1` to trust request workspace roots in `systemInstruction` (`<user_information>`) without intersecting against host-persisted Antigravity `storage.json` + `CUSTGRAV_ALLOWED_FILE_DIRS` (still rejects user `contents`, symlinks, and OS/sensitive directories) |
| `CUSTGRAV_RELEASE_COMMIT` / `CUSTGRAV_RELEASE_BRANCH` | CustGrav build (`bundle-overlay.mjs`) | Opt-in release metadata embedded into `packages/runtime/dist/build-info.js` (empty strings by default for deterministic builds) |
| `CODEX_HOME` | Codex CLI / `codex-local` | Directory containing `auth.json` for `openai-codex` OAuth discovery (defaults to `~/.codex`; also excluded from `file://` attachments) |
| `CF_WORKERS_AI_TOKEN` | `custgrav workers-ai` | Existing Cloudflare Workers AI token used by `existing` / `verify-only` modes (alternative to `--token-file`) |
| `CF_BOOTSTRAP_TOKEN` | `custgrav workers-ai` | Cloudflare bootstrap API token used by `create` mode (alternative to `--bootstrap-file`) |
| `CLOUD_CODE_URL` | IDE / Zero-Patch launcher | Routes IDE hub Cloud Code calls through the CustGrav loopback proxy |
| `GOOGLE_GEMINI_BASE_URL` | Zero-Patch launcher | Routes Google Gemini API calls through the CustGrav loopback proxy in Zero-Patch mode |
| `GEMINI_API_KEY` | Zero-Patch launcher | Gemini API key propagated during Zero-Patch launch (defaults to `custgrav-zero-patch-local` when unset) |
| `AICODE_ENDPOINT_URL` | Desktop / IDE / Zero-Patch launcher | Routes AICode Mendel `:fetchConfig` requests through the CustGrav proxy for role synthesis |
| `WINDOW_ORIGIN` | Electron IPC (`ipc-bridge.ts`) | Optional pinned renderer origin enforced by `isAllowedIpcSender()` when set |
| `AGY_MODEL_STUDIO_DATA_DIR` | Legacy fallback (`models.mjs`) | Legacy data-directory fallback checked by `custgrav models` when `--data-dir` is omitted (prefer `--data-dir`) |
| `ANTIGRAVITY_SERVER_CSRF_TOKEN` | Host protocol (preserved) | CSRF token exchanged with the Google Antigravity Language Server |
| `ANTIGRAVITY_SELF_PID` | Host protocol (preserved) | Host process identifier propagated during launch |
| `ANTIGRAVITY_VSCODE_HOST` | Host protocol (preserved) | Host marker flag inside VS Code / IDE environments |
| `ANTIGRAVITY_INTERNAL_ONLY` | Host protocol (preserved) | Host internal environment marker |
| `ANTIGRAVITY_AUTH_SUCCESS_APP` | Host protocol (preserved) | OAuth return target token for the desktop host |

> **Note:** To select a non-default Antigravity installation directory in `custgrav host` or `custgrav host update`, always pass **`--resources <path>`** (`ANTIGRAVITY_INSTALL_ROOT` is only written internally to a Windows PowerShell child process by `host.mjs`, not read as a CLI input).

## 3. `@custgrav/hub` Environment Keys (`packages/hub/src/config.ts`)

| Key | Purpose |
| --- | --- |
| `API_PORT` | HTTP port for Hub API endpoints and Web Console (default `51001`) |
| `PROXY_PORT` | Port for the Hub proxy listener (default `51000`) |
| `AG_GATEWAY_HOST` | Bind host address (default `127.0.0.1`) |
| `AG_GATEWAY_REMOTE` | Set `true` to permit binding a non-loopback address (**plain HTTP** — requires an external TLS reverse proxy / tunnel) |
| `AG_GATEWAY_TOKEN` | Bearer token for proxy/admin calls (**minimum 16 characters** required for `.env` reload) |
| `AG_GATEWAY_ADMIN_TOKEN` | Optional dedicated admin shutdown token (`x-ag-admin-token` / `Authorization`) |
| `AG_GATEWAY_DATA_DIR` | Overrides the isolated Hub data directory (SQLite DB, `.env`, `models.json`, logs) |
| `AG_GATEWAY_WEBHOOK_ALLOWLIST` | Optional comma-separated hostname allowlist for outbound failover webhooks |
| `DASHBOARD_USER` | Web Console login username (cookie-session updates via `POST /api/config` or `POST /api/auth/configure` require `currentPassword`) |
| `DASHBOARD_PASSWORD` | Web Console login password (**minimum 16 characters** required; cookie-session updates via `POST /api/config` or `POST /api/auth/configure` require `currentPassword`) |
| `LOG_LEVEL` | Logging verbosity (`debug`, `info`, `warn`, `error`; default `info`) |
| `LOG_MAX_SIZE_MB` | Maximum size per rotated log file in megabytes |
| `LOG_MAX_FILES` | Maximum number of retained log files |
| `LOG_MAX_AGE_DAYS` | Maximum retention age in days for rotated log files |
| `PROVIDER` | Default upstream provider identifier |
| `PROVIDER_PRIORITY` | Comma-separated failover order of provider IDs (default `openrouter,nvidia`) |
| `DISABLE_GLOBAL_FALLBACK` | Set `true` to disable cross-provider global fallback routing |
| `OPENROUTER_API_KEY` | API key for OpenRouter upstream |
| `OPENROUTER_BASE_URL` | Base URL override for OpenRouter (shared `writeSettings()` validates scheme and clears stored key/aliases on origin change in both `custgrav hub config set` CLI and Console `POST /api/config`, unless a new key is supplied) |
| `NVIDIA_API_KEY` | API key for NVIDIA NIM upstream |
| `NVIDIA_BASE_URL` | Base URL override for NVIDIA NIM (shared `writeSettings()` validates scheme and clears stored key/aliases on origin change in both `custgrav hub config set` CLI and Console `POST /api/config`, unless a new key is supplied) |
| `REQUEST_TIMEOUT_MS` | Per-request upstream timeout in milliseconds (default `300000`, `1000..3,600,000`) |
| `PROXY_RETRIES` | Retry count for retryable upstream failures (default `2`, `0..50`) |
| `PROXY_BACKOFF_MS` | Base retry backoff delay in milliseconds (default `1000`, `0..300,000`) |
| `RATE_LIMIT_GLOBAL` | Maximum requests per window globally (`0` = disabled, max `1,000,000`) |
| `RATE_LIMIT_PROVIDER` | Maximum requests per window per provider (`0` = disabled, max `1,000,000`) |
| `RATE_LIMIT_WINDOW_MS` | Rate-limit window duration in milliseconds (default `60000`, `1000..86,400,000`) |
| `CONTEXT_STRIP_MODE` | Context stripping mode (`passthrough`, `strip`, or `lite`; default `passthrough`) |
| `COMPACTION_ENABLED` | Enable/disable Hub server-side conversation compaction |
| `COMPACTION_THRESHOLD` | Fraction threshold triggering Hub compaction (default `0.8`) |
| `COMPACTION_MODEL` | Optional model identifier used to summarize compacted turns |
| `COMPACTION_TAIL_TURNS` | Recent turns preserved verbatim after compaction (default `2`) |
| `COMPACTION_REASONING_EFFORT` | Optional reasoning effort override during Hub compaction calls |
| `ANTIGRAVITY_CONTEXT` | Optional Hub context injection mode toggle |
| `AGENT_CONTEXT_PATH` | Optional path to custom full agent context template (defaults to `packages/hub/templates/context-full.md`) |
| `AGENT_CONTEXT_LITE_PATH` | Optional path to custom lite agent context template (defaults to `packages/hub/templates/context-lite.md`) |
| `WORKSPACE_CONTEXT_ENVELOPE` | Optional envelope toggle/mode for injected workspace context blocks |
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

Generated deterministically in sorted lexicographical order with LF (`\n`) line endings by `packages/cli/build/bundle-overlay.mjs` (paired with deterministic `packages/runtime/dist/build-info.js`, which leaves `commit` and `branch` empty unless `CUSTGRAV_RELEASE_COMMIT` / `CUSTGRAV_RELEASE_BRANCH` are set).

## Related Documentation

- [Providers & Model Catalog](../guides/providers-and-models.md)
- [Remote & Centralized Hub](../start/remote-hub.md)
- [CLI Reference](cli.md)

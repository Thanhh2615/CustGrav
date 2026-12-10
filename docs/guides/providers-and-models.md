# Providers & Model Catalog

**English** · [Tiếng Việt](../vi/guides/providers-and-models.md) · [Docs Home](../index.md)

CustGrav manages custom models in `~/.gemini/antigravity/custom_models.json` (shared between Desktop overlay, Standalone IDE browser UI, and the `custgrav models` CLI) and routes multi-provider pools inside `@custgrav/hub`.

## Supported Wire Formats (`apiFormat`)

| Format | Runtime Translator (`packages/runtime/src/engine/translators/`) | Typical Upstreams |
| --- | --- | --- |
| `openai` | `openai.ts` | OpenAI Chat Completions, OpenRouter, NVIDIA NIM, Groq, DeepSeek, Cloudflare Workers AI, Ollama (`/v1`, `provider: "ollama"`), vLLM, LM Studio |
| `openai-responses` | `openai-responses.ts` | OpenAI Responses API (`/v1/responses`), GPT-5 / o-series reasoning endpoints, `openai-codex` |
| `anthropic` | `anthropic.ts` | Anthropic Messages API (`/v1/messages`), Claude compatible gateways |
| `google` | Native Google forwarder (`google-forwarder.ts`) | Google Cloud Code / Gemini API and Google OAuth fleet accounts |

Note: `custom_models.json` validates `apiFormat` as `'openai' | 'openai-responses' | 'anthropic' | 'google'` (`provider: "ollama"` uses OpenAI-compatible wire routing by default; `@custgrav/runtime` also ships `translators/ollama.ts` and `@custgrav/hub` covers `openai`, `anthropic`, `google`, `groq`, `nvidia`, `opencode-go`, `zen`, `gateway-messages`, and `gateway-responses`, plus local discovery via `providers/local-discovery.ts`).

## Adding Models via CLI

List configured models as formatted text or JSON:

```bash
custgrav models list
custgrav models list --json
```

Add an OpenAI-compatible model reading its API key from an environment variable:

```bash
custgrav models add \
  --name "claude-via-openrouter" \
  --display-name "Claude Sonnet (OpenRouter)" \
  --provider openrouter \
  --api-format openai \
  --api-url "https://openrouter.ai/api/v1" \
  --model "anthropic/claude-sonnet-4" \
  --api-key-env OPENROUTER_API_KEY
```

Add an Anthropic Messages model with explicit reasoning effort:

```bash
custgrav models add \
  --name "claude-direct" \
  --provider anthropic \
  --api-format anthropic \
  --api-url "https://api.anthropic.com" \
  --model "claude-sonnet-4-20250514" \
  --reasoning-effort high \
  --api-key-env ANTHROPIC_API_KEY
```

Pass `--native-roles <orchestrator|executor|orchestrator,executor|none>` to opt into native role dropdowns, or run `custgrav models detect-local --add` / `custgrav models test-tools --name models/my-model --stream --no-round-trip` (requires `--name` or `--provider` + `--model`) for local discovery and tool probing.

## Codex CLI Local OAuth (`openai-codex` / `codex-local`)

When selecting provider **`openai-codex`** (`apiFormat: "openai-responses"`, `authMode: "codex-local"`), CustGrav discovers your existing local Codex CLI OAuth login at `$CODEX_HOME/auth.json` (when `CODEX_HOME` is set) or `~/.codex/auth.json` cleanly without duplicating secrets. Security invariants enforced by `schema-validator.ts` and `fleet/codex-auth.ts`:

- `apiUrl` is **pinned strictly** to `https://chatgpt.com/backend-api/codex/responses`.
- `allowUnauthorized: true` is **forbidden**.
- `customHeaders` cannot override `Authorization` or `ChatGPT-Account-ID`.
- On **Windows**, only a native `codex.exe` binary is executed; `.cmd` / `.bat` shims (such as npm-wrapped `@openai/codex`) are rejected.

## 1-Click Metadata Sync (`Sync`)

Provider `/v1/models` and OpenRouter metadata evolve frequently. Click **Sync** on any model row (or **Sync from provider** inside Add/Edit Model) to refresh `supportsThinking`, `supportedReasoningEfforts`, `defaultReasoningEffort`, vision support, and unset token ceilings while automatically clearing stale incompatible efforts.

## Native Orchestrator & Executor Roles

Custom models only enter the host's native **Orchestrator**, **Executor**, or **Swarm** suggestion surfaces when explicitly opted in (`nativeRoles`, `swarmSuggestedModels`, or `includeCustomInSwarmSuggestedModels`):

- **1-Click UI Toggles & Badges:** Click **Orchestrator**, **Executor**, or the **Swarm** suggestion toggle directly on a model row in **Settings → Models & Usage** (rows opted into Swarm suggestions also show a **Swarm** badge pill, and Add/Edit Model exposes **Role pickers** for Orchestrator/Executor).
- **Interactive Menu & CLI:** Run `custgrav` and select option `4` (*Assign custom model to Orchestrator / Executor roles*) without typing internal `models/<slug>` IDs, or configure both role synthesis and Swarm settings via CLI:

```bash
custgrav models roles show
custgrav models roles model models/my-model orchestrator,executor
custgrav models roles set --mode merge --placement append --role-id-mode exact
custgrav models roles set --swarm-models models/my-model --swarm-default-worker my-model
custgrav models roles reset
```

- **Roles & Swarm Modal & Scope (`orchestrator_roles_config.json`):** Configure catalog-aware role synthesis and Swarm defaults from the **Roles & Swarm** toolbar button (**Models**, **Swarm**, **Advanced**, **Preview** tabs) or `~/.gemini/antigravity/orchestrator_roles_config.json`. Swarm custom suggestions support three modes (`off`, `selected` via exact saved `model.name`s in `swarmSuggestedModels`, or `all`) and remain strictly **merge-only** when the upstream host already supplies `native-swarm-suggested-models` in Cloud Code (`listExperiments`) or AICode Mendel (`:fetchConfig`) responses — CustGrav never synthesizes that flag when absent, never enforces a host-wide worker allowlist, and never overwrites explicit `/swarm` `args.model` selections (`swarmDefaultWorkerModel` only fills omitted/empty `args.model`).

## Storing API Keys Safely

You have three safe options (CustGrav never accepts a raw `--api-key` CLI flag so secrets never leak into shell history or process arguments):

1. **CLI `--api-key-env <ENV_VAR>` at registration time:** Run `custgrav models add ... --api-key-env OPENAI_API_KEY` so the CLI resolves the secret from your environment and immediately encrypts it via `vault/crypto-store.ts`.
2. **In-App / Browser Settings Overlay (`vault/crypto-store.ts`):** Keys entered via the Settings overlay are encrypted locally rather than stored in plain text. Concurrent edits are guarded by `vault/file-lock.ts` and validated by `vault/schema-validator.ts`.
3. **Session OAuth Modes (`codex-local` / Google OAuth):** Authenticate using existing local Codex CLI credentials or Google OAuth pools without static API keys.

## OpenCode & Built-In Presets

Provider presets in `packages/runtime/src/catalog/providers.ts` set accurate defaults for base URLs, formats, and headers (including `User-Agent: custgrav/2.0.0` where required by OpenCode endpoints).

## Probing & Circuit Breaking

- The model manager's **Test generation** and **Test tools** actions use `engine/generation-probe.ts` to verify authentication, model resolution, basic token output, and tool-calling compatibility.
- Runtime upstream errors trigger `engine/circuit-breaker.ts` and normalized diagnostic mapping (`engine/upstream-errors.ts`) so repeated outages do not stall the IDE picker or active requests.

## Related Documentation

- [Reasoning Effort & Prompt Caching](reasoning-and-cache.md)
- [Google Account Fleet](google-fleet.md)
- [Cloudflare Workers AI](workers-ai.md)
- [Configuration Schema](../reference/config-schema.md)

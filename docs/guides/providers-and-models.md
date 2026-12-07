# Providers & Model Catalog

**English** · [Tiếng Việt](../vi/guides/providers-and-models.md) · [Docs Home](../index.md)

CustGrav manages custom models in `~/.gemini/antigravity/custom_models.json` (shared between Desktop overlay, Standalone IDE browser UI, and the `custgrav models` CLI) and routes multi-provider pools inside `@custgrav/hub`.

## Supported Wire Formats (`apiFormat`)

| Format | Runtime Translator (`packages/runtime/src/engine/translators/`) | Typical Upstreams |
| --- | --- | --- |
| `openai` | `openai.ts` | OpenAI Chat Completions, OpenRouter, NVIDIA NIM, Groq, DeepSeek, Cloudflare Workers AI, vLLM, LM Studio |
| `openai-responses` | `openai-responses.ts` | OpenAI Responses API (`/v1/responses`), GPT-5 / o-series reasoning endpoints |
| `anthropic` | `anthropic.ts` | Anthropic Messages API (`/v1/messages`), Claude compatible gateways |
| `ollama` | `ollama.ts` | Local or LAN Ollama servers (`/api/chat`) |
| `google` | Native Google forwarder (`google-forwarder.ts`) | Google Cloud Code / Gemini API and Google OAuth fleet accounts |

Built-in provider adapters inside `@custgrav/hub` (`packages/hub/src/adapters/`) additionally cover `openai`, `anthropic`, `google`, `groq`, `nvidia`, `opencode-go`, `zen`, `gateway-messages`, and `gateway-responses`, plus automatic local server discovery (`providers/local-discovery.ts`).

## Adding Models via CLI

List configured models as formatted text or JSON:

```bash
node packages/cli/bin.mjs models
node packages/cli/bin.mjs models --json
```

Add an OpenAI-compatible model referencing an environment variable for its API key:

```bash
node packages/cli/bin.mjs models --add \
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
node packages/cli/bin.mjs models --add \
  --name "claude-direct" \
  --provider anthropic \
  --api-format anthropic \
  --api-url "https://api.anthropic.com" \
  --model "claude-sonnet-4-20250514" \
  --reasoning-effort high \
  --api-key-env ANTHROPIC_API_KEY
```

Pass `--no-round-trip` to register without probing upstream, or `--stream` to verify streaming behavior during probes.

## Storing API Keys Safely

You have two options:

1. **Environment variable (`apiKeyEnv`):** Keep the secret outside `custom_models.json` entirely (e.g., `OPENAI_API_KEY`). Ideal for CI or dotfile-managed setups.
2. **Encrypted vault (`packages/runtime/src/vault/crypto-store.ts`):** Keys entered via the Desktop overlay or CLI `--api-key` are encrypted locally rather than stored in plain text. Concurrent edits are guarded by `vault/file-lock.ts` and validated by `vault/schema-validator.ts`.

## OpenCode & Built-In Presets

Provider presets in `packages/runtime/src/catalog/providers.ts` set accurate defaults for base URLs, formats, and headers (including `User-Agent: custgrav/2.0.0` where required by OpenCode endpoints).

## Probing & Circuit Breaking

- The model manager's **Probe** action uses `engine/generation-probe.ts` to verify authentication, model resolution, and basic token output.
- Runtime upstream errors trigger `engine/circuit-breaker.ts` and normalized diagnostic mapping (`engine/upstream-errors.ts`) so repeated outages do not stall the IDE picker or active requests.

## Related Documentation

- [Reasoning Effort & Prompt Caching](reasoning-and-cache.md)
- [Google Account Fleet](google-fleet.md)
- [Cloudflare Workers AI](workers-ai.md)
- [Configuration Schema](../reference/config-schema.md)

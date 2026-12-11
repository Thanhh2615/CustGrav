# Reasoning Effort & Prompt Caching

**English** · [Tiếng Việt](../vi/guides/reasoning-and-cache.md) · [Docs Home](../index.md)

CustGrav centralizes capability resolution, adaptive thinking parameters, signature replay, and prompt-cache affinity in **`@custgrav/kernel`** so both `@custgrav/runtime` and `@custgrav/hub` behave identically.

## Reasoning Effort Levels

Both runtime models and `@custgrav/hub` routes validate effort values against the single shared `VALID_REASONING_EFFORTS` contract from `@custgrav/kernel/reasoning` (`packages/kernel/src/reasoning.ts`):

- Supported values cover `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, and `ultra` (plus `none` / provider default when omitted), mapped per model family in `packages/kernel/src/capabilities.ts`.

> On OpenAI Chat Completions and Responses endpoints, `ultra` is normalized to `max` on the wire; the settings UI keeps the `ultra` label.

- **Zero-Hardcode Discovery & Wire Deduplication:** Instead of fixed per-model tables, CustGrav parses `supportedReasoningEfforts`, `defaultReasoningEffort`, and `supported_parameters` returned by provider catalogs (`/v1/models`, OpenRouter, Ollama `/api/show`, Codex CLI), hides the **Thinking effort** submenu only when thinking is explicitly unsupported (`supportsThinking: false`, `no-think/*`, or reasoning parameters omitted in `supported_parameters`), and deduplicates wire-identical levels (for example Adaptive Anthropic collapsing duplicate effort labels or budget-identical OpenAI/Google/Anthropic levels).
- **OpenAI Responses Background Guard (`backgroundGuard`):** For short auxiliary text-only turns (no declared tools, media, or tool history) on `openai-responses` models, lowers `reasoningEffort` to `effort` (`'minimal' | 'low' | 'medium'`, default `'low'`) whenever the estimated **input token count** is at or below `maxApproxTokens` (`64..64000`, default `4000`). Note that `maxApproxTokens` is an **input-token threshold**, not an output token (`max_output_tokens`) cap, leaving normal conversation turns unchanged.
- Invalid values are rejected at validation boundaries (`schema-validator.ts` and `console-api.ts`) rather than silently sent upstream.
- For **Anthropic Claude** models:
  - Adaptive thinking, `output_config.effort`, and inter-turn `thinking` / `redacted_thinking` blocks are preserved and translated safely.
  - `thoughtSignature` and `redactedThinking` stream fields are forwarded cleanly across both runtime translators and `@custgrav/hub` SSE chunks.
- For **OpenAI-compatible** and **Ollama** models that emit inline `<think>...</think>` tags:
  - `packages/kernel/src/inline-think.ts` extracts thinking traces incrementally during streaming without leaking partial delimiters into visible assistant text.

## Compaction & Context Overflow Handling

- `packages/kernel/src/reasoning.ts` resolves safe reasoning adjustments and token caps during conversation compaction passes.
- `packages/runtime/src/engine/upstream-errors.ts` detects upstream context-window overflow responses across providers and normalizes them so the host triggers compaction cleanly instead of failing with opaque HTTP errors.
- Inside `@custgrav/hub`, `context/compaction.ts` and `context/token-estimator.ts` support configurable context stripping (`CONTEXT_STRIP_MODE`).

## Prompt Cache Affinity

### OpenAI Prompt Cache Key (v2 Domain)

In `packages/runtime/src/engine/prompt-cache.ts`, CustGrav derives a deterministic, privacy-preserving `prompt_cache_key` per conversation cascade using HMAC/SHA-256 namespaced to:

```text
custgrav:openai-prompt-cache-key:v2
```

Because the key domain rotated from v1 in v2.0.0, caches warm cleanly under the new `custgrav` namespace on the first turn after upgrading.

### Anthropic Cache Control & Post-2xx Compatibility Cache

- `packages/runtime/src/engine/translators/anthropic.ts` places `cache_control` breakpoints and respects provider-supported cache TTL parameters.
- When an upstream third-party Anthropic-compatible gateway accepts an HTTP `2xx` response but rejects or mishandles optional beta/compat fields (such as extended cache TTL or thinking parameters), `packages/kernel/src/compat-cache.ts` records a **bounded** opt-out entry so subsequent turns avoid repeated failures.
- In `@custgrav/hub`, `clearAnthropicCompatOptOuts()` resets these entries automatically on `server.close()`.

## Usage Normalization & Keepalive Filtering

- `packages/kernel/src/usage.ts` unifies cache read/write, reasoning, prompt, and completion token counters across OpenAI, Responses, Anthropic, Google, and Ollama payloads.
- SSE keepalive pings and empty comment frames are filtered cleanly without corrupting streamed tool calls or usage summaries.

## Related Documentation

- [Wire Protocols & Kernel Codecs](../architecture/wire-protocols.md)
- [Providers & Model Catalog](providers-and-models.md)
- [Compatibility Matrix](../reference/compatibility-matrix.md)

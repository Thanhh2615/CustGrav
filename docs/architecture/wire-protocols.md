# Wire Protocols & Kernel Codecs

**English** · [Tiếng Việt](../vi/architecture/wire-protocols.md) · [Docs Home](../index.md)

CustGrav translates between Google Antigravity's native Language Server traffic (JSON/SSE and Protobuf-framed payloads) and multiple upstream LLM APIs while eliminating behavioral drift between `@custgrav/runtime` and `@custgrav/hub`.

## Request Pipeline

1. **Ingress & Security Gate (`engine/server.ts`, `engine/loopback-security.ts`):** Accepts loopback requests, checks content size/decompression ceilings, extracts conversation identifiers, and validates local file references via `engine/file-resolver.ts`.
2. **Route & Model Resolution (`engine/cloud-code-routing.ts`, `engine/registry.ts`, `engine/subagent-routing.ts`):** Matches the requested model ID against enabled custom models (plus optional native subagent routing metadata) or forwards standard Google models via `engine/google-forwarder.ts`.
3. **Request Normalization (`@custgrav/kernel` + `engine/translators/`):**
   - `codecs/tools.ts` normalizes JSON Schema tool declarations and strips provider-incompatible properties.
   - `codecs/degraded-tools.ts` encodes/decodes fallback tool invocation blocks for providers without native structured tool calling.
   - `codecs/media.ts` and `translators/images.ts` validate and encode inline image parts cleanly.
   - `capabilities.ts` and `reasoning.ts` compute reasoning effort, thinking budget, and compaction overrides.
   - `prompt-cache.ts` computes the `custgrav:openai-prompt-cache-key:v2` affinity key when applicable.
4. **Execution & Streaming (`engine/request-executor.ts`, `engine/stream-pipeline.ts`):**
   - Streams SSE chunks incrementally with keepalive filtering (`usage.ts`).
   - Parses inline `<think>...</think>` segments incrementally (`inline-think.ts`).
   - Preserves `thoughtSignature` and `redactedThinking` across turns (`signatures.ts` and `engine/reasoning-replay.ts`).
   - Normalizes token usage including prompt, completion, reasoning, cache creation, and cache read counters (`usage.ts`).
5. **Catalog Injection (`engine/catalog-injector.ts`, `engine/protobuf-codec.ts`):** Merges enabled custom models into the host's model catalog response so they appear natively inside the Antigravity model picker with accurate display names, quotas, and capability badges.

## Shared Kernel Contracts

Keeping pure codecs inside `packages/kernel/src/` guarantees one authoritative implementation:

| Module | Consumers | Primary Invariant |
| --- | --- | --- |
| `capabilities.ts` | Runtime + Hub | Deterministic capability detection across model aliases |
| `reasoning.ts` | Runtime + Hub | Single `VALID_REASONING_EFFORTS` source of truth |
| `signatures.ts` | Runtime + Hub | Never fabricate or drop valid opaque thinking signatures |
| `inline-think.ts` | Runtime + Hub | Bounded stream parser; zero leaked partial XML tags |
| `usage.ts` | Runtime + Hub | Non-negative normalized token counters; filters keepalive frames |
| `compat-cache.ts` | Runtime + Hub | Bounded cache size; explicit reset hook on server shutdown |
| `codecs/google.ts` | Runtime + Hub | Lossless Gemini part/candidate framing |
| `codecs/ollama.ts` | Runtime + Hub | NDJSON chunk decoding & tool call normalization |
| `codecs/tools.ts` | Runtime + Hub | Strict schema sanitization without mutating caller objects |

## Hub Forwarding Consistency

In `@custgrav/hub` (`packages/hub/src/engine.ts`, `server.ts`, `adapters/anthropic.ts`):

- Inbound `/v1/messages`, `/v1/chat/completions`, `/v1/responses`, and Google routes convert to the internal hub turn shape, run provider priority selection and failover (`router.ts`), and stream normalized events back to the client.
- `thoughtSignature` and `redactedThinking` fields survive round-trip streaming through hub adapters.
- `clearAnthropicCompatOptOuts()` is invoked during `server.close()` so isolated tests and server restarts start clean.

## Related Documentation

- [System Overview](overview.md)
- [Reasoning Effort & Prompt Caching](../guides/reasoning-and-cache.md)
- [Compatibility Matrix](../reference/compatibility-matrix.md)

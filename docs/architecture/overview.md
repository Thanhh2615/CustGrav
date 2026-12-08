# System Overview

**English** · [Tiếng Việt](../vi/architecture/overview.md) · [Docs Home](../index.md)

CustGrav v2.0.0 is structured as a **4-package npm workspace monorepo** (`packages/*`) backed by a single root `package-lock.json` and published as a **single self-contained `custgrav` npm package** (`@custgrav/kernel` has zero runtime dependencies).

## Workspace Graph

```text
                    +-------------------+
                    |  @custgrav/kernel |  (Zero runtime deps; pure TS; ESM + CJS)
                    +---------+---------+
                              |
              +---------------+---------------+
              |                               |
              v                               v
   +--------------------+          +--------------------+
   | @custgrav/runtime  |          |   @custgrav/hub    |
   | (CJS, self-contained          | (ESM, node:sqlite, |
   |  ASAR + loopback)  |          |  offline Console)  |
   +--------------------+          +--------------------+
              ^                               ^
              |                               |
              +---------------+---------------+
                              |
                    +---------+---------+
                    |   @custgrav/cli   |  (`custgrav` unified binary)
                    +-------------------+
```

## Package Responsibilities

### 1. `@custgrav/kernel` (`packages/kernel/`)

Pure, side-effect-free protocol and reasoning logic shared across the entire repository:

- `capabilities.ts` — model family detection and capability matrices
- `reasoning.ts` — `VALID_REASONING_EFFORTS`, adaptive thinking, and compaction parameter resolvers
- `inline-think.ts` — incremental `<think>...</think>` stream parser
- `signatures.ts` — opaque thinking signature validation and replay helpers
- `usage.ts` — cross-provider token usage normalization and keepalive filtering
- `compat-cache.ts` — bounded post-2xx provider compatibility opt-out cache
- `codecs/` — pure wire codecs (`google.ts`, `ollama.ts`, `tools.ts`, `degraded-tools.ts`, `media.ts`, `types.ts`)

Dual-compiled to `dist/esm/` (vendored into `@custgrav/hub` via `sync-hub-kernel.mjs`) and `dist/cjs/` (vendored into `@custgrav/runtime` via `sync-kernel-dist.mjs`).

### 2. `@custgrav/runtime` (`packages/runtime/`)

Domain-grouped TypeScript modules compiled to CommonJS under `packages/runtime/dist/`:

- `vault/` — encrypted credential storage (`crypto-store.ts`), advisory file locking (`file-lock.ts`), model store (`model-store.ts`), schema validation (`schema-validator.ts`)
- `catalog/` — provider presets (`providers.ts`), manifest/identity/actions (`catalog-manifest.ts`, `model-identity.ts`, `model-actions.ts`, `model-management.ts`), delegation (`model-delegation.ts`), Cloudflare Workers AI setup (`workers-ai-setup.ts`)
- `fleet/` — Google OAuth pool (`google-oauth.ts`, `google-onboarding.ts`, `google-accounts.ts`, `google-native-client.ts`, `google-pool-policy.ts`, `google-access-errors.ts`) and Codex CLI local OAuth (`codex-auth.ts`)
- `engine/` — loopback HTTP proxy server (`server.ts`), request execution (`request-executor.ts`), prompt cache (`prompt-cache.ts`), upstream errors (`upstream-errors.ts`), HTTP helpers (`http-helpers.ts`), file resolver (`file-resolver.ts`), translators (`translators/{openai,openai-responses,anthropic,ollama,images,utils}.ts`), protobuf codec (`protobuf-codec.ts`), subagent routing, circuit breaker, diagnostics
- `host/` — Desktop hook (`desktop-hook.ts`), IPC bridge (`ipc-bridge.ts`), context-usage preload (`context-usage-preload.ts`), standalone loopback service (`loopback-service.ts`)
- `overlay/` — Electron renderer & standalone UI panels bundled into a single `dist/overlay.js`

### 3. `@custgrav/hub` (`packages/hub/`)

Optional centralized ESM server backed by native `node:sqlite`:

- `storage/` — SQLite schema (`db.ts`), request/session stores, path resolution (`data-paths.ts`), `.env` persistence (`settings.ts`)
- `providers/` — provider catalog, cache, plugin interface, registry, OpenCode endpoints, local server discovery
- `context/` — context injection, workspace context, compaction, token estimator
- `adapters/` — `openai`, `anthropic`, `google`, `groq`, `nvidia`, `opencode-go`, `zen`, `gateway-messages`, `gateway-responses`
- `support.ts` — **pure leaf utility module** (intentionally zero `logger.js` / `config.js` imports so tests and setup helpers can write `.env` before the `config` singleton initializes)
- `console/` — modular offline-first Web Console (`index.html`, `login.html`, `console.css`, `logo.png`, `js/*.js`)
- `templates/` — `context-full.md` and `context-lite.md`

### 4. `@custgrav/cli` (`packages/cli/`)

Unified executable (`bin.mjs`, exposed as `custgrav` via root `package.json`):

- `commands/` — `up`, `menu`, `zero-patch`, `manifest` (zero-dep manifest helpers enabling lazy-loading of `host.mjs`), `host`, `ide`, `ide-mcp`, `proxy`, `hub`, `models`, `doctor`, `workers-ai`
- `patcher/` — `runtime-patch`, `binary-patch`, `macos-clone`, `update-preflight`
- `mcp/` — `telemetry`, `delegation` stdio MCP servers
- `build/` — `sync-kernel-dist`, `sync-hub-kernel`, `bundle-overlay`, `integration-smoke`

## Self-Contained Build Pipeline

Because desktop `app.asar` and the published single npm package cannot rely on workspace symlinks inside `node_modules/@custgrav/kernel`:

1. `npm run kernel:build` compiles `@custgrav/kernel` to ESM and CJS.
2. `tsc` compiles `@custgrav/runtime` into `packages/runtime/dist/`.
3. `packages/cli/build/sync-kernel-dist.mjs` copies `packages/kernel/dist/cjs/**/*.js` into `packages/runtime/dist/kernel/` (LF-only) and rewrites every `require("@custgrav/kernel[/sub]")` call to a relative file path.
4. `packages/cli/build/bundle-overlay.mjs` compiles `overlay/` into one sandbox-safe `packages/runtime/dist/overlay.js`, **throws an error if any stray `dist/overlay/` directory is present** (CI independently asserts `packages/runtime/dist/overlay/` does not exist), writes deterministic `packages/runtime/dist/build-info.js` (`{ version, commit: "", branch: "" }` by default; opt-in `CUSTGRAV_RELEASE_COMMIT` / `CUSTGRAV_RELEASE_BRANCH`), and generates deterministic LF-only `packages/runtime/dist/manifest.json` (`{ version: 1, files: [{ path, sha256 }] }`).
5. `npm run hub:build` compiles `@custgrav/hub` into `packages/hub/dist/` and runs `packages/cli/build/sync-hub-kernel.mjs` to copy `packages/kernel/dist/esm/**/*.js` into `packages/hub/dist/kernel/` (LF-only) and rewrite all static/dynamic `@custgrav/kernel` imports to relative `.js` paths.

## Related Documentation

- [Wire Protocols & Kernel Codecs](wire-protocols.md)
- [Host Injection Seam](host-injection-seam.md)
- [Security Model](security-model.md)

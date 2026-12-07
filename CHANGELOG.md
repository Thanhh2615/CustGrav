# Changelog

All notable changes to **CustGrav** are documented in this file.

## [2.0.0] — Modular Workspace Architecture & Independent Release

### Breaking Changes
- **Monorepo Layout:** Split flat source/gateway trees into four `npm` workspaces under `packages/`: `@custgrav/kernel`, `@custgrav/runtime`, `@custgrav/hub`, and `@custgrav/cli` with a single root `package-lock.json`.
- **Node.js Requirement:** Raised minimum supported runtime to **Node.js >= 22.13.0** (native `node:sqlite`).
- **Unified CLI & Shell Wrapper Removal:** Replaced loose `scripts/*.mjs` files and platform shell wrappers with `custgrav` (`packages/cli/bin.mjs`).
- **Clean-Break Runtime Namespaces:** Rotated installer state home (`custgrav`), environment override (`CUSTGRAV_STATE_DIR`), OpenAI prompt cache key domain (`custgrav:openai-prompt-cache-key:v2`), loopback bridge session token (`custgrav-session-token`), and internal runtime directory (`dist/custgrav/` inside patched desktop archives). See [docs/guides/upgrading-to-v2.md](docs/guides/upgrading-to-v2.md).
- **Build Manifest Integrity:** Replaced the static hardcoded build-file list with a generated SHA-256 `packages/runtime/dist/manifest.json` verified during `host` preflight and `doctor` diagnostics.
- **Unshipped Legacy Shell Removal:** Removed unused desktop vendor shell scaffolding and dropped `electron-updater` and `shell-env` dependencies while keeping IPC bridge sender validation tests intact.

### Added
- **`@custgrav/kernel`:** Strict TypeScript (`strict: true`) dual ESM+CJS shared package containing pure protocol codecs (Google, Ollama, media, tool calls, degraded tool sanitizer), capability detection, reasoning effort validation, inline `<think>` parsing, signature sanitization, usage normalization, and bounded LRU `CompatOptOutCache` (max 256 entries, post-2xx only).
- **Modular Offline-First Web Console (`packages/hub/console/`):** Split the 209 KB inline HTML monolith into `index.html`, `console.css` (Slate & Teal design system with local system font stack), `login.html`, `logo.png` (`brand/logo.png`), and 8 modular vanilla JavaScript files under `console/js/`.
- **Hub Parity Fixes:** Wired shared `VALID_REASONING_EFFORTS` into Console API validation, forwarded `thoughtSignature` and `redactedThinking` across hub engine/server streams, and cleared Anthropic compatibility opt-outs on `server.close()`.
- **Bilingual Diátaxis Documentation (EN + VI):** Fresh 1:1 symmetric English (`docs/`) and Vietnamese (`docs/vi/`) documentation sets with automated parity and link checks.
- **Compliance & Provenance:** Added root `NOTICE` and `THIRD_PARTY_LICENSES/` for bundled MIT components (`antigravity-proxy` and `Chart.js`).

### Changed
- **Cohesive Runtime Engine:** Extracted `prompt-cache.ts`, `upstream-errors.ts`, `http-helpers.ts`, and `file-resolver.ts` from `engine/request-executor.ts` and `engine/server.ts`.
- **Grouped Hub Domain Modules:** Consolidated tiny hub helpers into `support.ts` (pure leaf module) and `auth.ts`, renamed `dashboard.ts` to `console-api.ts`, relocated context templates into `packages/hub/templates/`, and organized modules into `storage/`, `providers/`, and `context/`.
- **User-Agent:** Updated OpenCode header user-agent to `custgrav/2.0.0`.

## [1.0.0] — Initial Standalone Release

### Core Proxy & Protocol Translators
- **Multi-Protocol Translation:** Bidirectional Gemini wire proxy translating to **OpenAI Chat Completions**, **OpenAI Responses API**, **Anthropic Messages**, and **Gemini-compatible** endpoints with streaming, tool calling, prompt cache key affinity, and vision/image inputs.
- **Thought Signature & Reasoning Hygiene:** Multi-turn reasoning replay, reasoning effort routing, thought-signature sanitization, and AICode Mendel payload normalization.
- **Resilience & Security:** Per-model circuit breaker with half-open probe ownership tokens, configurable retries and fallback chains, loopback security checks (`Sec-Fetch-Site` / host validation), and OS-backed / AES-256-GCM credential encryption.
- **Subagent Routing:** Isolated `invoke_subagent` routing with support for `/btw` and forked conversations inheriting parent subagent tool history.

### Storage, CLI & MCP Tooling
- **Atomic Model Store:** File-locked persistence (`custom_models.json`) preventing concurrent write corruption.
- **CLI & Automation:** Terminal model management, diagnostics, desktop/IDE host adapters, update preflight verification, and Cloudflare Workers AI setup wizard.
- **MCP Servers:** Built-in telemetry and custom-model delegation MCP servers.

### Web Hub & Branding
- **Standalone Hub:** Centralized multi-provider routing, browser console, request/session history, replay, and cost estimation.
- **CustGrav Identity:** Dark-glass CustGrav logo (`brand/logo.png`), repository alignment with `Thanhh2615/CustGrav`, and English/Vietnamese documentation.

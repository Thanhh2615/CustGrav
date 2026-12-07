<p align="center">
  <img src="brand/logo.png" alt="CustGrav logo" width="96" height="96">
</p>

<h1 align="center">CustGrav</h1>

<p align="center">
  <strong>Independent multi-provider protocol proxy, routing hub, and desktop/IDE host manager for Google Antigravity.</strong>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.vi.md">Tiếng Việt</a> · <a href="docs/index.md">Documentation</a> · <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <code>Node &gt;= 22.13</code> · <code>npm workspaces</code> · <code>Apache-2.0</code> · <code>v2.0.0</code>
</p>

---

CustGrav lets you connect **OpenAI Chat Completions**, **OpenAI Responses**, **Anthropic Messages**, **Google Cloud Code / Gemini**, **Ollama**, **Cloudflare Workers AI**, **OpenRouter**, and custom OpenAI/Anthropic-compatible endpoints to Google Antigravity clients with zero third-party telemetry and zero external runtime dependencies beyond the workspace lockfile.

## Architecture at a Glance

CustGrav v2 is organized as a four-package `npm` workspace monorepo with strict unidirectional dependencies:

```mermaid
flowchart LR
  CLI["@custgrav/cli<br/>Unified CLI, patcher &amp; MCP"] --> RT["@custgrav/runtime<br/>Proxy engine, vault, fleet &amp; overlay"]
  CLI --> HUB["@custgrav/hub<br/>HTTP routing hub &amp; Web Console"]
  RT --> K["@custgrav/kernel<br/>Pure codecs, capabilities &amp; compat cache"]
  HUB --> K
```

| Workspace | Role | Output |
| --- | --- | --- |
| [`packages/kernel`](packages/kernel/package.json) | Pure, zero-I/O protocol codecs, capability detection, reasoning effort mapping, signature hygiene, usage normalization, and LRU post-2xx compat cache | Dual ESM + CJS (`strict: true`) |
| [`packages/runtime`](packages/runtime/package.json) | Local Gemini wire proxy, circuit breaker, Google account fleet failover, encrypted model vault, sandboxed renderer overlay, and host hooks | Self-contained `packages/runtime/dist/` + SHA-256 `manifest.json` |
| [`packages/hub`](packages/hub/package.json) | Authenticated multi-provider routing hub, SQLite request/session history, replay, cost analytics, and modular offline-first Web Console | `packages/hub/dist/` + `packages/hub/console/` |
| [`packages/cli`](packages/cli/package.json) | Single `custgrav` command dispatcher, transactional ASAR patcher, IDE configurator, diagnostics, and stdio MCP servers | `packages/cli/bin.mjs` |

## Key Capabilities

- **Multi-Protocol Wire Translation:** Full streaming and JSON translation across Gemini/Cloud Code, OpenAI Chat Completions, OpenAI Responses, Anthropic Messages (adaptive thinking, `output_config.effort`, prompt caching, PDF/image blocks), and Ollama.
- **Reasoning & Signature Hygiene:** Signed `thinking` / `redacted_thinking` replay, bounded per-block signature buffering, unsigned inline `<think>` filtering, and independent compaction reasoning effort overrides.
- **Resilience & Security by Default:** Per-model circuit breakers, retry/fallback chains, bounded streaming/error decompression, loopback host/origin validation, encrypted credential vault (`crypto-store`), and SSRF-safe DNS-pinned webhooks.
- **Transactional Host Integration:** Verifies `packages/runtime/dist/manifest.json` SHA-256 checksums before patching, maintains verified external restore backups under `CUSTGRAV_STATE_DIR`, supports macOS `.app` cloning, and rejects symlinks/path traversal.
- **Modular Offline-First Web Console:** Manage provider keys, model alias matrices, reasoning effort, failover chains, live SSE logs, SQLite history replay, and cost estimates locally with zero external font CDNs.
- **Built-in MCP Servers:** Exposes `custgrav mcp telemetry` (proxy metrics and usage) and `custgrav mcp delegation` (`list_custom_models`, `delegate_to_model`).

## Quick Start

```bash
# 1. Install workspace dependencies (requires Node.js >= 22.13)
npm ci --ignore-scripts

# 2. Build kernel, self-contained runtime (+ manifest.json), and routing hub
npm run build
npm run hub:build

# 3. Inspect CLI commands and run read-only diagnostics
node packages/cli/bin.mjs --help
node packages/cli/bin.mjs doctor
```

Next steps:
- **Desktop app host:** `node packages/cli/bin.mjs host --check` then close the app and run `node packages/cli/bin.mjs host` ([guide](docs/start/desktop-host.md)).
- **IDE host:** `node packages/cli/bin.mjs ide apply` and `node packages/cli/bin.mjs proxy start` ([guide](docs/start/ide-host.md)).
- **Centralized Hub + Web Console:** `node packages/cli/bin.mjs hub start --foreground` ([guide](docs/start/remote-hub.md)).

## Verification

```bash
npm test                 # Vitest suite (@custgrav/kernel + @custgrav/runtime)
npm run hub:test         # Isolated Node test suite (@custgrav/hub)
npm run lint             # ESLint across packages/{kernel,runtime}
npm run test:integration # End-to-end proxy -> hub -> provider smoke test
```

## Documentation Hub

| Section | English | Tiếng Việt |
| --- | --- | --- |
| Start here | [docs/index.md](docs/index.md) · [Quickstart](docs/start/quickstart.md) | [docs/vi/index.md](docs/vi/index.md) · [Bắt đầu nhanh](docs/vi/start/quickstart.md) |
| Host setup | [Desktop](docs/start/desktop-host.md) · [IDE](docs/start/ide-host.md) · [Remote Hub](docs/start/remote-hub.md) | [Desktop](docs/vi/start/desktop-host.md) · [IDE](docs/vi/start/ide-host.md) · [Hub từ xa](docs/vi/start/remote-hub.md) |
| How-to guides | [Providers](docs/guides/providers-and-models.md) · [Reasoning & Cache](docs/guides/reasoning-and-cache.md) · [Google Fleet](docs/guides/google-fleet.md) · [Workers AI](docs/guides/workers-ai.md) · [Upgrading to v2](docs/guides/upgrading-to-v2.md) | [Nhà cung cấp](docs/vi/guides/providers-and-models.md) · [Reasoning & Cache](docs/vi/guides/reasoning-and-cache.md) · [Google Fleet](docs/vi/guides/google-fleet.md) · [Workers AI](docs/vi/guides/workers-ai.md) · [Nâng cấp lên v2](docs/vi/guides/upgrading-to-v2.md) |
| Architecture | [Overview](docs/architecture/overview.md) · [Wire Protocols](docs/architecture/wire-protocols.md) · [Host Seam](docs/architecture/host-injection-seam.md) · [Security](docs/architecture/security-model.md) | [Tổng quan](docs/vi/architecture/overview.md) · [Giao thức wire](docs/vi/architecture/wire-protocols.md) · [Điểm ghép host](docs/vi/architecture/host-injection-seam.md) · [Bảo mật](docs/vi/architecture/security-model.md) |
| Reference | [CLI](docs/reference/cli.md) · [Config Schema](docs/reference/config-schema.md) · [MCP Tools](docs/reference/mcp-tools.md) · [Compatibility](docs/reference/compatibility-matrix.md) | [CLI](docs/vi/reference/cli.md) · [Schema cấu hình](docs/vi/reference/config-schema.md) · [Công cụ MCP](docs/vi/reference/mcp-tools.md) · [Tương thích](docs/vi/reference/compatibility-matrix.md) |

## License & Attribution

Licensed under the **Apache License 2.0** ([LICENSE](LICENSE)). Third-party component attributions and bundled MIT license texts are documented in [NOTICE](NOTICE) and `THIRD_PARTY_LICENSES/`.

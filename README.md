<p align="center">
  <img src="brand/logo.png" alt="CustGrav logo" width="96" height="96">
</p>

<h1 align="center">CustGrav</h1>

<p align="center">
  <strong>Independent multi-provider protocol proxy, routing hub, and desktop/IDE host manager for Google Antigravity.</strong>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.vi.md">Tiếng Việt</a> · <a href="docs/index.md">Documentation</a> · <a href="CHANGELOG.md">Changelog</a> · <a href="SECURITY.md">Security</a>
</p>

<p align="center">
  <code>Node &gt;= 22.13</code> · <code>npm workspaces</code> · <code>Apache-2.0 (Hub: MIT)</code> · <code>v2.0.0</code>
</p>

---

CustGrav lets you connect **OpenAI Chat Completions**, **OpenAI Responses**, **Anthropic Messages**, **Google Cloud Code / Gemini**, **Ollama**, **Cloudflare Workers AI**, **OpenRouter**, and custom OpenAI/Anthropic-compatible endpoints to Google Antigravity clients with zero third-party telemetry. It ships as a **single self-contained `custgrav` npm package** with prebuilt runtime and hub bundles (and zero external dependencies in `@custgrav/kernel`).

## Architecture at a Glance

CustGrav v2 is organized as a four-package `npm` workspace monorepo with strict unidirectional dependencies:

```mermaid
flowchart LR
  CLI["@custgrav/cli<br/>Unified CLI, patcher &amp; MCP"] --> RT["@custgrav/runtime<br/>Proxy engine, vault, fleet &amp; overlay"]
  CLI --> HUB["@custgrav/hub<br/>HTTP routing hub &amp; Web Console"]
  RT --> K["@custgrav/kernel<br/>Pure codecs, capabilities &amp; compat cache"]
  HUB --> K
```

| Workspace | Role | Output | License |
| --- | --- | --- | --- |
| [`packages/kernel`](packages/kernel/package.json) | Pure, zero-I/O protocol codecs, capability detection, reasoning effort mapping, signature hygiene, usage normalization, and LRU post-2xx compat cache | Dual ESM + CJS (`strict: true`) | Apache-2.0 |
| [`packages/runtime`](packages/runtime/package.json) | Local Gemini wire proxy, circuit breaker, Google account fleet failover, encrypted model vault, sandboxed renderer overlay, and host hooks | Self-contained `packages/runtime/dist/` + SHA-256 `manifest.json` | Apache-2.0 |
| [`packages/hub`](packages/hub/package.json) | Authenticated multi-provider routing hub, SQLite request/session history, replay, cost analytics, and modular Web Console | Self-contained `packages/hub/dist/` (vendored ESM kernel) + `packages/hub/console/` | MIT |
| [`packages/cli`](packages/cli/package.json) | Single `custgrav` command dispatcher, transactional ASAR patcher, IDE configurator, diagnostics, and stdio MCP servers | `packages/cli/bin.mjs` | Apache-2.0 |

## Key Capabilities

- **Friendly CLI & Quick Overlay Controls:** Run `custgrav up` for one-command host auto-detection/patching, proxy reload, and `doctor` diagnostics (plus automatic stale-build checks in source checkouts), or type `custgrav` / `custgrav menu` in a terminal for a guided quick-action menu; manage models, `Sync`, inline `Orchestrator`/`Executor`/`Swarm` toggles + row `Swarm` badge pills, glass hover tooltips, quick `Restart`, and opt-in upstream update checks inside **Settings → Models & Usage**.
- **Native Roles & Swarm Synthesis:** Merge opted-in custom models into native Cloud Code (`listExperiments`) and AICode Mendel (`:fetchConfig`) role selectors with live catalog filtering, opt-in `swarmSuggestedModels` (merge-only into an existing upstream `native-swarm-suggested-models` flag, leaving explicit `/swarm` selectors untouched) and `swarmDefaultWorkerModel`, fail-closed `orchestrator_roles_config.json` controls, `--swarm-models` CLI parity, and the 4-tab **Roles & Swarm** modal (**Models**, **Swarm**, **Advanced**, **Preview**).
- **Zero-Hardcode Thinking Effort & Wire Translation:** Full streaming and JSON translation across Gemini/Cloud Code, OpenAI Chat Completions, OpenAI Responses (with background-task reasoning effort guard), Anthropic Messages (`output_config.effort`, adaptive thinking, prompt caching, PDF/image blocks), Ollama, and **Codex CLI local OAuth (`codex-local`)**, paired with 3-layer effort discovery and wire-duplicate deduplication.
- **Reasoning & Signature Hygiene:** Signed `thinking` / `redacted_thinking` replay, bounded per-block signature buffering, unsigned inline `<think>` filtering, and independent compaction reasoning effort overrides.
- **Resilience & Security by Default:** Per-model circuit breakers, retry/fallback chains, bounded streaming/error decompression, loopback host/origin validation, encrypted credential vault (`crypto-store`), strict `file://` path/symlink/MIME guards, secret log scrubbing, default CLI `#token=` redaction (`--show-token` to opt in), and SSRF-safe DNS-pinned webhooks.
- **Transactional Host Integration & Zero-Patch Fallback:** Verifies `packages/runtime/dist/manifest.json` SHA-256 checksums before patching, maintains verified external restore backups under `CUSTGRAV_STATE_DIR`, supports macOS `.app` cloning, and offers an opt-in Zero-Patch IDE mode (`custgrav zero-patch`).
- **Modular Web Console:** Manage provider keys, model alias matrices, reasoning effort, failover chains, live SSE logs, SQLite history replay, and cost estimates locally with zero external font CDNs and vendored Chart.js `v4.4.7` (optional provider SVG icons are pinned to `simple-icons@16.40.0` with `referrerpolicy="no-referrer"`).
- **Built-in MCP Servers:** Exposes `custgrav mcp telemetry` (proxy metrics and usage) and `custgrav mcp delegation` (`list_custom_models`, `delegate_to_model`).

## Quick Start

Requires **Node.js `>= 22.13.0`**.

### Option A: Install from npm (Recommended)

```bash
# Install globally as a single self-contained package
npm i -g custgrav

# Auto-detect your Antigravity host, apply config, reload proxy, and run diagnostics
custgrav up

# Or open the interactive numbered menu anytime in a terminal
custgrav menu
# (or run `npx custgrav` without installing globally)
npx custgrav
```

### Option B: Install from Source

```bash
# 1. Clone the repository
git clone https://github.com/Thanhh2615/CustGrav.git
cd CustGrav

# 2. Install workspace dependencies with lifecycle scripts disabled
npm ci --ignore-scripts

# 3. Build kernel, self-contained runtime (+ manifest.json), and hub
npm run build
npm run hub:build

# 4. Run the one-command setup (or link `custgrav` globally via `npm link --ignore-scripts`)
npm run up
```

Alternative direct modes:
- **Desktop app host:** `custgrav host --check` then close the app and run `custgrav host` (or `custgrav up --mode desktop --launch`) ([guide](docs/start/desktop-host.md)).
- **IDE host:** `custgrav up --mode ide --launch` (or manual `custgrav ide apply` + `custgrav proxy restart`, plus opt-in `custgrav zero-patch`) ([guide](docs/start/ide-host.md)).
- **Centralized Hub + Web Console:** `custgrav hub start` or `custgrav hub start --foreground` ([guide](docs/start/remote-hub.md)).

## Verification

```bash
npm test                 # Vitest suite (@custgrav/kernel + @custgrav/runtime)
npm run hub:test         # Isolated Node test suite (@custgrav/hub)
npm run lint             # ESLint across packages/{kernel,runtime}
npm run format:check     # Prettier formatting check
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

## Disclaimer

CustGrav is an **independent open-source project** and is **not affiliated with, endorsed by, or sponsored by** Google LLC, OpenAI, or Anthropic. All product names, logos, and trademarks belong to their respective owners.

- **Local host patching risks:** Desktop mode patches your local installed `app.asar` bundle (which may invalidate code signatures until restored via `custgrav host --restore` or isolated via `custgrav host clone-mac` on macOS). Use Standalone IDE or Zero-Patch mode if you prefer not to modify desktop application archives.
- **Provider Terms of Service:** You are solely responsible for complying with the Terms of Service, acceptable use policies, quota rules, and billing terms of Google Antigravity and every upstream AI provider or OAuth session you connect.

## Security & Vulnerability Reporting

See [SECURITY.md](SECURITY.md) for supported versions, trust boundaries, and private disclosure instructions via GitHub Security Advisories.

## Credits & Acknowledgments

Special thanks to the open-source authors whose foundational architecture and ideas made **CustGrav** possible:

- **[vahapogut/antigravity-add-model](https://github.com/vahapogut/antigravity-add-model)** by **[Abdulvahap Ogut (`@vahapogut`)](https://github.com/vahapogut)** *([Apache License 2.0](https://github.com/vahapogut/antigravity-add-model/blob/main/LICENSE))* — CustGrav is an independent derivative work built upon the original proxy-patch architecture of `vahapogut/antigravity-add-model` (intercepting the internal Cloud Code API through a local proxy, minimal host hooks, and custom/local LLM provider integration). Thank you to the original author and contributors for pioneering the design and sharing it with the community. Per **Apache-2.0 Section 4**, this repository retains the full [Apache-2.0 license](LICENSE), attributes the upstream work, and documents our modifications (four-workspace v2 monorepo, unified `custgrav` CLI, security hardening, shared protocol kernel, hub integration, role/effort UI updates, and bilingual docs) in [NOTICE](NOTICE) and [CHANGELOG.md](CHANGELOG.md). CustGrav is not endorsed by or affiliated with the original author.
- **[12errh/antigravity-proxy](https://github.com/12errh/antigravity-proxy)** *(MIT License)* — Selected HTTP routing hub, provider discovery, dashboard, history, and pricing modules in `packages/hub` are adapted from this upstream project.
- **[Chart.js](https://github.com/chartjs/Chart.js)** v4.4.7 *(MIT License)* — Bundled analytics charting library used in the Web Console.

## License & Attribution

- Root package, `@custgrav/kernel`, `@custgrav/runtime`, and `@custgrav/cli`: **Apache License 2.0** ([LICENSE](LICENSE)).
- `@custgrav/hub` (`packages/hub/`): **MIT License** ([packages/hub/LICENSE](packages/hub/LICENSE)).
- Full upstream attribution notes and bundled MIT license texts: [NOTICE](NOTICE) and [THIRD_PARTY_LICENSES/](THIRD_PARTY_LICENSES/).

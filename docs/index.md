# CustGrav Documentation

**English** · [Tiếng Việt](vi/index.md) · [Repository Home](../README.md)

CustGrav documentation follows the **Diátaxis** framework so you can jump directly to getting started, completing a task, understanding the design, or checking exact specifications.

## Getting Started (Tutorials)

- [Quickstart](start/quickstart.md) — Install, build all workspaces, and verify your environment in under two minutes.
- [Desktop Host Setup](start/desktop-host.md) — Patch, verify, update, or cleanly restore a desktop Google Antigravity installation.
- [IDE Host Setup](start/ide-host.md) — Connect an Antigravity IDE host using the standalone loopback proxy without patching an ASAR archive.
- [Remote & Centralized Hub](start/remote-hub.md) — Run `@custgrav/hub` with authenticated SQLite history, failover routing, and the Web Console.

## How-To Guides

- [Providers & Model Catalog](guides/providers-and-models.md) — Configure OpenAI, Anthropic, Gemini, Ollama, OpenRouter, and custom compatible providers.
- [Reasoning Effort & Prompt Caching](guides/reasoning-and-cache.md) — Tune adaptive thinking, compaction overrides, Anthropic cache TTL, and OpenAI prompt cache affinity.
- [Google Account Fleet](guides/google-fleet.md) — Pool multiple Google OAuth accounts with quota-aware failover and cooldown policies.
- [Cloudflare Workers AI](guides/workers-ai.md) — Run the interactive setup wizard and validate Workers AI account URLs.
- [Upgrading to v2.0.0](guides/upgrading-to-v2.md) — Migrate smoothly from CustGrav v1 to the v2 workspace layout and rotated runtime namespaces.

## Architecture (Explanation)

- [System Overview](architecture/overview.md) — Four-package workspace graph, build pipeline, and self-contained runtime invariants.
- [Wire Protocols & Kernel Codecs](architecture/wire-protocols.md) — Request/response translation, tool normalization, signature replay, and post-2xx opt-out caching.
- [Host Injection Seam](architecture/host-injection-seam.md) — The exact three vendor hooks, sandboxed overlay bundling, and SHA-256 build manifest checks.
- [Security Model](architecture/security-model.md) — Credential encryption, loopback defenses, IPC sender checks, SSRF webhook pinning, and symlink guards.

## Reference

- [CLI Reference](reference/cli.md) — Complete `custgrav` command hierarchy, flags, and root `npm` script aliases.
- [Configuration Schema](reference/config-schema.md) — `custom_models.json` fields, hub `.env` keys, and runtime environment variables.
- [MCP Tools](reference/mcp-tools.md) — Stdio server invocation and tool schemas for `telemetry` and `delegation`.
- [Compatibility Matrix](reference/compatibility-matrix.md) — Supported platforms, Node.js versions, host layouts, and wire format feature matrix.

## Acknowledgments

Built upon and inspired by the original proxy-patch architecture of [vahapogut/antigravity-add-model](https://github.com/vahapogut/antigravity-add-model) by [Abdulvahap Ogut (`@vahapogut`)](https://github.com/vahapogut) (Apache-2.0), with hub modules adapted from [12errh/antigravity-proxy](https://github.com/12errh/antigravity-proxy) (MIT). See [NOTICE](../NOTICE) for full upstream attribution.

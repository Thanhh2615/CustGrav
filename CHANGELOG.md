# Changelog

All notable changes to **CustGrav** are documented in this file.

## [1.0.0] — Initial Standalone Release

### Core Proxy & Protocol Translators
- **Multi-Protocol Translation:** Bidirectional Gemini wire proxy translating to **OpenAI Chat Completions**, **OpenAI Responses API**, **Anthropic Messages**, and **Gemini-compatible** endpoints with streaming, tool calling, prompt cache key affinity, and vision/image inputs.
- **Thought Signature & Reasoning Hygiene:** Multi-turn reasoning replay, reasoning effort routing, thought-signature sanitization, and AICode Mendel payload normalization.
- **Resilience & Security:** Per-model circuit breaker with half-open probe ownership tokens, configurable retries and fallback chains, loopback security checks (`Sec-Fetch-Site` / host validation), and OS-backed / AES-256-GCM credential encryption.
- **Subagent Routing:** Isolated `invoke_subagent` routing with support for `/btw` and forked conversations inheriting parent subagent tool history.

### Storage, CLI & MCP Tooling
- **Atomic Model Store:** File-locked persistence (`custom_models.json`) preventing concurrent write corruption.
- **CLI & Automation:** `models:cli` for terminal model management, `doctor` diagnostics, `deploy` / `ide` adapters, `update:check` / `update:prepare` preflight scripts, and Cloudflare Workers AI setup wizard.
- **MCP Servers:** Built-in `telemetry:mcp` server for proxy/usage diagnostics and `model:mcp` server for custom-model delegation.

### Optional Web Gateway & Branding
- **Standalone Gateway:** Centralized multi-provider routing, browser dashboard, request/session history, replay, and cost estimation.
- **CustGrav Identity:** Official dark-glass CustGrav logo (`assets/custgrav-logo.png`), in-app update checker targeting `Thanhh2615/CustGrav`, and clean English/Vietnamese documentation.

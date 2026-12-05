<p align="center">
  <img src="assets/custgrav-logo.png" width="128" height="128" alt="CustGrav logo" style="border-radius: 24px;">
</p>

<h1 align="center">CustGrav</h1>

<p align="center">
  <strong>Custom AI Model Proxy, Multi-Provider Gateway &amp; Model Manager for Antigravity</strong><br>
  Route OpenAI, Anthropic, Gemini, OpenRouter, Cloudflare Workers AI, and local LLMs cleanly inside Antigravity Desktop &amp; Antigravity IDE.
</p>

<p align="center">
  <a href="https://github.com/Thanhh2615/CustGrav/actions/workflows/ci.yml"><img src="https://github.com/Thanhh2615/CustGrav/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="#quick-start"><img src="https://img.shields.io/badge/Node.js-22.13%2B-10B981?logo=nodedotjs&logoColor=white" alt="Node.js 22.13+"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/TypeScript-5.x-0284C7?logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-0F766E" alt="Apache License 2.0"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.vi.md">Tiếng Việt</a>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick Start</strong></a> ·
  <a href="#core-features">Core Features</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#cli--mcp-tooling">CLI &amp; MCP</a> ·
  <a href="#optional-web-gateway">Gateway</a> ·
  <a href="#documentation">Docs</a>
</p>

---

**CustGrav** is a local translation proxy, model manager, and optional web gateway built in TypeScript for Antigravity Desktop and Antigravity IDE. It lets you configure external API providers and local inference servers alongside native models, manage them from Antigravity's Settings UI or terminal (`models:cli`), and inspect live proxy diagnostics through built-in MCP tooling.

> [!IMPORTANT]
> **Desktop vs. IDE:** Standalone Antigravity Desktop uses the additive installer (`scripts/deploy.mjs`) with versioned backups and automatic rollback. Antigravity IDE (VS Code-based) uses a reversible settings adapter (`scripts/ide.mjs`) and standalone local proxy. Review [docs/compatibility.md](docs/compatibility.md) before installing.

> [!WARNING]
> **Terms of Service Notice:** CustGrav is an independent, unofficial tool and is not affiliated with or endorsed by Google. It intercepts local Cloud Code traffic to inject custom models and route external provider requests. Review Google's current terms for Antigravity and use this tool at your own discretion.

---

## Core Features

| Module | What CustGrav Provides |
| --- | --- |
| **Protocol Translators** | Translates Antigravity's Gemini wire protocol to **OpenAI Chat Completions**, **OpenAI Responses API**, **Anthropic Messages**, and **Gemini-compatible** endpoints with streaming, tool calling, prompt cache key affinity, and vision/image inputs. |
| **Reasoning &amp; Sanitization** | Multi-turn reasoning replay, reasoning effort routing, thought-signature sanitization (`thoughtSignatureSanitizer.ts`), and AICode Mendel payload normalization. |
| **Resilience &amp; Security** | Per-model circuit breaker with half-open probe permits, configurable retries &amp; fallback chains, loopback trust boundary (`loopbackSecurity.ts`), file-locked atomic storage, and OS-backed / AES-256-GCM credential encryption. |
| **Subagent &amp; Role Routing** | Isolated routing for `invoke_subagent` (including `/btw` and forked conversations), opt-in Orchestrator/Executor role injection (`nativeRoles`), and MCP task delegation. |
| **Discovery &amp; Diagnostics** | Live provider catalog fetching, local server discovery (Ollama, LM Studio, vLLM, llama.cpp), explicit generation probes, and latency/token usage telemetry. |
| **CLI &amp; MCP Servers** | Terminal model manager (`models:cli`), diagnostics (`doctor`), telemetry MCP (`telemetry:mcp`), and custom-model delegation MCP (`model:mcp`). |
| **Optional Web Gateway** | Standalone local/remote gateway with browser dashboard, request/session history, replay, fallback chains, and cost estimates. |

---

## Architecture

```mermaid
flowchart LR
    Client["Antigravity Desktop / IDE"] --> Proxy["CustGrav Local Proxy"]
    Proxy --> Translators["Protocol Translators &amp; Sanitizers<br/>(OpenAI Chat/Responses · Anthropic · Gemini)"]
    Proxy --> Native["Native Google Models (Passthrough)"]
    Translators --> Cloud["Hosted Providers<br/>(OpenAI · Anthropic · OpenRouter · Workers AI)"]
    Translators --> Local["Local Inference<br/>(Ollama · LM Studio · vLLM · llama.cpp)"]
    Proxy --> Gateway["Optional CustGrav Gateway"]
    Gateway --> Cloud
    Gateway --> Local
    Dashboard["Web Dashboard &amp; History"] --- Gateway
    Tools["CLI (models:cli) &amp; MCP (telemetry:mcp)"] -.-> Proxy
```

---

## Quick Start

### Prerequisites
- **Node.js 22.13+** and **Git**
- **Antigravity Desktop** (standalone Electron app) or **Antigravity IDE**

### 1. Clone &amp; Build

```sh
git clone https://github.com/Thanhh2615/CustGrav.git
cd CustGrav
npm ci --ignore-scripts
npm run build
```

### 2. Standalone Antigravity Desktop

Close Antigravity and its language server first, then verify compatibility and deploy:

```sh
node scripts/deploy.mjs --check
node scripts/deploy.mjs
```

Pass `--resources "/path/to/Antigravity/resources"` if automatic detection cannot locate your installation. Platform wrappers (`./deploy.ps1`, `bash deploy.sh`, `bash deploy_linux.sh`) accept the same flags.

### 3. Antigravity IDE (VS Code-based)

```sh
npm run ide:check -- --resources "/path/to/Antigravity IDE/resources"
npm run ide:apply -- --resources "/path/to/Antigravity IDE/resources"
npm run proxy:start -- --open
npm run ide:launch -- --resources "/path/to/Antigravity IDE/resources"
```

Using the VS Code extension instead? See [docs/vscode.md](docs/vscode.md).

---

## Supported Providers

| Category | Built-in Presets (`src/providers.ts`) |
| --- | --- |
| **Multi-Model Routers** | OpenRouter, Together AI, Hugging Face Inference Providers, Fireworks AI, SiliconFlow, Novita AI |
| **Hosted APIs** | OpenAI (Chat &amp; Responses), Anthropic, Google Gemini, DeepSeek, Groq, Mistral, xAI, Cerebras, SambaNova, Alibaba Cloud Model Studio, NVIDIA NIM, Cloudflare Workers AI |
| **Local Servers** | Ollama, LM Studio, llama.cpp, vLLM, LocalAI, TabbyAPI, Text Generation WebUI |
| **Custom Endpoints** | LiteLLM, custom OpenAI/Anthropic-compatible APIs, or CustGrav Gateway |

---

## CLI &amp; MCP Tooling

| Command | Description |
| --- | --- |
| `npm run doctor` | Check build status, model store integrity, and local services (`--json` supported) |
| `npm run models:cli` | Manage saved custom models directly from the terminal |
| `npm run telemetry:mcp` | Start the MCP server for proxy diagnostics and token usage overview |
| `npm run model:mcp` | Start the MCP server for delegating tasks to custom models |
| `npm run workers-ai:setup -- wizard` | Interactive Cloudflare Workers AI token &amp; model setup |
| `npm run patch:check` / `npm run patch:restore` | Verify installation compatibility or restore original backups |
| `npm run update:check` / `npm run update:prepare` | Preflight checks and clean teardown before updating Antigravity |
| `npm run proxy:start` / `proxy:stop` / `proxy:status` | Control the local proxy background service |

---

## Optional Web Gateway

Run the standalone gateway when you want centralized routing, a browser dashboard, request history, or remote access over SSH:

```sh
npm run gateway:install
npm run gateway:build
npm run gateway -- setup --non-interactive
npm run gateway -- start
```

Open **http://127.0.0.1:51001** to configure providers and model aliases, then connect Desktop's **Remote gateway** settings to `http://127.0.0.1:51000` using the token printed during setup. See [gateway/README.md](gateway/README.md) for SSH tunneling and lifecycle commands.

---

## Security &amp; Data Storage

- **Atomic Model Store:** Stored in `~/.gemini/antigravity/custom_models.json` with file-level locking to prevent concurrent write corruption.
- **Encrypted Credentials:** API keys, custom headers, gateway tokens, and OAuth credentials use OS-backed encryption with AES-256-GCM fallback (`~/.gemini/antigravity/.model-credentials-key`).
- **Secret-Free Exports:** Exported configurations automatically omit all stored credentials so presets can be shared safely.
- **Safe Recovery:** Run `npm run patch:restore -- --resources "/path/to/Resources"` at any time to restore the original Antigravity backup.

---

## Documentation

| Guide | Topic |
| --- | --- |
| [docs/configuration.md](docs/configuration.md) | Model configuration fields, reasoning/compaction controls, and credential handling |
| [docs/providers.md](docs/providers.md) | Provider presets, model discovery, and fallback chains |
| [docs/ide.md](docs/ide.md) | Antigravity IDE integration, MCP delegation, and recovery |
| [docs/compatibility.md](docs/compatibility.md) | Supported app layouts, updates, backups, and troubleshooting |
| [docs/workers-ai-setup.md](docs/workers-ai-setup.md) | Cloudflare Workers AI setup wizard and token rotation |
| [gateway/README.md](gateway/README.md) | Gateway setup, web dashboard, and remote access |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

---

## Development &amp; Testing

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run lint
```

For gateway and integration smoke tests:

```sh
npm run gateway:install
npm run gateway:build
npm run gateway:test
npm run test:integration
```

---

## License

Licensed under the **[Apache License 2.0](LICENSE)**. Third-party gateway components retain their [MIT License](gateway/LICENSE.upstream) and [provenance notes](gateway/UPSTREAM.md).

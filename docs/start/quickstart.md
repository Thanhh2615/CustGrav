# Quickstart

**English** · [Tiếng Việt](../vi/start/quickstart.md) · [Docs Home](../index.md)

This tutorial walks through installing CustGrav from **npm** (prebuilt single package) or from **source**, verifying your build, and running your first one-command setup.

## Prerequisites

- **Node.js `>= 22.13.0`** (provides native `node:sqlite` for `@custgrav/hub`)
- **npm `>= 10`** (supports `workspaces` for source builds)
- **Git** (required only when cloning from source)

Verify your Node version first:

```bash
node -v
```

## Option A: Install from npm (Recommended)

`custgrav` ships as a **single self-contained npm package** with prebuilt runtime (`packages/runtime/dist/` + SHA-256 `manifest.json`) and hub (`packages/hub/dist/` with vendored ESM `@custgrav/kernel`) artifacts:

```bash
# Install globally
npm i -g custgrav
custgrav --version

# Auto-detect your Antigravity host, apply config, reload proxy, and summarize doctor checks
custgrav up

# Or open the interactive numbered menu anytime in a terminal:
custgrav menu
```

To try CustGrav without installing globally:

```bash
npx custgrav
```

> **Prebuilt package note:** Inside an npm-installed package, `custgrav up` skips source mtime rebuild checks and rejects `--build` with `PREBUILT_PACKAGE`. To upgrade later, run `npm i -g custgrav@latest`.

## Option B: Install from Source

### 1. Clone and Install Dependencies

Clone the repository and install from the single root lockfile with lifecycle scripts disabled:

```bash
git clone https://github.com/Thanhh2615/CustGrav.git
cd CustGrav
npm ci --ignore-scripts
```

All four workspaces (`@custgrav/kernel`, `@custgrav/runtime`, `@custgrav/hub`, `@custgrav/cli`) share the root `node_modules/` tree.

### 2. Build the Workspaces

Build the protocol kernel and self-contained runtime (which emits `packages/runtime/dist/overlay.js`, deterministic `packages/runtime/dist/build-info.js`, and `packages/runtime/dist/manifest.json` with SHA-256 checksums):

```bash
npm run build
```

Also build `@custgrav/hub` (compiles TypeScript and vendors ESM `@custgrav/kernel` into `packages/hub/dist/kernel/`):

```bash
npm run hub:build
```

### 3. Link `custgrav` Once & Apply in One Command

Run `npm link --ignore-scripts` once so you can invoke `custgrav` directly instead of typing `node packages/cli/bin.mjs`:

```bash
npm link --ignore-scripts
custgrav --version
```

Run the single all-in-one command to check/rebuild stale source artifacts, auto-detect your IDE, Desktop, or Zero-Patch installation, apply changes, reload any running loopback proxy, and summarize health checks:

```bash
custgrav up
# Or via npm script without linking:
npm run up
```

Prefer guided choices without memorizing flags? Run `custgrav` with no arguments (or `custgrav menu` / `npm run menu`) in a terminal to open the interactive quick-action menu (apply/reload, launch Antigravity, open the browser Model Manager, assign Orchestrator/Executor roles, or run `doctor`).

### 4. Run the Test Suites (Source Checkouts)

```bash
npm test                 # Kernel + runtime unit and integration tests
npm run hub:test         # Isolated hub & Web Console suite
npm run lint             # ESLint across packages/{kernel,runtime}
npm run format:check     # Prettier formatting check
npm run test:integration # End-to-end proxy -> hub -> upstream smoke check
```

## Read-Only Diagnostics

At any time, verify that every compiled module matches `manifest.json` and inspect existing model configuration without modifying any file:

```bash
custgrav doctor
custgrav doctor --json
```

(From an unlinked source checkout, replace `custgrav` with `node packages/cli/bin.mjs`.)

## Choose Your Deployment Mode

| Mode | Best For | Next Guide |
| --- | --- | --- |
| Desktop Host Patch | Injecting the in-app model manager overlay and proxy hook into desktop Google Antigravity | [Desktop Host Setup](desktop-host.md) |
| Standalone IDE Host | Routing an unpacked IDE client through a fixed loopback proxy port without touching ASAR | [IDE Host Setup](ide-host.md) |
| Zero-Patch IDE Fallback | Opt-in IDE fallback via settings + process environment variables with zero IDE binary/JS edits | [IDE Host Setup](ide-host.md#zero-patch-fallback-mode-opt-in) |
| Centralized Hub | Sharing provider keys, fallback matrices, SQLite history, and Web Console across clients | [Remote & Centralized Hub](remote-hub.md) |

## Disclaimer, Security & License

CustGrav is an independent open-source project and is **not affiliated with, endorsed by, or sponsored by** Google LLC, OpenAI, or Anthropic. Patching a local host modifies installed application files (reversible via `custgrav host --restore`); always respect Google Antigravity and upstream provider Terms of Service.

- Security policy: [SECURITY.md](../../SECURITY.md)
- License scope: Root / CLI / kernel / runtime under **Apache-2.0** ([LICENSE](../../LICENSE)); `packages/hub` (`@custgrav/hub`) under **MIT** ([packages/hub/LICENSE](../../packages/hub/LICENSE)). Third-party attributions: [NOTICE](../../NOTICE) and [THIRD_PARTY_LICENSES/](../../THIRD_PARTY_LICENSES/).

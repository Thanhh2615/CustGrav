# Quickstart

**English** · [Tiếng Việt](../vi/start/quickstart.md) · [Docs Home](../index.md)

This tutorial walks through installing dependencies, compiling every workspace, and confirming your CustGrav build is ready.

## Prerequisites

- **Node.js `>= 22.13.0`** (provides native `node:sqlite` for `@custgrav/hub`)
- **npm `>= 10`** (supports `workspaces`)
- **Git** (optional, for cloning from source)

Verify your Node version first:

```bash
node -v
```

## 1. Install Dependencies

Install from the single root lockfile with lifecycle scripts disabled:

```bash
npm ci --ignore-scripts
```

All four workspaces (`@custgrav/kernel`, `@custgrav/runtime`, `@custgrav/hub`, `@custgrav/cli`) share the root `node_modules/` tree.

## 2. Build the Workspaces

Build the protocol kernel and self-contained runtime (which emits `packages/runtime/dist/overlay.js` and `packages/runtime/dist/manifest.json` with SHA-256 checksums):

```bash
npm run build
```

If you plan to use the centralized routing hub or Web Console, also build `@custgrav/hub`:

```bash
npm run hub:build
```

## 3. Run Read-Only Diagnostics

Check that every compiled module matches `manifest.json` and inspect existing model configuration without modifying any file:

```bash
node packages/cli/bin.mjs doctor
```

For machine-readable output:

```bash
node packages/cli/bin.mjs doctor --json
```

## 4. Optional Global Binary Link

If you prefer calling `custgrav` directly instead of `node packages/cli/bin.mjs`:

```bash
npm link --ignore-scripts
custgrav --version
```

## 5. Run the Test Suites

```bash
npm test                 # Kernel + runtime unit and integration tests
npm run hub:test         # Isolated hub & Web Console suite
npm run test:integration # End-to-end proxy -> hub -> upstream smoke check
```

## Choose Your Deployment Mode

| Mode | Best For | Next Guide |
| --- | --- | --- |
| Desktop Host Patch | Injecting the in-app model manager overlay and proxy hook into desktop Google Antigravity | [Desktop Host Setup](desktop-host.md) |
| Standalone IDE Host | Routing an unpacked IDE client through a fixed loopback proxy port without touching ASAR | [IDE Host Setup](ide-host.md) |
| Centralized Hub | Sharing provider keys, fallback matrices, SQLite history, and Web Console across clients | [Remote & Centralized Hub](remote-hub.md) |

# Host Injection Seam

**English** · [Tiếng Việt](../vi/architecture/host-injection-seam.md) · [Docs Home](../index.md)

CustGrav deliberately keeps **zero vendor Electron shell copies** in this repository. Instead, Desktop integration inserts three minimal, reversible hooks into the installed Google Antigravity `app.asar` and places all compiled runtime files inside a single isolated directory: `dist/custgrav/`.

## The Three Vendor Hook Points

Implemented in `packages/cli/patcher/runtime-patch.mjs` and verified before writing:

| Vendor Entry Point (inside `app.asar`) | Injected Behavior |
| --- | --- |
| `dist/main.js` | Loads `./custgrav/host/desktop-hook.js` to register loopback proxy bootstrap and hardened IPC handlers (`ipc-bridge.ts`). |
| `dist/languageServer.js` | Routes the host's language server upstream flags (`--cloud`, `--api`, `--inference`, `--csrf`) toward CustGrav's ephemeral `127.0.0.1` proxy port. |
| `dist/preload.js` | Loads `./custgrav/host/context-usage-preload.js` and injects the sandbox-safe renderer overlay bundle (`./custgrav/overlay.js`). |

All vendor filenames (`dist/main.js`, `dist/languageServer.js`, `dist/preload.js`, `dist/lsDefaults.js`) and real Google Antigravity environment tokens (`ANTIGRAVITY_SERVER_CSRF_TOKEN`, `ANTIGRAVITY_SELF_PID`, `ANTIGRAVITY_VSCODE_HOST`, `ANTIGRAVITY_INTERNAL_ONLY`, `ANTIGRAVITY_AUTH_SUCCESS_APP`, `antigravity-multi-conversation-layout-v3-`) are preserved untouched because they are part of the external host contract.

## SHA-256 Build Manifest (`dist/manifest.json`)

Rather than maintaining a fragile hardcoded list of build files, `packages/cli/build/bundle-overlay.mjs` emits deterministic, LF-only `packages/runtime/dist/build-info.js` (`{ version, commit: "", branch: "" }` unless opt-in `CUSTGRAV_RELEASE_COMMIT` / `CUSTGRAV_RELEASE_BRANCH` are provided) and `packages/runtime/dist/manifest.json`:

```json
{
  "version": 1,
  "files": [
    { "path": "catalog/catalog-manifest.js", "sha256": "..." },
    { "path": "host/desktop-hook.js", "sha256": "..." },
    { "path": "overlay.js", "sha256": "..." }
  ]
}
```

Before copying anything into `app.asar` (and during `custgrav doctor`), `verifyBuildManifest()` (in zero-dep `packages/cli/commands/manifest.mjs`, re-exported by `host.mjs`) checks:

1. `manifest.json` exists, parses cleanly, and declares `version: 1`.
2. Every `path` is strictly relative, normalized, and cannot traverse outside `packages/runtime/dist/` (rejects `..`, absolute paths, and null bytes).
3. Every listed file exists on disk and its SHA-256 digest matches exactly.

In addition, `bundle-overlay.mjs` **throws an error during build** if a stray `packages/runtime/dist/overlay/` directory is found (all renderer UI ships inside `dist/overlay.js`), and CI independently verifies both the absence of `dist/overlay/` and a 1:1 file-list + SHA-256 match between disk and `manifest.json`.

## Line-Ending & Self-Containment Invariants

- Every JS and JSON artifact under `packages/runtime/dist/` uses **LF (`\n`) only** so manifests and builds are identical across Windows, Linux, and macOS.
- Zero runtime `require("@custgrav/kernel...")` calls remain inside `packages/runtime/dist/`; all references point to vendored files under `packages/runtime/dist/kernel/`.

## Backup, Preflight & Rollback

- Backups of unmodified `app.asar` live under the OS local state folder `custgrav` (override with `CUSTGRAV_STATE_DIR`), outside the repo tree.
- `custgrav host --check` performs full signature verification without touching disk.
- `custgrav host update check --resources <path>` / `prepare --resources <path>` detects vendor version drift before an in-place upgrade (**Windows-only**; returns `PROCESS_CHECK_UNAVAILABLE` on macOS/Linux).
- `custgrav host --restore` atomically restores the verified vendor backup.
- On macOS, `custgrav host clone-mac` isolates patching inside a separate `.app` copy so the original vendor bundle stays untouched.

## Related Documentation

- [Desktop Host Setup](../start/desktop-host.md)
- [System Overview](overview.md)
- [Security Model](security-model.md)

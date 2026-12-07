# Desktop Host Setup

**English** · [Tiếng Việt](../vi/start/desktop-host.md) · [Docs Home](../index.md)

This tutorial covers patching, verifying, updating, and restoring a desktop **Google Antigravity** installation using the unified `custgrav` CLI.

> **Prerequisite:** Build the runtime first with `npm run build` so `packages/runtime/dist/manifest.json` and `packages/runtime/dist/overlay.js` are present and verified.

## 1. Dry-Run Inspection (`--check`)

Inspect the detected installation path, archive layout, and vendor hook signatures without altering any file:

```bash
node packages/cli/bin.mjs host --check
```

If Google Antigravity is installed in a non-default location, pass `--resources <path>` (or set `ANTIGRAVITY_IDE_RESOURCES` / `ANTIGRAVITY_INSTALL_ROOT`):

```bash
node packages/cli/bin.mjs host --check --resources "C:\path\to\Antigravity\resources"
```

## 2. Apply the Desktop Patch

Close every running Google Antigravity window before patching, then run:

```bash
node packages/cli/bin.mjs host
```

What `custgrav host` does:

1. Verifies every file listed in `packages/runtime/dist/manifest.json` against its SHA-256 digest and rejects path-traversal entries.
2. Creates a backup of the unmodified vendor `app.asar` inside the OS local state directory (`custgrav`, overridable via `CUSTGRAV_STATE_DIR`).
3. Extracts the archive to a temporary workspace, injects the three minimal vendor hooks (`main.js`, `languageServer.js`, `preload.js`), copies the self-contained runtime into `dist/custgrav/`, and repacks `app.asar`.
4. Leaves `~/.gemini/antigravity/custom_models.json` untouched if it already exists.

### Optional: macOS Safe App Clone

To avoid mutating the original signed `/Applications/Antigravity.app` bundle on macOS, clone and patch a separate copy:

```bash
node packages/cli/bin.mjs host clone-mac --source /Applications/Antigravity.app --target ~/Applications/Antigravity-CustGrav.app
```

Add `--sign` / `--verify` flags as needed for local code-signing policies (see [CLI Reference](../reference/cli.md)).

### Optional: Language Server Binary Patch

For host releases that also require binary routing adjustment, inspect and opt in explicitly with `--patch-language-server`:

```bash
node packages/cli/bin.mjs host --check --patch-language-server
node packages/cli/bin.mjs host --patch-language-server
```

## 3. Open the In-App Model Manager

Launch Google Antigravity and click the **CustGrav** model manager trigger injected alongside the model picker. From the overlay you can:

- Add, edit, enable, disable, or probe custom models.
- Manage encrypted provider API keys stored locally in `~/.gemini/antigravity/`.
- Manage Google OAuth account pools and quota cooldowns.

## 4. Safe Host Upgrades

Before allowing Google Antigravity to auto-update, check and prepare the host archive:

```bash
node packages/cli/bin.mjs host update check
node packages/cli/bin.mjs host update prepare
```

After the vendor update finishes, re-run `node packages/cli/bin.mjs host --check` and then `node packages/cli/bin.mjs host`.

## 5. Cleanly Restore the Original Host

Close Google Antigravity and restore the backed-up vendor `app.asar`:

```bash
node packages/cli/bin.mjs host --restore
```

Run `node packages/cli/bin.mjs doctor` afterward to confirm the host state.

## Related Documentation

- [Host Injection Seam](../architecture/host-injection-seam.md)
- [Providers & Model Catalog](../guides/providers-and-models.md)
- [IDE Host Setup](ide-host.md)

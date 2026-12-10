# Desktop Host Setup

**English** · [Tiếng Việt](../vi/start/desktop-host.md) · [Docs Home](../index.md)

This tutorial covers patching, verifying, updating, and restoring a desktop **Google Antigravity** installation using the unified `custgrav` CLI.

> **Prerequisite:** If you installed from **npm** (`npm i -g custgrav`), `packages/runtime/dist/` is already prebuilt. If you run from a **source checkout**, build the runtime first with `npm run build` so `packages/runtime/dist/manifest.json` and `packages/runtime/dist/overlay.js` are present and verified.

## 1. Dry-Run Inspection (`--check`)

Inspect the detected installation path, archive layout, and vendor hook signatures without altering any file:

```bash
custgrav host --check
```

If Google Antigravity is installed in a non-default location, pass `--resources <path>` explicitly:

```bash
custgrav host --check --resources "C:\path\to\Antigravity\resources"
```

## 2. Apply the Desktop Patch

Close every running Google Antigravity window before patching, then run either the unified one-command flow or `host` directly:

```bash
custgrav up --mode desktop
# Or patch and launch the resolved Desktop binary immediately:
custgrav up --mode desktop --launch
# Or run host directly:
custgrav host
```

What `custgrav host` does:

1. Verifies every file listed in `packages/runtime/dist/manifest.json` against its SHA-256 digest and rejects path-traversal entries.
2. Creates a backup of the unmodified vendor `app.asar` inside the OS local state directory (`custgrav`, overridable via `CUSTGRAV_STATE_DIR`).
3. Extracts the archive to a temporary workspace, injects the three minimal vendor hooks (`main.js`, `languageServer.js`, `preload.js`), copies the self-contained runtime into `dist/custgrav/`, and repacks `app.asar`.
4. Leaves `~/.gemini/antigravity/custom_models.json` untouched if it already exists.

### Optional: macOS Safe App Clone

To avoid mutating the original signed `/Applications/Antigravity.app` bundle on macOS, clone and patch a separate copy:

```bash
custgrav host clone-mac --source /Applications/Antigravity.app --target ~/Applications/Antigravity-CustGrav.app
```

`clone-mac` accepts `--source <app>`, `--target <app>`, and `--help`, and automatically re-signs the cloned copy ad hoc (see [CLI Reference](../reference/cli.md)).

### Optional: Language Server Binary Patch

For host releases that also require binary routing adjustment, inspect and opt in explicitly with `--patch-language-server`:

```bash
custgrav host --check --patch-language-server
custgrav host --patch-language-server
```

## 3. Open the In-App Model Manager

Launch Google Antigravity and open **Settings → Models & Usage** where CustGrav injects its streamlined **Custom Models** manager alongside hover/focus tooltips:

- Click **Restart** at the top-right header anytime to relaunch Google Antigravity so catalog, runtime, and role changes take effect immediately.
- Add, edit, enable/disable, or duplicate models; hover any action button to read its behavior/charge tooltip without extra confirmation modals.
- Run 1-click inline row actions under **Configuration tools**: **Test**, **Test generation**, **Test tools**, **Sync** (refreshes thinking levels, vision, and token limits from the provider), **Orchestrator** / **Executor** role toggles, a **Swarm** badge pill and opt-in **Swarm** suggestion toggle, and **Effort variants**, plus inline **Discover local** probing and the 4-tab **Roles & Swarm** policy modal (**Models**, **Swarm**, **Advanced**, **Preview**; Swarm custom suggestions remain merge-only when the upstream host supplies `native-swarm-suggested-models`).
- Manage encrypted provider API keys stored locally in `~/.gemini/antigravity/`.
- Manage Google OAuth account pools and quota cooldowns in the **Google account fleet** section once at least one `google-cloudcode` model is configured.

### Optional: Overlay Upstream Update Check

Inside **Configuration tools**, the `CustGrav` (`Thanhh2615/CustGrav · main`) card provides an **opt-in** upstream update check (`storage:check-upstream-update` / `storage:apply-upstream-update`):

- **`Check update`:** Queries `https://api.github.com/repos/Thanhh2615/CustGrav/commits/main` only when you click it, without modifying local files.
- **`Auto-check`:** Opt-in checkbox (**off by default**). When enabled, checks GitHub every 6 hours while **Settings → Models & Usage** is open.
- **`Update now`:** Available only when `~/.gemini/antigravity/custgrav_install.json` (written by `custgrav up`) points to a clean local **GitHub source checkout** (`.git` present). It fetches `origin/main`, fast-forward updates, automatically runs `npm ci --ignore-scripts` whenever `package-lock.json` changed since the running build (failing cleanly with `LOCKFILE_INSTALL_FAILED` and a fallback command if installation fails), rebuilds, and spawns a detached helper script that waits for Antigravity to exit, re-applies `custgrav up --mode desktop --no-build --no-doctor` (preserving `--patch-language-server`), and relaunches only if patching exits with status `0`.
- **npm installations:** Prebuilt npm installs have no `.git` checkout, so automatic in-place pulling is disabled and the UI directs you to upgrade with `npm i -g custgrav@latest`.

## 4. Safe Host Upgrades (Windows Only)

Before allowing Google Antigravity to auto-update on **Windows**, check and prepare the host archive with the required `--resources <path>` flag:

```bash
custgrav host update check --resources "C:\path\to\Antigravity\resources"
custgrav host update prepare --resources "C:\path\to\Antigravity\resources"
```

> **Platform limitation:** `custgrav host update check|prepare` relies on Windows process inspection and is **Windows-only** — running it on macOS or Linux exits with `PROCESS_CHECK_UNAVAILABLE`. On macOS/Linux, close the app manually, run `custgrav host --restore` before upgrading Antigravity, then re-patch after the update completes.

After the vendor update finishes, re-run `custgrav host --check` and then `custgrav host`.

## 5. Cleanly Restore the Original Host

Close Google Antigravity and restore the backed-up vendor `app.asar`:

```bash
custgrav host --restore
```

Run `custgrav doctor` afterward to confirm the host state.

## Related Documentation

- [Host Injection Seam](../architecture/host-injection-seam.md)
- [Providers & Model Catalog](../guides/providers-and-models.md)
- [IDE Host Setup](ide-host.md)

# Upgrading to v2.0.0

**English** · [Tiếng Việt](../vi/guides/upgrading-to-v2.md) · [Docs Home](../index.md)

CustGrav v2.0.0 is a clean-break architectural release. Your existing model configuration at `~/.gemini/antigravity/custom_models.json` remains compatible, while installer state directories, CLI entry points, and internal runtime namespaces have moved to unified `custgrav` names.

## Summary of Breaking Changes

| Area | v1.x | v2.0.0 |
| --- | --- | --- |
| Minimum Node.js | 20 / 22 | **22.13.0+** |
| Repository layout | Flat source tree + nested gateway folder | 4 workspaces: `packages/{kernel,runtime,hub,cli}` |
| Lockfiles | Separate root & gateway lockfiles | Single root `package-lock.json` |
| Runtime build output | Root build folder + static file list | `packages/runtime/dist/` + SHA-256 `manifest.json` |
| CLI entry point | Standalone script files & platform wrappers | `custgrav` (`packages/cli/bin.mjs`) |
| State directory override | Legacy addon state env var | `CUSTGRAV_STATE_DIR` |
| Default installer state dir | Legacy vendor-prefixed state folder | `custgrav` (under OS local state/app-data dir) |
| Patched ASAR module dir | `dist/modelPatch/` | `dist/custgrav/` |
| OpenAI prompt cache domain | v1 namespace | `custgrav:openai-prompt-cache-key:v2` |
| Standalone browser token key | Legacy sessionStorage key | `custgrav-session-token` |
| Web Console assets | Monolithic `dashboard/index.html` | Modular `packages/hub/console/` (`index.html`, `console.css`, `js/*.js`) |

## Step-by-Step Upgrade

### 1. Restore Any v1 Desktop Patch First

Before pulling or installing v2, restore your desktop Google Antigravity installation with your **v1** checkout so the host archive returns to its pristine vendor bytes. (v2 does not consume v1 backup directories automatically.)

### 2. Update Node.js and Install Workspace Dependencies

Ensure `node -v` prints `v22.13.0` or higher, then run:

```bash
npm ci --ignore-scripts
npm run build
npm run hub:build
```

### 3. Update Environment Variables & Automation

- Replace any custom state-directory override variable with `CUSTGRAV_STATE_DIR`.
- Replace direct script invocations or shell wrapper calls with `custgrav <command>` (or the thin `npm run ...` aliases listed in [CLI Reference](../reference/cli.md)).
- If you registered the IDE delegation MCP server in v1, re-run `node packages/cli/bin.mjs ide mcp apply` so the IDE points to `packages/cli/mcp/delegation.mjs`.

### 4. Re-Apply Host Integration

For desktop hosts:

```bash
node packages/cli/bin.mjs host --check
# Close Google Antigravity, then:
node packages/cli/bin.mjs host
```

For IDE hosts:

```bash
node packages/cli/bin.mjs ide apply
node packages/cli/bin.mjs proxy start
```

### 5. Verify with Doctor

```bash
node packages/cli/bin.mjs doctor
```

Confirm the `build` check reports all modules verified against `manifest.json`.

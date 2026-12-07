# Security Model

**English** · [Tiếng Việt](../vi/architecture/security-model.md) · [Docs Home](../index.md)

CustGrav operates with strict local-first trust boundaries covering credentials, IPC handlers, loopback HTTP endpoints, file resolution, and outbound webhooks.

## 1. Credential Storage (`vault/crypto-store.ts`)

- API keys and Google OAuth refresh tokens saved via the UI or CLI are encrypted locally before writing to disk (`~/.gemini/antigravity/`).
- Users who prefer zero stored secrets can bind models to environment variables (`apiKeyEnv`).
- File mutations use advisory lock files (`vault/file-lock.ts`) and atomic write-then-rename helpers (`support.ts` / `model-store.ts`) to prevent corruption or partial writes.
- Logs scrub authorization headers, tokens, and API keys and never print raw secrets.

## 2. Electron IPC Sender Verification (`host/ipc-bridge.ts`)

- Every privileged IPC channel validates `event.senderFrame` via `isAllowedIpcSender()` against the pinned `WINDOW_ORIGIN` contract.
- Unrecognized origins, detached subframes, or external URLs loaded inside Electron webviews are rejected.

## 3. Loopback HTTP Defenses (`engine/loopback-security.ts`, `host/loopback-service.ts`)

- Both the runtime proxy and standalone management UI bind strictly to `127.0.0.1` by default.
- Management endpoints require an ephemeral session token (stored in `sessionStorage["custgrav-session-token"]` for the standalone browser UI) plus strict `Host` and `Origin` header validation to mitigate DNS rebinding and cross-site request forgery.
- Decompressed upstream response bodies enforce hard byte ceilings (`DecompressedResponseLimitError`) to guard against gzip/deflate bombs.

## 4. Local File & Static Asset Guards

- **Runtime local file attachments (`engine/file-resolver.ts`):** Canonicalizes paths, rejects symlink escapes, and enforces explicit size/MIME checks (`LocalFileValidationError`).
- **Hub Web Console static serving (`packages/hub/src/console-api.ts`):** Resolves requested assets strictly beneath `packages/hub/console/` and checks `fs.statSync(filePath).isFile()` before reading.
- **Offline-first UI:** Zero third-party font imports or remote CDN scripts in `packages/hub/console/`.
- **Build manifest verification (`packages/cli/commands/host.mjs`):** Validates SHA-256 digests for every deployed runtime file and rejects path-traversal entries.

## 5. Outbound SSRF & Webhook Pinning

- `FAILOVER_WEBHOOK_URL` in `@custgrav/hub` resolves DNS and pins outbound connections away from loopback, private RFC 1918, link-local, and metadata IP ranges.
- Cloudflare Workers AI account IDs are restricted to exact 32-character hex strings (`^[0-9a-f]{32}$`), preventing URL path/host injection.

## 6. MCP Delegation Containment (`packages/cli/mcp/delegation.mjs`)

- Rejects any unrecognized argument keys so callers cannot inject arbitrary URLs, API keys, or tool definitions.
- Rejects responses where the child model emits a `functionCall` (strictly text-only delegation; zero child file, terminal, or tool execution).
- Bounds combined prompt + context to `65,536` UTF-8 bytes and enforces a `120`-second timeout.

## 7. Authentication & Rate Limiting in `@custgrav/hub`

- Console sessions (`packages/hub/src/auth.ts`) use timing-safe credential comparisons and HttpOnly session cookies.
- Configurable token-bucket/window rate limits (`RATE_LIMIT_GLOBAL`, `RATE_LIMIT_PROVIDER`, `RATE_LIMIT_WINDOW_MS`) protect upstream quotas.

## 8. Supply-Chain Hygiene

- Install dependencies with `npm ci --ignore-scripts`.
- Zero obfuscated files anywhere in the repository; all compiled JS artifacts are readable and verified by CI.
- Open-source attributions are maintained in `LICENSE` (`Apache-2.0`), `NOTICE`, and `THIRD_PARTY_LICENSES/`.

## Related Documentation

- [Host Injection Seam](host-injection-seam.md)
- [Remote & Centralized Hub](../start/remote-hub.md)
- [MCP Tools](../reference/mcp-tools.md)

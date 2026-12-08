# Security Model

**English** · [Tiếng Việt](../vi/architecture/security-model.md) · [Docs Home](../index.md)

CustGrav operates with strict local-first trust boundaries covering credentials, Electron IPC handlers, loopback HTTP endpoints, local file resolution, CLI token handling, outbound requests, and `@custgrav/hub` authentication. For vulnerability reporting and supported versions, see [SECURITY.md](../../SECURITY.md).

## 1. Credential Storage & Decrypt-Oracle Prevention (`vault/crypto-store.ts`, `vault/model-store.ts`)

- API keys and Google OAuth refresh/access tokens saved via the UI or CLI are encrypted locally before writing to disk (`~/.gemini/antigravity/`), using Electron `safeStorage` when available or a local AES-256-GCM vault (`{ authTagLength: 16 }`), selectable via `CUSTGRAV_CREDENTIAL_MODE` (`auto`, `portable`, or `safe-storage`).
- Users registering models via CLI pass the variable name with `custgrav models add --api-key-env <ENV_VAR>` so raw keys never appear in shell history or process arguments, or use session-based OAuth modes (`codex-local` / Google OAuth) without static API keys.
- **Decrypt-oracle rejection:** `resolveGateway()`, `resolveProbe()` (`catalog/model-management.ts`), and `model-store.ts` reject caller-supplied secrets carrying internal ciphertext prefixes (`enc:`, `local-gcm:`, `fallback:`, or `DECRYPTION_FAILED`); secrets are decoded strictly from persisted records.
- **Credential transition guards:** `validateCredentialTransition()` blocks reusing stored credentials (including `googleAccounts` secrets) across provider, endpoint origin, or auth-mode changes unless fresh credentials are provided. Production Google OAuth calls reject plain HTTP loopback endpoints and non-443 ports on official HTTPS hosts.
- **Atomic `0600` writes:** File mutations use advisory lock files (`vault/file-lock.ts`) and atomic write-then-rename helpers (`0700` dir / `0600` file for auto-created `custom_models.json` in `server.ts`, plus `writeFileAtomic(..., 0o600)` in `@custgrav/hub` for `.env`, `models.json`, `pricing.json`, `blocklist.json`, `local-providers.json`, and `runtime.json`).
- **Log redaction & URL query scrubbing:** Runtime proxy log sites call `sanitizeUrlForLog()` (redacting/stripping query parameters such as `?key=` and `?access_token=`) and install a global `installLogRedactionHook()` (`engine/http-helpers.ts`) covering `Bearer`, `x-api-key`, `sk-`, `AIza`, `ya29.`, `gh*`, and sensitive object keys. `@custgrav/hub` applies `scrubSecrets()` (`packages/hub/src/logger.ts`) across SQLite logs, log files, console output, and SSE streams.

## 2. Electron IPC Sender Verification (`host/ipc-bridge.ts`)

- Every privileged IPC channel validates the caller through `isAllowedIpcSender(event, options?)`:
  - Rejects detached or destroyed frames/senders, subframes (`senderFrame !== sender.mainFrame`, non-null `parent`, `top !== senderFrame`), `<webview>` guest renderers, URLs with embedded credentials, and raw or percent-encoded `..` traversal in `file://` URLs.
  - Supports pinning an explicit `allowedOrigin` (or `WINDOW_ORIGIN` environment variable) and `allowedWebContentsIds`. In desktop mode, `host/desktop-hook.ts` tracks host Electron `BrowserWindow` webContents IDs (`BrowserWindow.getAllWindows()`, `browser-window-created`, and `'destroyed'` cleanup) and registers IPC handlers with `{ allowedWebContentsIds, requireMainFrame: true }`. When `WINDOW_ORIGIN` is unset (to stay compatible with Antigravity's dynamic local origins), only `127.0.0.1` / `localhost` HTTP(S), non-UNC traversal-free `file://`, `app:`, and `vscode-file:` main-frame origins are permitted.
- Desktop update helper scripts resolve `node` to an absolute executable path (skipping relative `PATH` entries, setting `NoDefaultCurrentDirectoryInExePath: '1'` on Windows), wait with bounded backoff for host exit / `app.asar` unlock, preserve `--patch-language-server`, and relaunch Antigravity **only** when patching exits with status `0` and no error/signal.

## 3. Loopback HTTP Defenses, CLI Token Redaction & Input Hygiene

- Both the runtime proxy and standalone management UI bind strictly to `127.0.0.1` by default.
- Management endpoints require a loopback bearer/session token (compared via SHA-256 + `crypto.timingSafeEqual`, stored in `sessionStorage["custgrav-session-token"]` for browser sessions) plus strict `Host` and `Origin` validation to mitigate DNS rebinding and CSRF. Optional `/metrics` auth honors `CUSTGRAV_PROXY_TOKEN`.
- **CLI `#token=` omission (`--show-token`):** `custgrav proxy`, `custgrav zero-patch`, and `custgrav up` omit raw `/_addon/#token=<64-hex>` fragments from default stdout and `--json` output unless `--show-token` is passed explicitly.
- Decompressed upstream response bodies enforce hard byte ceilings (`DecompressedResponseLimitError`) to guard against gzip/deflate bombs.
- **Prototype-pollution & shell-quoting guards:** `extraBody` validation (`schema-validator.ts`) and `deepMergeObjects()` (`request-options.ts`) recursively reject/skip `__proto__`, `constructor`, and `prototype`. PowerShell `Set-Location` quoting (`translators/utils.ts`) rejects `\0`, `\r`, and `\n` and escapes Unicode single quotes (`U+2018`–`U+201B`) alongside ASCII `'`.

## 4. Local File & Static Asset Guards

- **Runtime local file attachments (`engine/file-resolver.ts`, shared with `translators/images.ts`):**
  - Performs segment-by-segment `lstatSync` symlink checks beneath matched allowlisted roots, canonicalizes with `realpathSync`, opens files with `O_RDONLY | O_NOFOLLOW` (`ELOOP` protection), verifies `fstatSync` regular-file + TOCTOU attributes (`dev`/`ino`/`size`/`mtimeMs`), and enforces a bounded `20 MiB` chunked read.
  - **Directory allowlist:** `os.tmpdir()`, `~/.gemini/antigravity/{brain,artifacts,attachments,scratch}`, optional `CUSTGRAV_ALLOWED_FILE_DIRS`, non-root/non-home `process.cwd()`, and request-scoped workspace roots extracted from `systemInstruction` (`<user_information>` `Active Workspaces:` bullets — **never** user `contents`). By default, request workspace paths are **intersected against host-verified roots** read from Antigravity's host-persisted `storage.json` (`User/globalStorage/storage.json`, read-only with symlink check and `4 MiB` cap) plus `CUSTGRAV_ALLOWED_FILE_DIRS`, failing closed (`[]`) when unverified; both declared and `realpathSync` targets are validated to reject relative paths, UNC shares, `.`/`..`, filesystem roots, `homeDir`, symlinks, and restricted directories. Set optional opt-in `CUSTGRAV_TRUST_REQUEST_WORKSPACES=1` (**default OFF**) to trust `systemInstruction` workspace roots directly (OS/sensitive denylists and `contents` rejection still apply).
  - **Sensitive & OS system denylist + binary guard:** unconditionally blocks OS/user system directories (`/etc`, `/private/etc`, `/usr`, `/proc`, `/sys`, `/dev`, `/boot`, `/root`, `C:\Windows`, `C:\ProgramData`, `C:\Program Files`, `C:\Program Files (x86)`, `~/Library/Keychains`, `~/Library/Application Support`, and `~/AppData` except the real `os.tmpdir()` when located inside `AppData`), sensitive directories (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.azure`, `~/.config/gcloud`, `~/.codex`, `$CODEX_HOME`, `~/.kube`, `~/.docker`, `~/.npm`, `~/.pki`, `~/.gemini/antigravity` outside the safe subdirectories `brain`/`artifacts`/`attachments`/`scratch`, `.ide-proxy` / `.git` segments), credential/vault files (`custom_models.json`, `gateway_connection.json`, `.model-credentials-key`, `auth.json`, `.env*`, SSH keys), key/archive/executable extensions (`.pem`, `.key`, `.p12`, `.pfx`, `.kdbx`, `.exe`, etc.), enforces an explicit MIME + extension allowlist with cross-checking (`LocalFileValidationError`), and prevents UTF-8 decoding of binary PDF/audio/video attachments (`isBinaryAttachment()`).
- **Hub Web Console static serving (`packages/hub/src/console-api.ts`):** Resolves requested assets strictly beneath `packages/hub/console/` and checks `fs.statSync(filePath).isFile()` before reading.
- **Web Console assets & icons:** Zero third-party font imports or remote CDN scripts in `packages/hub/console/`; Chart.js `v4.4.7` is vendored locally (`vendor/chart.umd.js`). Optional provider brand SVG icons load from a **pinned** version (`simple-icons@16.40.0`, no `@latest`) with `referrerpolicy="no-referrer"` paired with response header `Referrer-Policy: no-referrer`.
- **Build manifest verification (`packages/cli/commands/manifest.mjs`, re-exported by `host.mjs`):** Validates SHA-256 digests for every deployed runtime file and rejects path-traversal entries. `bundle-overlay.mjs` throws on any stray `dist/overlay/` directory, and CI verifies its absence.

## 5. Outbound SSRF, Provider Constraints & Optional Update Checks

- `FAILOVER_WEBHOOK_URL` in `@custgrav/hub` resolves DNS and pins outbound connections away from loopback, private RFC 1918, link-local, and metadata IP ranges (optional hostname restriction via `AG_GATEWAY_WEBHOOK_ALLOWLIST`).
- Cloudflare Workers AI account IDs are restricted to exact 32-character hex strings (`^[0-9a-f]{32}$`), preventing URL path/host injection. Token files (`--token-file` / `--bootstrap-file`) must be regular non-symlink plain-text files `<= 8192` bytes with Unix mode `0600`.
- `codex-local` (`openai-codex`) pins `apiUrl` to `https://chatgpt.com/backend-api/codex/responses`, forbids `allowUnauthorized: true`, forbids overriding `Authorization` / `ChatGPT-Account-ID`, and on Windows executes only native `codex.exe` (rejects `.cmd` / `.bat` shims).
- **Opt-in overlay update check:** CustGrav sends **zero** background update requests by default. Requests to `https://api.github.com/repos/Thanhh2615/CustGrav/commits/main` occur **only** when you click **Check update** or explicitly enable the **Auto-check** checkbox (off by default; 6-hour interval while Settings is open).

## 6. MCP Delegation Containment (`packages/cli/mcp/delegation.mjs`)

- Rejects any unrecognized argument keys so callers cannot inject arbitrary URLs, API keys, or tool definitions.
- Rejects responses where the child model emits a `functionCall` (strictly text-only delegation; zero child file, terminal, or tool execution).
- Bounds combined prompt + context to `65,536` UTF-8 bytes and enforces a `120`-second timeout.
- Reads `<dataDir>/.ide-proxy/state.json` (standalone `custgrav proxy start` only).

## 7. Authentication, Headers & Hardening in `@custgrav/hub`

- **Auth & sessions (`packages/hub/src/auth.ts`, `console-api.ts`):** Uses SHA-256 hashing prior to `crypto.timingSafeEqual`, HttpOnly session cookies, minimum **16-character** `DASHBOARD_PASSWORD` and `AG_GATEWAY_TOKEN`, bounded `SESSIONS` map (`MAX_SESSIONS = 1000` with expired purge + FIFO eviction), per-IP sliding-window rate limiting (`10` failures per `5` minutes → HTTP `429` + `Retry-After`) on `/api/auth/login` and Basic Auth, and mandatory `currentPassword` (checked on cookie sessions via shared `verifyCurrentPasswordForRotation()` without persisting to `.env`) + revocation of all other active sessions whenever modifying `DASHBOARD_USER` or `DASHBOARD_PASSWORD` via **either** `POST /api/auth/configure` **or** `POST /api/config`.
- **Security headers:** Serves Console pages, JSON responses, auth cookies, SSE `/api/events`, and redirects with `Content-Security-Policy` (`login.html` uses a SHA-256 script hash with zero `'unsafe-inline'`; `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`.
- **Origin & payload validation:** `secureOrigin()` rejects duplicate raw `Host`/`Origin`/`Sec-Fetch-Site` headers and cross-origin mutating requests. `collectBody()` decodes UTF-8 safely with `Buffer.concat`, timeout, and abort handling.
- **API input validation & key-redirection guard:** `POST /api/pricing` and `POST /api/local/apply` strictly validate schemas and reject prototype-pollution keys before updating memory/disk (Console templates escape all interpolated fields including `&#39;`). `POST /api/blocklist` rejects invalid/ReDoS regexes (`400`) and escapes regex metacharacters in model globs. Shared `writeSettings()` (`packages/hub/src/storage/settings.ts`) validates `*_BASE_URL` schemes (`https:` required for remote hosts; `http:` loopback only) and clears stored provider API key(s) — including aliases such as `HF_TOKEN` — on origin change across **both** CLI `custgrav hub config set` and Console `POST /api/config` unless a new key is supplied.
- **Bounded pagination & upstream quotas:** Search endpoints clamp `per_page` (`DEFAULT = 20`, `MAX = 50`) in both API and SQLite queries (`LIMIT`/`OFFSET` with explicit `ORDER BY`). Configurable rate limits (`RATE_LIMIT_GLOBAL`, `RATE_LIMIT_PROVIDER`, `RATE_LIMIT_WINDOW_MS`) protect upstream spend.
- **Remote TLS boundary:** `@custgrav/hub` listens on **plain HTTP** and logs an explicit startup warning when `AG_GATEWAY_REMOTE=true` binds a non-loopback address. Remote exposure **must** be placed behind a TLS-terminating reverse proxy or encrypted tunnel.

## 8. Supply-Chain Hygiene

- Install dependencies from source with `npm ci --ignore-scripts`; CI runs `npm audit --omit=dev --audit-level=high` across all runs.
- Zero obfuscated files anywhere in the repository; all compiled JS artifacts are deterministic (`build-info.js`, `manifest.json`), LF-only, readable, and verified by CI.
- Open-source attributions and licenses are maintained in [LICENSE](../../LICENSE) (`Apache-2.0` for root/kernel/runtime/CLI), [packages/hub/LICENSE](../../packages/hub/LICENSE) (`MIT` for `@custgrav/hub`), [NOTICE](../../NOTICE), and [THIRD_PARTY_LICENSES/](../../THIRD_PARTY_LICENSES/).

## Related Documentation

- [Host Injection Seam](host-injection-seam.md)
- [Remote & Centralized Hub](../start/remote-hub.md)
- [MCP Tools](../reference/mcp-tools.md)

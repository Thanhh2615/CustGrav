# Remote & Centralized Hub

**English** · [Tiếng Việt](../vi/start/remote-hub.md) · [Docs Home](../index.md)

`@custgrav/hub` (`packages/hub/`, licensed under **MIT** — see [packages/hub/LICENSE](../../packages/hub/LICENSE)) is CustGrav's optional centralized routing server and modular **Web Console**. Use it when you want:

- One place to store upstream provider credentials and priority failover chains.
- Persistent SQLite request/session analytics powered by native `node:sqlite`.
- OpenAI-compatible (`/v1/chat/completions`, `/v1/responses`), Anthropic-compatible (`/v1/messages`), and Google Gemini-compatible routing across providers.
- A modular Slate & Teal Web Console served locally from `packages/hub/console/` with local system typography and vendored Chart.js `v4.4.7` (zero external font CDNs; optional provider SVG icons are pinned to `simple-icons@16.40.0` with `referrerpolicy="no-referrer"`).

## 1. Build the Hub (Source Checkouts Only)

If you installed `custgrav` from **npm**, `packages/hub/dist/` (including vendored ESM `@custgrav/kernel`) is already prebuilt. In a source checkout, run:

```bash
npm run hub:build
```

This builds `@custgrav/kernel` (ESM + CJS), compiles `@custgrav/hub` into `packages/hub/dist/`, and runs `packages/cli/build/sync-hub-kernel.mjs` to vendor ESM kernel modules into `packages/hub/dist/kernel/`.

## 2. Configure Credentials & Environment

Initialize `.env` interactively (or print generated credentials non-interactively):

```bash
custgrav hub setup
custgrav hub setup --non-interactive
```

Key environment variables (stored with atomic `0600` permissions in the hub `.env` file):

| Variable | Purpose |
| --- | --- |
| `API_PORT` | HTTP port for the hub API and Web Console (default `51001`) |
| `PROXY_PORT` | HTTP port for the hub proxy listener (default `51000`) |
| `AG_GATEWAY_HOST` | Bind host address (default `127.0.0.1`) |
| `AG_GATEWAY_REMOTE` | Set `true` to permit binding a non-loopback interface (**requires external TLS** — see §6) |
| `AG_GATEWAY_TOKEN` | Bearer token for proxy / admin requests (**minimum 16 characters**) |
| `AG_GATEWAY_ADMIN_TOKEN` | Optional dedicated admin shutdown token |
| `DASHBOARD_USER` | Username required for Web Console login |
| `DASHBOARD_PASSWORD` | Password required for Web Console login (**minimum 16 characters**) |
| `PROVIDER` | Default upstream provider identifier |
| `PROVIDER_PRIORITY` | Comma-separated failover order |
| `OPENROUTER_API_KEY` / `NVIDIA_API_KEY` | Upstream provider keys (and additional keys via Console) |
| `FAILOVER_WEBHOOK_URL` | Optional webhook notified on failover (SSRF-pinned to public IPs) |

See [Configuration Schema](../reference/config-schema.md#3-custgravhub-environment-keys-packageshubsrcconfigts) for the complete variable list.

## 3. Start the Hub

Start the hub as a detached background service or attached in the foreground:

```bash
# Background service:
custgrav hub start

# Foreground process:
custgrav hub start --foreground
```

> **Note:** Running bare `custgrav hub` (or bare `npm run hub`) prints CLI help and exits without starting the server. With the root npm alias, always pass the subcommand after `--`:
>
> ```bash
> npm run hub -- start --foreground
> ```

Useful lifecycle commands: `custgrav hub status`, `custgrav hub health`, `custgrav hub stop`, `custgrav hub config [get KEY | set KEY VALUE]`, and `custgrav hub logs [list]`.

Open the printed local Dashboard URL (default `http://127.0.0.1:51001`) in your browser and sign in via `login.html`.

## 4. Web Console Architecture & Security Controls

Static assets live under `packages/hub/console/`:

- `index.html` and `login.html` — semantic shell documents served with strict `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`
- `console.css` — CustGrav Slate & Teal design tokens (`#080c10` / `#14b8a6`, local system typography)
- `logo.png` — bundled CustGrav emblem
- `js/{core,activity,config,models,providers,analytics,operations,init}.js` — 8 modular vanilla JavaScript scripts
- `vendor/chart.umd.js` — vendored **Chart.js v4.4.7** (`MIT`, attributed in [THIRD_PARTY_LICENSES/chartjs.MIT](../../THIRD_PARTY_LICENSES/chartjs.MIT))

Built-in Console API protections:

- **Password rotation (`POST /api/auth/configure`):** Rotating credentials from a cookie session requires supplying `currentPassword` (new password must be at least **16 characters**) and automatically revokes all other active sessions.
- **Brute-force rate limiting (`429`):** Login (`/api/auth/login`) and Basic Auth enforce per-IP sliding-window rate limiting (`10` failures per `5` minutes), returning HTTP `429` with `Retry-After`.
- **Bounded pagination:** Request/session/log history search endpoints clamp `per_page` (`DEFAULT = 20`, `MAX = 50`) and reject negative/unbounded SQLite `LIMIT` queries.
- **Static path containment:** Requested static paths must resolve strictly inside `packages/hub/console/` and satisfy `fs.statSync(filePath).isFile()` before serving.

## 5. Point CustGrav Runtime to the Hub

Add a custom model in `custom_models.json` (via the Desktop overlay, browser UI, or `custgrav models add`) with `apiUrl` pointing to your hub endpoint and `apiFormat` set to `openai`, `openai-responses`, `anthropic`, or `google`.

For end-to-end verification of `runtime proxy -> hub -> upstream` in a source checkout:

```bash
npm run test:integration
```

## 6. Remote Exposure Guidelines (Mandatory TLS)

- **Bind on loopback by default** (`127.0.0.1`).
- **Plain HTTP warning when `AG_GATEWAY_REMOTE=true`:** `@custgrav/hub` listens on **plain HTTP** internally and logs a startup warning whenever it binds a non-loopback address. Because proxy bearer tokens and Web Console logins would otherwise traverse the network unencrypted, you **MUST** place a remote hub behind a **TLS-terminating reverse proxy or encrypted tunnel** (for example Caddy, nginx, WireGuard, Tailscale, or Cloudflare Tunnel) and never expose raw hub HTTP ports directly to untrusted networks.
- Always configure strong `DASHBOARD_USER`, `DASHBOARD_PASSWORD` (`>= 16` chars), and `AG_GATEWAY_TOKEN` (`>= 16` chars) credentials.
- Configure `RATE_LIMIT_GLOBAL`, `RATE_LIMIT_PROVIDER`, and `RATE_LIMIT_WINDOW_MS` to guard upstream spend.

## Related Documentation

- [Configuration Schema](../reference/config-schema.md)
- [Security Model](../architecture/security-model.md)
- [Providers & Model Catalog](../guides/providers-and-models.md)

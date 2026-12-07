# Remote & Centralized Hub

**English** · [Tiếng Việt](../vi/start/remote-hub.md) · [Docs Home](../index.md)

`@custgrav/hub` (`packages/hub/`) is CustGrav's optional centralized routing server and offline-first **Web Console**. Use it when you want:

- One place to store upstream provider credentials and priority failover chains.
- Persistent SQLite request/session analytics powered by native `node:sqlite`.
- OpenAI-compatible (`/v1/chat/completions`, `/v1/responses`), Anthropic-compatible (`/v1/messages`), and Google Gemini-compatible routing across providers.
- A modular Slate & Teal Web Console served locally from `packages/hub/console/` with **zero external font/CDN dependencies**.

## 1. Build the Hub

```bash
npm run hub:build
```

This builds `@custgrav/kernel` first (ESM + CJS) and compiles `@custgrav/hub` into `packages/hub/dist/`.

## 2. Configure Credentials & Environment

Configure provider keys and console authentication via the hub `.env` file or environment variables before startup:

| Variable | Purpose |
| --- | --- |
| `API_PORT` | HTTP port for the hub API and Web Console |
| `PROXY_PORT` | Optional proxy listener port |
| `DASHBOARD_USER` | Username required for Web Console login |
| `DASHBOARD_PASSWORD` | Password required for Web Console login |
| `PROVIDER` | Default upstream provider identifier |
| `PROVIDER_PRIORITY` | Comma-separated failover order |
| `OPENROUTER_API_KEY` / `NVIDIA_API_KEY` | Upstream provider keys (and additional keys via Console) |
| `FAILOVER_WEBHOOK_URL` | Optional webhook notified on failover (SSRF-pinned to public IPs) |

See [Configuration Schema](../reference/config-schema.md) for the complete variable list.

## 3. Start the Hub

```bash
node packages/cli/bin.mjs hub
```

Or run the root alias:

```bash
npm run hub
```

Open the printed local URL in your browser and sign in via `login.html`.

## 4. Web Console Architecture

Static assets live under `packages/hub/console/`:

- `index.html` and `login.html` — semantic shell documents
- `console.css` — CustGrav Slate & Teal design tokens (`#080c10` / `#14b8a6`, system typography)
- `logo.png` — bundled CustGrav emblem
- `js/{core,activity,config,models,providers,analytics,operations,init}.js` — 8 modular vanilla JavaScript scripts
- Vendored Chart.js (`MIT`, attributed in `THIRD_PARTY_LICENSES/chartjs.MIT`)

The hub verifies that requested static paths resolve strictly inside `packages/hub/console/` and satisfy `fs.statSync(filePath).isFile()` before serving.

## 5. Point CustGrav Runtime to the Hub

Add a custom model in `custom_models.json` (via the Desktop overlay, browser UI, or `custgrav models --add`) with `apiUrl` pointing to your hub endpoint and `apiFormat` set to `openai`, `openai-responses`, `anthropic`, or `google`.

For end-to-end verification of `runtime proxy -> hub -> upstream`:

```bash
npm run test:integration
```

## 6. Remote Exposure Guidelines

- **Bind on loopback by default** (`127.0.0.1`).
- When accessing a hub from another machine, place it behind TLS (e.g., WireGuard/Tailscale or a hardened reverse proxy) and always set strong `DASHBOARD_USER` / `DASHBOARD_PASSWORD` credentials.
- Configure `RATE_LIMIT_GLOBAL`, `RATE_LIMIT_PROVIDER`, and `RATE_LIMIT_WINDOW_MS` to guard upstream spend.

## Related Documentation

- [Configuration Schema](../reference/config-schema.md)
- [Security Model](../architecture/security-model.md)
- [Providers & Model Catalog](../guides/providers-and-models.md)

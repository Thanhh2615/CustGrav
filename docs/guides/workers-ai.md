# Cloudflare Workers AI

**English** · [Tiếng Việt](../vi/guides/workers-ai.md) · [Docs Home](../index.md)

CustGrav includes a dedicated setup wizard (`custgrav workers-ai` / `packages/cli/commands/workers-ai.mjs` backed by `packages/runtime/src/catalog/workers-ai-setup.ts`) for provisioning, validating, and rotating **Cloudflare Workers AI** API tokens and OpenAI-compatible model entries.

## Prerequisites

- A Cloudflare **Account ID** (strictly 32 hexadecimal characters).
- A scoped Cloudflare API token with **Workers AI Read/Edit** permissions (or stored inside a local file passed via `--token-file` / `--bootstrap-file` so the secret never appears in shell history).

## Running the Wizard

Interactive setup:

```bash
node packages/cli/bin.mjs workers-ai
```

Non-interactive / file-backed token setup:

```bash
node packages/cli/bin.mjs workers-ai \
  --account-id "<32-hex-account-id>" \
  --token-file "/path/to/cf-token.txt" \
  --select "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
```

## Available Options

| Flag | Description |
| --- | --- |
| `--account-id <hex>` | Cloudflare 32-character hex Account ID |
| `--token-file <path>` | Read API token from a local file (trimmed, never echoed) |
| `--bootstrap-file <path>` | Load a bootstrap JSON/key file for automated setup |
| `--select <models>` | Select specific Workers AI model slugs |
| `--rotate` | Rotate an existing Workers AI token safely |
| `--expires-in-days <n>` | Record an expiration reminder `n` days from now |
| `--expires-on <date>` | Record an explicit ISO expiration date |
| `--data-dir <path>` | Override the target configuration directory |
| `--help` | Display usage details |

## URL Validation & Endpoint Shape

Both `@custgrav/runtime` and `@custgrav/hub` (`workersAIBaseUrl` in `packages/hub/src/support.ts`) validate the Cloudflare Account ID against `^[0-9a-f]{32}$` (case-insensitive) and construct:

```text
https://api.cloudflare.com/client/v4/accounts/<accountId>/ai/v1
```

Any malformed account ID (path separators, query strings, host overrides) is rejected immediately before writing configuration or issuing HTTP requests.

## Rotating Tokens

When your token nears expiration (`--expires-in-days` / `--expires-on`), rotate it in place without duplicating saved models:

```bash
node packages/cli/bin.mjs workers-ai --rotate --token-file "/path/to/new-token.txt"
```

Delete temporary token files after setup completes.

## Related Documentation

- [Providers & Model Catalog](providers-and-models.md)
- [CLI Reference](../reference/cli.md)
- [Security Model](../architecture/security-model.md)

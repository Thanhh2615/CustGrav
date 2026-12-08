# Cloudflare Workers AI

**English** · [Tiếng Việt](../vi/guides/workers-ai.md) · [Docs Home](../index.md)

CustGrav includes a dedicated setup wizard (`custgrav workers-ai <mode>` / `packages/cli/commands/workers-ai.mjs` backed by `packages/runtime/src/catalog/workers-ai-setup.ts`) for provisioning, validating, creating, and rotating **Cloudflare Workers AI** API tokens and OpenAI-compatible model entries.

## Prerequisites

- A Cloudflare **Account ID** (strictly 32 hexadecimal characters).
- A scoped Cloudflare API token with **Workers AI Read/Edit** permissions (for `existing` / `verify-only`), or a Cloudflare bootstrap API token able to create a scoped token (for `create`). Pass secrets via a private local file (`--token-file` / `--bootstrap-file`), environment variables (`CF_WORKERS_AI_TOKEN` / `CF_BOOTSTRAP_TOKEN`), or the masked interactive TTY prompt — raw token command arguments are never accepted.

## Modes & Examples

The first positional argument is the **mode** (`wizard`, `existing`, `create`, or `verify-only`; omitting it defaults to `wizard` — passing flags before the mode exits with status `1`).

Interactive wizard (requires a TTY):

```bash
custgrav workers-ai
# or explicitly:
custgrav workers-ai wizard
```

Configure using an **existing** scoped token read from a private file:

```bash
custgrav workers-ai existing \
  --account-id "<32-hex-account-id>" \
  --token-file "/path/to/cf-token.txt" \
  --select "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
```

**Create** a new scoped Cloudflare Workers AI token with a real upstream TTL (`create` mode):

```bash
custgrav workers-ai create \
  --account-id "<32-hex-account-id>" \
  --bootstrap-file "/path/to/bootstrap-token.txt" \
  --select "@cf/meta/llama-3.3-70b-instruct-fp8-fast" \
  --expires-in-days 90
```

**Verify** catalog access without writing files, creating tokens, or running generation:

```bash
custgrav workers-ai verify-only \
  --account-id "<32-hex-account-id>" \
  --token-file "/path/to/cf-token.txt"
```

## Available Options

| Flag | Applicable Modes | Description |
| --- | --- | --- |
| `--account-id <hex>` | All (required outside `wizard` / `create`) | Cloudflare 32-character hex Account ID |
| `--token-file <path>` | `existing`, `verify-only`, `wizard` | Read a **plain-text** Workers AI API token from a private regular non-symlink file (`<= 8192` bytes; Unix permissions `0600`, trimmed, never echoed). Alternative: `CF_WORKERS_AI_TOKEN`. |
| `--bootstrap-file <path>` | `create`, `wizard` | Read a **plain-text** Cloudflare bootstrap token from a private regular non-symlink file (`<= 8192` bytes; Unix permissions `0600`, trimmed, never echoed). Alternative: `CF_BOOTSTRAP_TOKEN`. |
| `--select <models>` | `existing`, `create`, `wizard` | Comma-separated distinct Workers AI model slugs |
| `--rotate` | `existing`, `create`, `wizard` | Rotate an existing Workers AI token safely for the selected account (`--account-id` required in `existing` mode) |
| `--expires-in-days <1..365>` | `create` only | Sets the **actual Cloudflare scoped token TTL** (`1..365` days from creation; mutually exclusive with `--expires-on`) |
| `--expires-on <UTC_ISO_DATE>` | `create` only | Sets the **actual Cloudflare scoped token expiration date** in UTC ISO format (mutually exclusive with `--expires-in-days`) |
| `--data-dir <path>` | All | Override the target configuration directory (default `~/.gemini/antigravity`) |
| `-h`, `--help` | Standalone | Display usage details and exit `0` |

> **Security note:** Supply either `--token-file` or `CF_WORKERS_AI_TOKEN` (not both), and either `--bootstrap-file` or `CF_BOOTSTRAP_TOKEN` (not both). On Unix, token files with any group/other permission bits (`mode & 0o077 !== 0`), symlinks, or files larger than `8192` bytes are rejected.

## URL Validation & Endpoint Shape

Both `@custgrav/runtime` and `@custgrav/hub` (`workersAIBaseUrl` in `packages/hub/src/support.ts`) validate the Cloudflare Account ID against `^[0-9a-f]{32}$` (case-insensitive) and construct:

```text
https://api.cloudflare.com/client/v4/accounts/<accountId>/ai/v1
```

Any malformed account ID (path separators, query strings, host overrides) is rejected immediately before writing configuration or issuing HTTP requests.

## Rotating Tokens

When your token nears expiration, rotate it in place without duplicating saved models by passing the mode (`existing` or `create`) and `--account-id`:

```bash
custgrav workers-ai existing \
  --rotate \
  --account-id "<32-hex-account-id>" \
  --token-file "/path/to/new-token.txt"
```

Delete temporary token files after setup completes.

## Related Documentation

- [Providers & Model Catalog](providers-and-models.md)
- [CLI Reference](../reference/cli.md)
- [Security Model](../architecture/security-model.md)

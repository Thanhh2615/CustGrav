# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `2.x` | Yes |
| `< 2.0` | No |

Security fixes are released as patch updates on the latest `2.x` line. Please upgrade to the most recent release before reporting an issue.

## Reporting a Vulnerability

**Do not open a public GitHub issue for suspected security vulnerabilities.**

Report vulnerabilities privately through GitHub Security Advisories:

- <https://github.com/Thanhh2615/CustGrav/security/advisories/new>

Please include as much of the following as possible to help triage quickly:

- CustGrav version (`custgrav --version`), Node.js version (`node --version`), and OS/architecture.
- Component affected (CLI/patcher, local loopback proxy, runtime vault, MCP server, or routing Hub / web console).
- Step-by-step reproduction instructions or a minimal proof of concept.
- Security impact assessment and any suggested mitigation.

## Response Targets

- **Initial acknowledgment:** within **72 hours**.
- **Triage and severity assessment:** within **7 calendar days**.
- **Fix and coordinated disclosure:** prioritized by severity; we coordinate advisory publication once a patched release is available.

## Trust Boundaries

CustGrav is designed around the following security boundaries (see [docs/architecture/security-model.md](docs/architecture/security-model.md) for full details):

- **Local loopback runtime proxy:** binds to `127.0.0.1` by default and serves the local desktop/IDE host. Local `file://` resolution enforces canonical path validation, symlink rejection, and sensitive-path exclusions.
- **Credential storage:** API keys and OAuth tokens are encrypted at rest via Electron `safeStorage` when available or a local AES-256-GCM vault with restricted filesystem permissions (`0700`/`0600`). Logs redact secrets and query-string credentials.
- **Host patching (`desktop` / `ide` / `zero-patch`):** modifies only the user-selected local installation with backup/restore support and SHA-256 manifest verification (`packages/runtime/dist/manifest.json`).
- **Routing Hub (`custgrav hub`):** binds to loopback (`127.0.0.1`) by default. Enabling remote access (`AG_GATEWAY_REMOTE=true` on a non-loopback interface) exposes plain HTTP and **must** be placed behind a TLS-terminating reverse proxy or encrypted tunnel (e.g., Caddy, nginx, Tailscale, Cloudflare Tunnel).
- **Out of scope:** threats requiring an attacker who already has arbitrary code execution or administrative access under the same local OS user account.

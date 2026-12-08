# Compatibility Matrix

**English** · [Tiếng Việt](../vi/reference/compatibility-matrix.md) · [Docs Home](../index.md)

## Platform & Runtime Support

| Target | Minimum / Supported | Notes |
| --- | --- | --- |
| **Node.js** | `>= 22.13.0` | Required for native `node:sqlite` in `@custgrav/hub` |
| **npm** | `>= 10.x` | Single root lockfile with `workspaces` (`packages/*`) |
| **Windows** | Windows 10 / 11 (x64, arm64) | Tested in CI (`windows-latest`); dist artifacts enforce LF (`\n`) |
| **Linux** | Ubuntu 22.04+ / modern distros | Tested in CI (`ubuntu-latest`) |
| **macOS** | macOS 13+ (Apple Silicon & Intel) | Tested in CI (`macos-latest`); supports `custgrav host clone-mac` for non-destructive app cloning |

## Host Integration Modes

| Host Mode | Patches `app.asar`? | In-App Overlay | Standalone Browser UI | CLI Management | MCP Servers |
| --- | --- | --- | --- | --- | --- |
| **Desktop Host (`custgrav host`)** | Yes (`dist/custgrav/` + 3 minimal hooks) | Yes (`dist/overlay.js`) | Optional | Yes | Telemetry (`desktop-readonly`); delegation needs `proxy start` |
| **macOS Cloned Host (`custgrav host clone-mac`)** | Only on cloned `.app` | Yes | Optional | Yes | Telemetry (`desktop-readonly`); delegation needs `proxy start` |
| **IDE Host (`custgrav ide` + `custgrav proxy`)** | No | No | Yes (`--open`) | Yes | Yes (`ide mcp`, key `"custom-models"`) |
| **Zero-Patch IDE (`custgrav zero-patch`)** | No (zero IDE binary/JS edits) | No | Yes (`--open`) | Yes | Yes (`ide mcp`, key `"custom-models"`) |
| **Centralized Hub (`custgrav hub start`)** | No | No | Yes (Web Console) | Yes | Pairs with runtime |

## Wire Format Feature Matrix

| Capability | `openai` | `openai-responses` | `anthropic` | `ollama` | `google` (Native / Fleet) |
| --- | --- | --- | --- | --- | --- |
| Streaming SSE / NDJSON | Yes | Yes | Yes | Yes | Yes |
| Native tool calling | Yes | Yes | Yes | Yes | Yes |
| Degraded tool-call fallback (`codecs/degraded-tools.ts`) | Yes | Yes | Yes | Yes | N/A |
| Inline image attachments | Yes | Yes | Yes | Yes | Yes |
| Reasoning effort (`VALID_REASONING_EFFORTS`) | Yes | Yes | Yes | Model-dependent | Model-dependent |
| Inline `<think>` extraction (`inline-think.ts`) | Yes | N/A | N/A | Yes | N/A |
| `thoughtSignature` & `redactedThinking` replay | Model-dependent | Model-dependent | Yes | No | Yes |
| Prompt cache key / breakpoints | `prompt_cache_key` (v2 domain) | `prompt_cache_key` (v2 domain) | `cache_control` + post-2xx opt-out cache | Provider-managed | Native |
| Usage token normalization (`usage.ts`) | Yes | Yes | Yes | Yes | Yes |
| Keepalive frame filtering | Yes | Yes | Yes | Yes | Yes |

## Third-Party Attributions & Licenses

| Component | License | Attribution File |
| --- | --- | --- |
| CustGrav (root, `@custgrav/kernel`, `@custgrav/runtime`, `@custgrav/cli`) | Apache-2.0 | `LICENSE`, `NOTICE` |
| `@custgrav/hub` (`packages/hub/`) | MIT | `packages/hub/LICENSE`, `NOTICE` |
| `12errh/antigravity-proxy` (`457d0490ffdca79cce99b4c0acfb059aa83426b9`) | MIT | `THIRD_PARTY_LICENSES/antigravity-proxy.MIT` |
| Chart.js `v4.4.7` (vendored in Web Console) | MIT | `THIRD_PARTY_LICENSES/chartjs.MIT` |

## Related Documentation

- [System Overview](../architecture/overview.md)
- [Wire Protocols & Kernel Codecs](../architecture/wire-protocols.md)
- [Upgrading to v2.0.0](../guides/upgrading-to-v2.md)

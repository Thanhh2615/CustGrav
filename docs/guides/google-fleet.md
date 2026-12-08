# Google Account Fleet

**English** · [Tiếng Việt](../vi/guides/google-fleet.md) · [Docs Home](../index.md)

The **Google Fleet** subsystem (`packages/runtime/src/fleet/` and `engine/google-pool-failover.ts`) lets you register multiple Google OAuth accounts for Google Cloud Code / native Gemini traffic and automatically fail over when one account hits a rate limit, quota exhaustion, or temporary access error.

## Key Modules

| Module | Responsibility |
| --- | --- |
| `fleet/google-oauth.ts` | Loopback OAuth authorization flow and token refresh handling |
| `fleet/google-onboarding.ts` | Initial account discovery, project resolution, and onboarding checks |
| `fleet/google-accounts.ts` | Persistent account registry backed by `vault/crypto-store.ts` and `vault/file-lock.ts` |
| `fleet/google-native-client.ts` | Direct upstream client for Google native generation endpoints |
| `fleet/google-pool-policy.ts` | Selection ordering, sticky routing, and cooldown calculation |
| `fleet/google-access-errors.ts` | Classifies 429 quota limits, auth revocation, and permission denials |
| `engine/google-pool-failover.ts` | Runtime retry and account failover loop during request execution |
| `overlay/google-fleet-panel.ts` | Collapsible **Google account fleet** section inside the Desktop overlay and standalone browser console |

## Adding & Managing Accounts

1. Open **Settings → Models & Usage** inside Google Antigravity (or start the standalone proxy with `custgrav proxy start --open`) and ensure at least one `google-cloudcode` model is configured.
2. Locate the **Google account fleet** section (`Google Account Pool`, `#agy-google-account-pool-section`, hidden automatically when no `google-cloudcode` model exists) and select the target pool model if you have multiple.
3. Click **`+ Add Account`** to run the local loopback OAuth flow in your browser (use **Refresh quotas** to poll account quotas on demand).
4. Once onboarded, tokens are encrypted locally via `vault/crypto-store.ts` and never logged in plain text.

## Failover & Cooldown Behavior

- **Sticky preference:** Healthy requests keep using the preferred active account to avoid unnecessary session hopping.
- **Quota / 429 cooldowns:** When an account returns a rate-limit or quota exhaustion error, `google-pool-policy.ts` places that account into a bounded cooldown window (honoring server retry hints when present) and selects the next healthy account automatically.
- **Revoked / ineligible accounts:** Auth or onboarding failures classified by `google-access-errors.ts` are surfaced clearly in the panel so you can re-authenticate or disable the account without taking down the rest of the pool.
- **Exhausted pool:** If every account in the pool is cooling down, CustGrav returns a clear normalized error including the earliest recovery window instead of spinning indefinitely.

## Security Notes

- OAuth callback listeners bind strictly to loopback (`127.0.0.1`) with per-flow state verification.
- Never copy or commit encrypted vault files or OAuth refresh tokens to shared repositories.
- To preserve vendor authentication handshakes, CustGrav does not alter real Google Antigravity host protocol tokens (`ANTIGRAVITY_AUTH_SUCCESS_APP`, `ANTIGRAVITY_SERVER_CSRF_TOKEN`).

## Related Documentation

- [Desktop Host Setup](../start/desktop-host.md)
- [Security Model](../architecture/security-model.md)
- [Providers & Model Catalog](providers-and-models.md)

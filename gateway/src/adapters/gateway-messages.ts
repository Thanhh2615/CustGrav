/**
 * Anthropic Messages API over an OpenCode gateway base URL (Go /messages,
 * Zen /messages). Same protocol as AnthropicAdapter, but authenticates like
 * the gateway expects (Bearer + stable x-opencode-session + distinct UA)
 * and respects configured thinking effort.
 */

import { randomUUID } from 'crypto';
import { AnthropicAdapter } from './anthropic.js';

export class GatewayMessagesAdapter extends AnthropicAdapter {
  constructor(baseUrl: string, apiKey: string, gatewayProvider: string) {
    super(baseUrl, apiKey);
    this.provider = gatewayProvider;
  }

  protected override buildHeaders(config?: Record<string, unknown>): Record<string, string> {
    const providerOptions = config?.providerOptions;
    const rawSessionId =
      providerOptions &&
      typeof providerOptions === 'object' &&
      !Array.isArray(providerOptions) &&
      'sessionId' in providerOptions
        ? providerOptions.sessionId
        : undefined;
    const sessionId = rawSessionId || randomUUID();
    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${this.apiKey}`,
      'anthropic-version': '2023-06-01',
      'x-opencode-session': String(sessionId),
      'User-Agent': 'custgrav-gateway/1.0.0',
    };
  }

}

export interface CircuitBreakerOptions {
  enabled?: boolean;
  failureThreshold?: number;
  cooldownMs?: number;
  probeTimeoutMs?: number;
}
export interface CircuitPermit {
  acquired: boolean;
  probing: boolean;
  token?: symbol;
}
interface CircuitState {
  failures: number;
  openedAt?: number;
  probing: boolean;
  probeOwner?: symbol;
  probeStartedAt?: number;
}

const DEFAULT_PROBE_TIMEOUT_MS = 10 * 60_000;

const DEFAULT_MAX_STATES = 512;

/** Remove userinfo and credential-like query values before reporting a circuit key. */
function sanitizeCircuitUrl(value: string): string {
  try {
    const url = new URL(value);
    url.username = '';
    url.password = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/key|token|secret|password|sig|auth|credential/i.test(key)) url.searchParams.set(key, '[redacted]');
    }
    if (url.hash) url.hash = '#[redacted]';
    return url.toString();
  } catch {
    return value.replace(/\/\/[^/@\s]+@/, '//[redacted]@');
  }
}

/** Circuit keys are JSON [name, apiUrl, format]; sanitize the transport URL only. */
function sanitizeCircuitKey(key: string): string {
  try {
    const parts: unknown = JSON.parse(key);
    if (Array.isArray(parts)) {
      return JSON.stringify(
        parts.map((part, index) => (index === 1 && typeof part === 'string' ? sanitizeCircuitUrl(part) : part)),
      );
    }
  } catch {
    // Not a structured key; fall through to best-effort URL sanitization.
  }
  return sanitizeCircuitUrl(key);
}

/** One half-open probe per model; other callers use their configured fallback. */
export class CircuitBreaker {
  private readonly states = new Map<string, CircuitState>();
  private readonly maxStates: number;
  constructor(
    private readonly now: () => number = Date.now,
    maxStates = DEFAULT_MAX_STATES,
  ) {
    this.maxStates = Math.max(1, Math.floor(maxStates));
  }

  private evictIfNeeded(): void {
    while (this.states.size > this.maxStates) {
      let victim: string | undefined;
      for (const [candidateKey, candidateState] of this.states) {
        if (!candidateState.probing && candidateState.openedAt === undefined) {
          victim = candidateKey;
          break;
        }
      }
      if (victim === undefined) {
        for (const [candidateKey, candidateState] of this.states) {
          if (!candidateState.probing) {
            victim = candidateKey;
            break;
          }
        }
      }
      if (victim === undefined) victim = this.states.keys().next().value;
      if (victim === undefined) break;
      this.states.delete(victim);
    }
  }

  acquirePermit(key: string, options: CircuitBreakerOptions = {}): CircuitPermit {
    if (options.enabled === false) return { acquired: true, probing: false };
    const state = this.states.get(key);
    if (!state || state.openedAt === undefined) return { acquired: true, probing: false };
    const staleProbe = this.isStaleProbe(state, options);
    if (!staleProbe && (state.probing || this.now() - state.openedAt < (options.cooldownMs ?? 30_000))) {
      return { acquired: false, probing: false };
    }
    const token = Symbol('circuit-probe');
    state.probing = true;
    state.probeOwner = token;
    state.probeStartedAt = this.now();
    this.states.delete(key);
    this.states.set(key, state);
    return { acquired: true, probing: true, token };
  }

  acquire(key: string, options: CircuitBreakerOptions = {}): boolean {
    if (options.enabled === false) return true;
    const state = this.states.get(key);
    if (!state || state.openedAt === undefined) return true;
    const staleProbe = this.isStaleProbe(state, options);
    if (!staleProbe && (state.probing || this.now() - state.openedAt < (options.cooldownMs ?? 30_000))) return false;
    state.probing = true;
    state.probeOwner = undefined;
    state.probeStartedAt = this.now();
    return true;
  }

  private isStaleProbe(state: CircuitState, options: CircuitBreakerOptions): boolean {
    return (
      state.probing &&
      state.probeStartedAt !== undefined &&
      this.now() - state.probeStartedAt >= (options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS)
    );
  }

  succeed(key: string, token?: symbol): void {
    const state = this.states.get(key);
    if (!state) return;
    if (token !== undefined && state.probing && state.probeOwner !== undefined && state.probeOwner !== token) {
      // Even if another caller is probing, an active success proves upstream recovered.
      this.states.delete(key);
      return;
    }
    this.states.delete(key);
  }

  fail(key: string, options: CircuitBreakerOptions = {}, token?: symbol): void {
    if (options.enabled === false) return;
    const state = this.states.get(key) || { failures: 0, probing: false };
    const ownsProbe =
      state.probing && (token === state.probeOwner || (token === undefined && state.probeOwner === undefined));
    state.failures += 1;
    if (ownsProbe || state.failures >= (options.failureThreshold ?? 3)) state.openedAt = this.now();
    if (ownsProbe) {
      state.probing = false;
      state.probeOwner = undefined;
      state.probeStartedAt = undefined;
    }
    this.states.delete(key);
    this.states.set(key, state);
    this.evictIfNeeded();
  }

  cancel(key: string, token?: symbol): void {
    const state = this.states.get(key);
    if (!state || !state.probing) return;
    if (token !== undefined && state.probeOwner !== token) return;
    if (token === undefined && state.probeOwner !== undefined) return;
    state.probing = false;
    state.probeOwner = undefined;
    state.probeStartedAt = undefined;
  }

  snapshot(): { tracked: number; open: number; probing: number } {
    const states = [...this.states.values()];
    return {
      tracked: states.length,
      open: states.filter((s) => s.openedAt !== undefined).length,
      probing: states.filter((s) => s.probing).length,
    };
  }

  /** Forget every tracked circuit (including open and probing states). */
  reset(): number {
    const count = this.states.size;
    this.states.clear();
    return count;
  }

  /** Sanitized, bounded circuit summaries. Never includes credentials. */
  details(): { key: string; failures: number; open: boolean; probing: boolean; openedAt?: number }[] {
    return [...this.states.entries()].map(([key, state]) => ({
      key: sanitizeCircuitKey(key),
      failures: state.failures,
      open: state.openedAt !== undefined,
      probing: state.probing,
      ...(state.openedAt !== undefined ? { openedAt: state.openedAt } : {}),
    }));
  }
}

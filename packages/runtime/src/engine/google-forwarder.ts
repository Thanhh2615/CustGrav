/** Google / Cloud Code / AICode upstream forwarding with 16 MiB buffer cap, failover, and observers. */
import type * as http from 'http';
import type * as https from 'https';
import type { CustomModel } from './server';
import type { CloudCodeRouting } from './cloud-code-routing';
import { sanitizeOutgoingGoogleRequestBody } from './model-catalog';
import { forwardNativeGeneration, type NativeSubagentRouting } from './native-subagent-response';
import { attemptGooglePoolFailover, resolveGoogleFailoverPool } from './google-pool-failover';
import { sanitizeUrlForLog } from './http-helpers';

export const MAX_BUFFERED_GOOGLE_RESPONSE_BYTES = 16 * 1024 * 1024;
export const LS_FORWARDED_HEADERS = [
  'authorization',
  'x-codeium-csrf-token',
  'connect-protocol-version',
  'content-type',
] as const;

export interface GoogleForwardLogger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface GoogleForwardDeps {
  httpsRequest: typeof https.request;
  decompressBuffer: (buffer: Buffer, encodingHeader: string | string[] | undefined, maxOutputLength?: number) => Buffer;
  log: GoogleForwardLogger;
  trackUpstream: (request: http.ClientRequest) => void;
  isStopping: () => boolean;
  loadCustomModels: () => CustomModel[];
  recordOfficialQuota: (
    payload: unknown,
    context: { accountId: string; clientId?: string; project?: string; endpoint?: string },
  ) => void;
  inspectUpstreamExperimentsFlags: (upstream: unknown) => void;
  cloudCodeRouting?: CloudCodeRouting;
  aicodeOrigin: string;
}

const AICODE_FETCH_CONFIG_PATH_REGEX = /^\/v1(?:alpha|beta|main)(?:\/[A-Za-z0-9._~-]+)*:fetchConfig$/;

export function normalizeRequestPathname(rawUrl: string): string {
  try {
    return new URL(rawUrl, 'http://localhost').pathname;
  } catch {
    return rawUrl.split(/[?#]/, 1)[0] || '/';
  }
}

export function isAICodeFetchConfigPath(pathname: string, rawUrl?: string): boolean {
  const rawPath = (rawUrl ?? pathname).split(/[?#]/, 1)[0];
  if (/%(?:2e|2f|5c)/i.test(rawPath)) return false;
  if (/(?:^|\/)\.\.?(?:\/|:|$)/.test(rawPath) || pathname.includes('..')) return false;
  if (/^\/v1beta\/models(?:\/|:|$)/.test(pathname)) return false;
  return AICODE_FETCH_CONFIG_PATH_REGEX.test(pathname);
}

export function isAICodePath(pathname: string, rawUrl?: string): boolean {
  return (
    pathname.startsWith('/v1alpha:') ||
    pathname.startsWith('/v1alpha/') ||
    pathname.startsWith('/v1main:') ||
    pathname.startsWith('/v1main/') ||
    isAICodeFetchConfigPath(pathname, rawUrl)
  );
}

export function forwardingHeaders(source: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const headers = { ...source };
  const nominated = String(headers.connection || '')
    .split(',')
    .map((name) => name.trim().toLowerCase());
  for (const name of [
    ...nominated,
    'connection',
    'keep-alive',
    'transfer-encoding',
    'te',
    'trailer',
    'upgrade',
    'proxy-authenticate',
    'proxy-authorization',
  ]) {
    delete headers[name];
  }
  return headers;
}

export function proxyToGoogle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  deps: GoogleForwardDeps,
  nativeSubagent?: NativeSubagentRouting,
): void {
  const requestPathname = normalizeRequestPathname(req.url!);
  if (isAICodePath(requestPathname, req.url!)) {
    forwardToGoogle(req, res, reqBody, deps, nativeSubagent, deps.aicodeOrigin);
    return;
  }
  const generation = requestPathname.includes('generateContent') || requestPathname.includes('streamGenerateContent');
  const quotaSummary = requestPathname === '/v1internal:retrieveUserQuotaSummary';
  const cloudCode = requestPathname.includes('v1internal') || requestPathname.includes('daily-cloudcode');
  if (!deps.cloudCodeRouting || !cloudCode || (!generation && !quotaSummary)) {
    forwardToGoogle(req, res, reqBody, deps, nativeSubagent);
    return;
  }
  const routing = deps.cloudCodeRouting;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close', cancel);
  const resolved =
    quotaSummary && !generation
      ? routing.resolveForGeneration(req.headers, reqBody, controller.signal).catch(() => routing.resolve(req.headers))
      : routing.resolveForGeneration(req.headers, reqBody, controller.signal);
  void resolved
    .then((origin) => {
      if (!res.destroyed && !res.writableEnded) forwardToGoogle(req, res, reqBody, deps, nativeSubagent, origin);
    })
    .catch(() => {
      if (res.destroyed || res.writableEnded) return;
      deps.log.warn('[Proxy] Could not determine the native Cloud Code account route.');
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: { message: 'Could not determine the native Cloud Code account route. Please retry.' },
        }),
      );
    })
    .finally(() => res.off('close', cancel));
}

export function forwardToGoogle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  deps: GoogleForwardDeps,
  nativeSubagent?: NativeSubagentRouting,
  cloudCodeOrigin?: string,
): void {
  const requestPathname = normalizeRequestPathname(req.url!);
  const isAICodeUrl = isAICodePath(requestPathname, req.url!);
  const isCloudCodeUrl =
    !isAICodeUrl && (requestPathname.includes('v1internal') || requestPathname.includes('daily-cloudcode'));
  const targetUrl = isAICodeUrl
    ? cloudCodeOrigin || deps.aicodeOrigin
    : isCloudCodeUrl
      ? cloudCodeOrigin || deps.cloudCodeRouting?.resolve(req.headers) || 'https://daily-cloudcode-pa.googleapis.com'
      : 'https://generativelanguage.googleapis.com';
  const parsedUrl = new URL(req.url!, targetUrl);

  const isGoogleGenerationAction =
    req.method === 'POST' && /:(?:generateContent|streamGenerateContent|countTokens)$/.test(requestPathname);
  const requestEncoding = req.headers['content-encoding'];
  const sanitized = isGoogleGenerationAction
    ? sanitizeOutgoingGoogleRequestBody(
        reqBody,
        Array.isArray(requestEncoding) ? requestEncoding.join(',') : requestEncoding,
      )
    : { body: reqBody, modified: false };
  const outboundBody = sanitized.body;

  const headers = forwardingHeaders(req.headers);
  headers['host'] = parsedUrl.host;
  // Incoming request bodies have already been buffered and decoded by Node.
  // Never replay their chunked wire framing together with a content length.
  headers['content-length'] = String(outboundBody.length);
  if (sanitized.modified) delete headers['content-encoding'];

  const isGeneration = requestPathname.includes('generateContent') || requestPathname.includes('streamGenerateContent');
  const shouldBufferAndModify = isCloudCodeUrl && !isGeneration;
  const failoverEnabled =
    isCloudCodeUrl && isGeneration && !!resolveGoogleFailoverPool(deps.loadCustomModels(), reqBody);

  if (shouldBufferAndModify) {
    delete headers['accept-encoding'];
  }
  if (nativeSubagent) headers['accept-encoding'] = 'identity';
  if (failoverEnabled) headers['accept-encoding'] = 'identity';

  const options: https.RequestOptions = {
    method: req.method,
    headers: headers as Record<string, string>,
  };

  let nativeResponse: http.IncomingMessage | undefined;
  let settled = false;
  const failForwarding = (status: number, message: string) => {
    if (settled) return;
    settled = true;
    if (deps.isStopping() || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message } }));
  };
  const proxyReq = deps.httpsRequest(parsedUrl, options, (proxyRes) => {
    if (
      failoverEnabled &&
      (proxyRes.statusCode === 429 || proxyRes.statusCode === 403 || proxyRes.statusCode === 400)
    ) {
      const chunks: Buffer[] = [];
      let bytes = 0;
      let interrupted = false;
      const failErrorBody = () => {
        if (interrupted) return;
        interrupted = true;
        failForwarding(502, 'Google quota response was interrupted.');
        proxyRes.destroy();
      };
      proxyRes.once('error', failErrorBody);
      proxyRes.once('aborted', failErrorBody);
      proxyRes.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 64 * 1024) failErrorBody();
        else chunks.push(chunk);
      });
      proxyRes.once('end', () => {
        if (interrupted) return;
        const original = Buffer.concat(chunks);
        const failoverReq = (() => {
          if (!sanitized.modified) return req;
          const nextHeaders = { ...req.headers };
          delete nextHeaders['content-encoding'];
          nextHeaders['content-length'] = String(outboundBody.length);
          return Object.assign(Object.create(Object.getPrototypeOf(req)), req, {
            headers: nextHeaders,
          }) as http.IncomingMessage;
        })();
        void attemptGooglePoolFailover(
          failoverReq,
          res,
          outboundBody,
          proxyRes,
          original.toString('utf8'),
          {
            loadCustomModels: deps.loadCustomModels,
            forwardingHeaders,
            trackUpstream: deps.trackUpstream,
            isStopping: deps.isStopping,
            log: deps.log,
          },
          nativeSubagent,
          cloudCodeOrigin || targetUrl,
        )
          .then((handled) => {
            if (settled || deps.isStopping() || res.destroyed || res.writableEnded) return;
            if (handled) {
              settled = true;
              return;
            }
            settled = true;
            const responseHeaders = forwardingHeaders(proxyRes.headers);
            responseHeaders['content-length'] = String(original.length);
            res.writeHead(proxyRes.statusCode || 429, responseHeaders);
            res.end(original);
          })
          .catch(() => failForwarding(502, 'Google account failover failed.'));
      });
      return;
    }
    if (nativeSubagent && isGeneration) {
      nativeResponse = proxyRes;
      const streamHint = req.url!.includes('streamGenerateContent') || req.url!.includes('alt=sse');
      void forwardNativeGeneration(proxyRes, res, nativeSubagent, streamHint).catch((error: unknown) => {
        deps.log.error('[Proxy] Native generation forwarding failed:', error);
        failForwarding(502, 'Native generation forwarding failed.');
      });
      return;
    }

    const safeLogUrl = sanitizeUrlForLog(req.url);
    const handleProxyResFailure = (reason: string) => {
      if (settled) return;
      deps.log.error(`[Proxy] Upstream Google response ${reason} (${req.method} ${safeLogUrl})`);
      failForwarding(502, `Upstream response ${reason}.`);
      proxyRes.destroy();
    };
    proxyRes.once('error', (err) => handleProxyResFailure(`error: ${err.message}`));
    proxyRes.once('aborted', () => handleProxyResFailure('aborted'));
    proxyRes.once('close', () => {
      if (!settled && !proxyRes.complete) {
        handleProxyResFailure('closed prematurely');
      }
    });

    if (shouldBufferAndModify) {
      const responseChunks: Buffer[] = [];
      let totalBytes = 0;
      proxyRes.on('data', (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > MAX_BUFFERED_GOOGLE_RESPONSE_BYTES) {
          deps.log.warn(
            `[Proxy] Buffered upstream response for ${safeLogUrl} exceeded ${MAX_BUFFERED_GOOGLE_RESPONSE_BYTES} byte limit`,
          );
          failForwarding(502, 'Upstream response exceeded buffer limit.');
          proxyRes.destroy();
          proxyReq.destroy();
          return;
        }
        responseChunks.push(buf);
      });
      proxyRes.once('end', () => {
        if (settled || deps.isStopping() || res.destroyed || res.writableEnded || res.socket?.destroyed) return;
        const fullResBody = Buffer.concat(responseChunks);
        const encoding = proxyRes.headers['content-encoding'];
        let decompressed: Buffer;
        try {
          decompressed = deps.decompressBuffer(fullResBody, encoding, MAX_BUFFERED_GOOGLE_RESPONSE_BYTES);
        } catch (err) {
          deps.log.warn(
            `[Proxy] Buffered upstream response for ${safeLogUrl} exceeded ${MAX_BUFFERED_GOOGLE_RESPONSE_BYTES} byte decompressed limit`,
            err instanceof Error ? err.message : String(err),
          );
          failForwarding(502, 'Upstream response exceeded buffer limit.');
          return;
        }
        if (decompressed.length > MAX_BUFFERED_GOOGLE_RESPONSE_BYTES) {
          deps.log.warn(
            `[Proxy] Buffered upstream response for ${safeLogUrl} exceeded ${MAX_BUFFERED_GOOGLE_RESPONSE_BYTES} byte decompressed limit`,
          );
          failForwarding(502, 'Upstream response exceeded buffer limit.');
          return;
        }
        settled = true;
        const textInitial = decompressed.toString('utf-8');
        let text = textInitial;

        deps.log.info(
          `[Proxy] Response for ${safeLogUrl} (status: ${proxyRes.statusCode}, encoding: ${encoding}, length: ${text.length})`,
        );
        // P0-3: Response body content is NOT logged to disk. Only metadata.

        if (deps.cloudCodeRouting && parsedUrl.pathname === '/v1internal:loadCodeAssist') {
          try {
            deps.cloudCodeRouting.observe(req.headers, proxyRes.statusCode || 500, JSON.parse(text));
          } catch {
            /* Invalid responses must not change the account's upstream routing. */
          }
        }

        if (
          parsedUrl.pathname === '/v1internal:listExperiments' &&
          proxyRes.statusCode &&
          proxyRes.statusCode >= 200 &&
          proxyRes.statusCode < 300
        ) {
          try {
            deps.inspectUpstreamExperimentsFlags(JSON.parse(text));
          } catch {
            /* Invalid responses must not alter Mendel diagnostics. */
          }
        }

        if (parsedUrl.pathname === '/v1internal:retrieveUserQuotaSummary' && proxyRes.statusCode === 200) {
          try {
            const authorization = req.headers.authorization;
            const token = typeof authorization === 'string' ? authorization.replace(/^Bearer\s+/i, '').trim() : '';
            const request = JSON.parse(reqBody.toString('utf8')) as Record<string, unknown>;
            const project = typeof request.project === 'string' ? request.project : undefined;
            if (token) {
              for (const model of deps.loadCustomModels()) {
                if (model.provider !== 'google-cloudcode') continue;
                for (const account of model.googleAccounts || []) {
                  if (account.accessToken?.trim() !== token) continue;
                  deps.recordOfficialQuota(JSON.parse(text), {
                    accountId: account.id,
                    clientId: account.clientId,
                    project,
                    endpoint: parsedUrl.origin,
                  });
                }
              }
            }
          } catch {
            /* Unattributed or malformed quota responses must not change saved account measurements. */
          }
        }

        const proxyHost = req.headers.host || 'localhost';
        text = text.replace(/https:(\/\/)daily-cloudcode-pa\.googleapis\.com/g, `http:$1${proxyHost}`);
        text = text.replace(/https:(\/\/)cloudcode-pa\.googleapis\.com/g, `http:$1${proxyHost}`);
        text = text.replace(/https:(\/\/)generativelanguage\.googleapis\.com/g, `http:$1${proxyHost}`);

        const modifiedHeaders = forwardingHeaders(proxyRes.headers);
        delete modifiedHeaders['content-encoding'];

        const modifiedBuffer = Buffer.from(text, 'utf-8');
        modifiedHeaders['content-length'] = String(modifiedBuffer.length);

        res.writeHead(proxyRes.statusCode || 200, modifiedHeaders as Record<string, string>);
        res.end(modifiedBuffer);
      });
    } else {
      proxyRes.once('end', () => {
        settled = true;
      });
      res.writeHead(proxyRes.statusCode || 200, forwardingHeaders(proxyRes.headers));
      proxyRes.pipe(res);
    }
  });

  proxyReq.on('error', (err) => {
    deps.log.error('[Proxy] Google Forwarding Error:', err);
    if (nativeResponse) {
      nativeResponse.destroy(err);
      return;
    }
    failForwarding(502, 'Proxy forwarding failed: ' + err.message);
  });
  proxyReq.setTimeout(isGeneration ? 300_000 : 60_000, () => {
    deps.log.error(`[Proxy] Google proxy request timed out after ${isGeneration ? '300s' : '60s'}`);
    if (nativeResponse) nativeResponse.destroy(new Error('Google API request timed out'));
    else failForwarding(504, 'Google API request timed out');
    proxyReq.destroy();
  });
  res.once('close', () => {
    if (!res.writableFinished) proxyReq.destroy();
  });
  deps.trackUpstream(proxyReq);

  if (outboundBody) {
    proxyReq.write(outboundBody);
  }
  proxyReq.end();
}

import type * as http from 'http';
import type * as https from 'https';
import type * as fs from 'fs';
import { StringDecoder } from 'string_decoder';

export const MAX_FILE_RESOLVE_BYTES = 20 * 1024 * 1024;

export class LocalFileValidationError extends Error {}

export interface FileResolverDeps {
  fs: Pick<typeof fs, 'existsSync' | 'statSync' | 'readFileSync'>;
  https: Pick<typeof https, 'request'>;
  warn: (message: string, detail: string) => void;
  isStopping: () => boolean;
  trackUpstream: (request: http.ClientRequest) => void;
  localFilePath: (url: URL) => string;
  authenticatedGoogleFileUrl: (raw: string) => URL | null | undefined;
}

export interface FileResolvableBody {
  contents?: {
    parts?: unknown[];
    role?: string;
  }[];
}

function downloadFileContent(url: string, authHeader: string, deps: FileResolverDeps): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = deps.authenticatedGoogleFileUrl(url);
    if (!u) {
      reject(new Error('Authenticated file downloads require a Google API HTTPS URL'));
      return;
    }
    const request = deps.https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: 'GET',
        headers: { Authorization: authHeader },
        timeout: 30000,
      },
      (res) => {
        res.on('error', reject);
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('HTTP ' + res.statusCode));
          return;
        }
        const decoder = new StringDecoder('utf8');
        let decodedText = '';
        let totalBytes = 0;
        let overflowed = false;
        res.on('data', (c: Buffer) => {
          if (overflowed) return;
          const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
          totalBytes += buf.length;
          if (totalBytes > MAX_FILE_RESOLVE_BYTES) {
            overflowed = true;
            res.destroy();
            reject(new Error('Downloaded file exceeds maximum allowed size'));
            return;
          }
          decodedText += decoder.write(buf);
        });
        res.on('end', () => {
          if (overflowed) return;
          resolve(decodedText + decoder.end());
        });
      },
    );
    request.on('error', reject);
    request.on('timeout', () => request.destroy(new Error('File download timed out')));
    deps.trackUpstream(request);
    request.end();
  });
}

export async function resolveRequestFileData(
  body: FileResolvableBody,
  reqHeaders: Record<string, string | string[] | undefined>,
  downstream: http.ServerResponse,
  deps: FileResolverDeps,
): Promise<void> {
  const contents = body.contents;
  if (!Array.isArray(contents)) return;
  const authHeader = (reqHeaders['authorization'] || reqHeaders['Authorization'] || '') as string;
  for (const item of contents) {
    if (!item || typeof item !== 'object' || !Array.isArray(item.parts)) continue;
    for (let i = 0; i < item.parts.length; i++) {
      if (deps.isStopping() || downstream.destroyed || downstream.writableEnded) return;
      const p = item.parts[i] as Record<string, unknown> | null | undefined;
      if (!p || typeof p !== 'object') continue;
      const fd = p.fileData as { mimeType?: string; fileUri?: string } | undefined;
      if (!fd || typeof fd !== 'object' || typeof fd.fileUri !== 'string' || !fd.fileUri) continue;
      // Keep image bytes/URLs intact for the wire-format translator. In particular,
      // never decode a binary image as UTF-8 or send incoming Google credentials
      // to an arbitrary image URL. Remote images must be accessible to the provider.
      const normalizedMime = typeof fd.mimeType === 'string' ? fd.mimeType.split(';')[0].trim().toLowerCase() : '';
      if (normalizedMime.startsWith('image/') || /^data:image\//i.test(fd.fileUri)) continue;
      try {
        const uri = fd.fileUri;
        let fileContent = '';
        if (uri.startsWith('file://')) {
          // Same rule as the translators: local paths only, never a network share.
          const fp = deps.localFilePath(new URL(uri));
          if (deps.fs.existsSync(fp)) {
            const stat = deps.fs.statSync(fp);
            if (!stat.isFile()) {
              throw new LocalFileValidationError('Local file URI must point to a regular file');
            }
            if (stat.size > MAX_FILE_RESOLVE_BYTES) {
              throw new LocalFileValidationError('Local file exceeds maximum allowed size');
            }
            if (normalizedMime === 'application/pdf') {
              const rawBytes = deps.fs.readFileSync(fp);
              item.parts[i] = {
                inlineData: { mimeType: 'application/pdf', data: rawBytes.toString('base64') },
              };
              continue;
            }
            fileContent = deps.fs.readFileSync(fp, 'utf-8');
          }
        } else if (authHeader && deps.authenticatedGoogleFileUrl(uri)) {
          fileContent = await downloadFileContent(uri, authHeader, deps);
        }
        if (fileContent) {
          item.parts[i] = { text: '[File content]:\n\n' + fileContent };
        }
      } catch (e) {
        if (e instanceof LocalFileValidationError) throw e;
        deps.warn('[Proxy] File resolve failed:', (e as Error).message);
      }
    }
  }
}

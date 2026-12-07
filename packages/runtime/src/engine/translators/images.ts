/** Image inputs shared by the OpenAI and Anthropic request translators. */
import { lstatSync, readFileSync, statSync } from 'fs';
import {
  assertUserImageParts,
  hasImagePart,
  isImageDataUrl,
  isImageMimeType,
  nestedFunctionResponseParts,
  normalizeBase64Payload,
  omitUnsupportedToolImages,
  parseImageBase64,
  parseImageDataUrl,
  parseImageMimeType,
  type GeminiImagePart,
  type GeminiNestedFunctionResponse,
  type ImageSource,
} from '@custgrav/kernel';
import { localFilePath } from '../loopback-security';

export {
  assertUserImageParts,
  hasImagePart,
  localFilePath,
  nestedFunctionResponseParts,
  normalizeBase64Payload,
  omitUnsupportedToolImages,
  type GeminiImagePart,
  type GeminiNestedFunctionResponse,
  type ImageSource,
};

/**
 * Read a local attachment only after proving it is a regular file within a
 * bounded byte budget. Paths are never echoed, so a provider error can not
 * reveal the user's filesystem layout.
 */
export function readBoundedLocalFile(localPath: string, maxBytes = 20 * 1024 * 1024): Buffer {
  const unreadable = 'Unable to read the local file. Check that it exists, is a regular file, and is within the size limit.';
  let size: number;
  try {
    if (lstatSync(localPath).isSymbolicLink()) throw new Error('symlink');
    const stats = statSync(localPath);
    if (!stats.isFile() || stats.size > maxBytes) throw new Error('unsupported file');
    size = stats.size;
  } catch {
    throw new Error(unreadable);
  }
  let data: Buffer;
  try {
    data = readFileSync(localPath);
  } catch {
    throw new Error(unreadable);
  }
  if (data.length > maxBytes || data.length !== size) throw new Error(unreadable);
  return data;
}

/** Never fetch remote URLs here; the selected provider resolves them. */
export function getImageSource(part: GeminiImagePart): ImageSource | undefined {
  if (part.inlineData && isImageMimeType(part.inlineData.mimeType)) {
    return {
      type: 'base64',
      media_type: parseImageMimeType(part.inlineData.mimeType),
      data: parseImageBase64(part.inlineData.data),
    };
  }
  if (!part.fileData || (!isImageMimeType(part.fileData.mimeType) && !isImageDataUrl(part.fileData.fileUri))) {
    return undefined;
  }
  const file = part.fileData;
  if (isImageDataUrl(file.fileUri)) {
    return parseImageDataUrl(file.fileUri, file.mimeType);
  }
  const mediaType = parseImageMimeType(file.mimeType);
  let url: URL;
  try {
    url = new URL(file.fileUri);
  } catch {
    throw new Error('Invalid image URL. Use a file, HTTP, or HTTPS URL.');
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    if (url.username || url.password) throw new Error('Image URLs must not contain embedded credentials.');
    return { type: 'url', url: file.fileUri };
  }
  if (url.protocol !== 'file:') throw new Error('Unsupported image URL. Use a file, HTTP, or HTTPS URL.');
  const localPath = localFilePath(url);
  let data: Buffer;
  try {
    data = readBoundedLocalFile(localPath);
  } catch {
    // Filesystem errors include local paths; expose only a safe, actionable message.
    throw new Error('Unable to read the local image file. Check that it exists and is readable.');
  }
  if (!data.length) throw new Error('Invalid image input: the local image file is empty.');
  return { type: 'base64', media_type: mediaType, data: data.toString('base64') };
}

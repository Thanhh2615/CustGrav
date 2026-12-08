/** Image inputs shared by the OpenAI and Anthropic request translators. */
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
import {
  extractActiveWorkspaceDirsFromSystemInstruction,
  isBinaryAttachment,
  MAX_FILE_RESOLVE_BYTES,
  readSafeLocalAttachment,
  type SafeLocalFileOptions,
} from '../file-resolver';
import { localFilePath } from '../loopback-security';

export type LocalFileAccessOptions = Pick<
  SafeLocalFileOptions,
  'allowedDirs' | 'extraAllowedDirs' | 'deniedDirs' | 'homeDir' | 'env'
>;

export {
  assertUserImageParts,
  extractActiveWorkspaceDirsFromSystemInstruction,
  hasImagePart,
  isBinaryAttachment,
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
export function readBoundedLocalFile(
  localPath: string,
  maxBytes = MAX_FILE_RESOLVE_BYTES,
  options?: Pick<
    SafeLocalFileOptions,
    'mimeType' | 'allowedDirs' | 'extraAllowedDirs' | 'deniedDirs' | 'homeDir' | 'env'
  >,
): Buffer {
  const unreadable =
    'Unable to read the local file. Check that it exists, is a regular file, and is within the size limit.';
  try {
    const data = readSafeLocalAttachment(localPath, {
      ...options,
      maxBytes,
      missingOk: false,
    });
    if (!data) throw new Error('missing');
    return data;
  } catch {
    throw new Error(unreadable);
  }
}

/** Never fetch remote URLs here; the selected provider resolves them. */
export function getImageSource(part: GeminiImagePart, fileOptions?: LocalFileAccessOptions): ImageSource | undefined {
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
    data = readBoundedLocalFile(localPath, MAX_FILE_RESOLVE_BYTES, { ...fileOptions, mimeType: mediaType });
  } catch {
    // Filesystem errors include local paths; expose only a safe, actionable message.
    throw new Error('Unable to read the local image file. Check that it exists and is readable.');
  }
  if (!data.length) throw new Error('Invalid image input: the local image file is empty.');
  return { type: 'base64', media_type: mediaType, data: data.toString('base64') };
}

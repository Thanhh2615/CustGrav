/** Image inputs shared by the OpenAI and Anthropic request translators. */
import { assertUserImageParts, hasImagePart, nestedFunctionResponseParts, normalizeBase64Payload, omitUnsupportedToolImages, type GeminiImagePart, type GeminiNestedFunctionResponse, type ImageSource } from '@custgrav/kernel';
import { extractActiveWorkspaceDirsFromSystemInstruction, isBinaryAttachment, type SafeLocalFileOptions } from '../file-resolver';
import { localFilePath } from '../loopback-security';
export type LocalFileAccessOptions = Pick<SafeLocalFileOptions, 'allowedDirs' | 'extraAllowedDirs' | 'deniedDirs' | 'homeDir' | 'env'>;
export { assertUserImageParts, extractActiveWorkspaceDirsFromSystemInstruction, hasImagePart, isBinaryAttachment, localFilePath, nestedFunctionResponseParts, normalizeBase64Payload, omitUnsupportedToolImages, type GeminiImagePart, type GeminiNestedFunctionResponse, type ImageSource, };
/**
 * Read a local attachment only after proving it is a regular file within a
 * bounded byte budget. Paths are never echoed, so a provider error can not
 * reveal the user's filesystem layout.
 */
export declare function readBoundedLocalFile(localPath: string, maxBytes?: number, options?: Pick<SafeLocalFileOptions, 'mimeType' | 'allowedDirs' | 'extraAllowedDirs' | 'deniedDirs' | 'homeDir' | 'env'>): Buffer;
/** Never fetch remote URLs here; the selected provider resolves them. */
export declare function getImageSource(part: GeminiImagePart, fileOptions?: LocalFileAccessOptions): ImageSource | undefined;
//# sourceMappingURL=images.d.ts.map
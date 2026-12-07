import { assertUserImageParts, hasImagePart, nestedFunctionResponseParts, normalizeBase64Payload, omitUnsupportedToolImages, type GeminiImagePart, type GeminiNestedFunctionResponse, type ImageSource } from '@custgrav/kernel';
import { localFilePath } from '../loopback-security';
export { assertUserImageParts, hasImagePart, localFilePath, nestedFunctionResponseParts, normalizeBase64Payload, omitUnsupportedToolImages, type GeminiImagePart, type GeminiNestedFunctionResponse, type ImageSource, };
/**
 * Read a local attachment only after proving it is a regular file within a
 * bounded byte budget. Paths are never echoed, so a provider error can not
 * reveal the user's filesystem layout.
 */
export declare function readBoundedLocalFile(localPath: string, maxBytes?: number): Buffer;
/** Never fetch remote URLs here; the selected provider resolves them. */
export declare function getImageSource(part: GeminiImagePart): ImageSource | undefined;
//# sourceMappingURL=images.d.ts.map
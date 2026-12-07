"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.omitUnsupportedToolImages = exports.normalizeBase64Payload = exports.nestedFunctionResponseParts = exports.localFilePath = exports.hasImagePart = exports.assertUserImageParts = void 0;
exports.readBoundedLocalFile = readBoundedLocalFile;
exports.getImageSource = getImageSource;
/** Image inputs shared by the OpenAI and Anthropic request translators. */
const fs_1 = require("fs");
const kernel_1 = require("../../kernel/index.js");
Object.defineProperty(exports, "assertUserImageParts", { enumerable: true, get: function () { return kernel_1.assertUserImageParts; } });
Object.defineProperty(exports, "hasImagePart", { enumerable: true, get: function () { return kernel_1.hasImagePart; } });
Object.defineProperty(exports, "nestedFunctionResponseParts", { enumerable: true, get: function () { return kernel_1.nestedFunctionResponseParts; } });
Object.defineProperty(exports, "normalizeBase64Payload", { enumerable: true, get: function () { return kernel_1.normalizeBase64Payload; } });
Object.defineProperty(exports, "omitUnsupportedToolImages", { enumerable: true, get: function () { return kernel_1.omitUnsupportedToolImages; } });
const loopback_security_1 = require("../loopback-security");
Object.defineProperty(exports, "localFilePath", { enumerable: true, get: function () { return loopback_security_1.localFilePath; } });
/**
 * Read a local attachment only after proving it is a regular file within a
 * bounded byte budget. Paths are never echoed, so a provider error can not
 * reveal the user's filesystem layout.
 */
function readBoundedLocalFile(localPath, maxBytes = 20 * 1024 * 1024) {
    const unreadable = 'Unable to read the local file. Check that it exists, is a regular file, and is within the size limit.';
    let size;
    try {
        if ((0, fs_1.lstatSync)(localPath).isSymbolicLink())
            throw new Error('symlink');
        const stats = (0, fs_1.statSync)(localPath);
        if (!stats.isFile() || stats.size > maxBytes)
            throw new Error('unsupported file');
        size = stats.size;
    }
    catch {
        throw new Error(unreadable);
    }
    let data;
    try {
        data = (0, fs_1.readFileSync)(localPath);
    }
    catch {
        throw new Error(unreadable);
    }
    if (data.length > maxBytes || data.length !== size)
        throw new Error(unreadable);
    return data;
}
/** Never fetch remote URLs here; the selected provider resolves them. */
function getImageSource(part) {
    if (part.inlineData && (0, kernel_1.isImageMimeType)(part.inlineData.mimeType)) {
        return {
            type: 'base64',
            media_type: (0, kernel_1.parseImageMimeType)(part.inlineData.mimeType),
            data: (0, kernel_1.parseImageBase64)(part.inlineData.data),
        };
    }
    if (!part.fileData || (!(0, kernel_1.isImageMimeType)(part.fileData.mimeType) && !(0, kernel_1.isImageDataUrl)(part.fileData.fileUri))) {
        return undefined;
    }
    const file = part.fileData;
    if ((0, kernel_1.isImageDataUrl)(file.fileUri)) {
        return (0, kernel_1.parseImageDataUrl)(file.fileUri, file.mimeType);
    }
    const mediaType = (0, kernel_1.parseImageMimeType)(file.mimeType);
    let url;
    try {
        url = new URL(file.fileUri);
    }
    catch {
        throw new Error('Invalid image URL. Use a file, HTTP, or HTTPS URL.');
    }
    if (url.protocol === 'http:' || url.protocol === 'https:') {
        if (url.username || url.password)
            throw new Error('Image URLs must not contain embedded credentials.');
        return { type: 'url', url: file.fileUri };
    }
    if (url.protocol !== 'file:')
        throw new Error('Unsupported image URL. Use a file, HTTP, or HTTPS URL.');
    const localPath = (0, loopback_security_1.localFilePath)(url);
    let data;
    try {
        data = readBoundedLocalFile(localPath);
    }
    catch {
        // Filesystem errors include local paths; expose only a safe, actionable message.
        throw new Error('Unable to read the local image file. Check that it exists and is readable.');
    }
    if (!data.length)
        throw new Error('Invalid image input: the local image file is empty.');
    return { type: 'base64', media_type: mediaType, data: data.toString('base64') };
}
//# sourceMappingURL=images.js.map
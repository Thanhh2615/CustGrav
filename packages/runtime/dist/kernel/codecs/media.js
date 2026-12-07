"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isImageMimeType = isImageMimeType;
exports.isImageDataUrl = isImageDataUrl;
exports.hasImagePart = hasImagePart;
exports.assertUserImageParts = assertUserImageParts;
exports.omitUnsupportedToolImages = omitUnsupportedToolImages;
exports.nestedFunctionResponseParts = nestedFunctionResponseParts;
exports.parseImageMimeType = parseImageMimeType;
exports.normalizeBase64Payload = normalizeBase64Payload;
exports.parseImageBase64 = parseImageBase64;
exports.parseImageDataUrl = parseImageDataUrl;
const OMITTED_IMAGE_PLACEHOLDER = '[Image omitted: this model does not support image input.]';
function isImageMimeType(mimeType) {
    return typeof mimeType === 'string' && /^image\//i.test(mimeType.trim());
}
function isImageDataUrl(value) {
    return typeof value === 'string' && /^data:image\//i.test(value);
}
function hasImagePart(part) {
    return (isImageMimeType(part.inlineData?.mimeType) ||
        isImageMimeType(part.fileData?.mimeType) ||
        isImageDataUrl(part.fileData?.fileUri));
}
function assertUserImageParts(parts, role) {
    if (role !== 'user' && parts.some(hasImagePart)) {
        throw new Error('Image inputs are only supported in user messages.');
    }
}
function isImageAttachment(field, attachment) {
    if (!attachment || typeof attachment !== 'object')
        return false;
    const record = attachment;
    return ((typeof record.mimeType === 'string' && /^image\//i.test(record.mimeType.trim())) ||
        (field === 'fileData' && typeof record.fileUri === 'string' && /^data:image\//i.test(record.fileUri)));
}
function hasImageAttachment(part) {
    return isImageAttachment('inlineData', part.inlineData) || isImageAttachment('fileData', part.fileData);
}
function withoutImageAttachment(part) {
    const copy = { ...part };
    for (const field of ['inlineData', 'fileData']) {
        if (isImageAttachment(field, copy[field]))
            delete copy[field];
    }
    return copy;
}
function omitUnsupportedToolImages(body, supportsImages) {
    if (supportsImages)
        return body;
    const contents = body.contents;
    if (!Array.isArray(contents))
        return body;
    let changed = false;
    const mapped = contents.map((content) => {
        const item = content;
        if (!Array.isArray(item.parts))
            return content;
        let touched = false;
        const parts = item.parts.map((rawPart) => {
            const part = (rawPart || {});
            const response = part.functionResponse;
            if (!response || typeof response !== 'object' || !Array.isArray(response.parts))
                return rawPart;
            const nestedParts = response.parts.map((nested) => (nested || {}));
            if (!nestedParts.some(hasImageAttachment))
                return rawPart;
            touched = true;
            return { ...part, functionResponse: { ...response, parts: nestedParts.map(withoutImageAttachment) } };
        });
        if (!touched)
            return content;
        changed = true;
        return { ...item, parts: [...parts, { text: OMITTED_IMAGE_PLACEHOLDER }] };
    });
    return changed ? { ...body, contents: mapped } : body;
}
function nestedFunctionResponseParts(part) {
    const nested = part.functionResponse?.parts;
    return Array.isArray(nested) ? nested : [];
}
function parseImageMimeType(value) {
    const base = (typeof value === 'string' ? value.trim().toLowerCase() : '').split(';', 1)[0].trim();
    const normalized = base === 'image/jpg' ? 'image/jpeg' : base;
    if (normalized === 'image/jpeg' ||
        normalized === 'image/png' ||
        normalized === 'image/gif' ||
        normalized === 'image/webp') {
        return normalized;
    }
    throw new Error('Unsupported image format. Use JPEG, PNG, GIF, or WebP.');
}
/** Normalize and validate base64 data (whitespace stripped, unpadded length padded to 4). */
function normalizeBase64Payload(data) {
    if (typeof data !== 'string')
        return undefined;
    const normalized = data.replace(/\s/g, '');
    if (!normalized ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized) ||
        normalized.length % 4 === 1 ||
        (normalized.includes('=') && normalized.length % 4 !== 0)) {
        return undefined;
    }
    const remainder = normalized.length % 4;
    return remainder === 2 ? `${normalized}==` : remainder === 3 ? `${normalized}=` : normalized;
}
function parseImageBase64(data) {
    const normalized = normalizeBase64Payload(data);
    if (!normalized)
        throw new Error('Invalid image input: expected base64 image data.');
    return normalized;
}
function parseImageDataUrl(fileUri, declaredMimeType) {
    const comma = fileUri.indexOf(',');
    const header = comma >= 0 ? fileUri.slice(5, comma) : '';
    const payload = comma >= 0 ? fileUri.slice(comma + 1) : '';
    const tokens = header
        .split(';')
        .map((token) => token.trim())
        .filter(Boolean);
    if (comma < 0 ||
        tokens.length < 2 ||
        !/^image\/[^;,]+$/i.test(tokens[0]) ||
        !tokens.slice(1).some((token) => token.toLowerCase() === 'base64')) {
        throw new Error('Invalid image data URL. Use a base64-encoded JPEG, PNG, GIF, or WebP image.');
    }
    const mediaType = parseImageMimeType(tokens[0]);
    if (declaredMimeType && parseImageMimeType(declaredMimeType) !== mediaType) {
        throw new Error('Invalid image input: the declared format does not match the image data URL.');
    }
    return { type: 'base64', media_type: mediaType, data: parseImageBase64(payload) };
}
//# sourceMappingURL=media.js.map
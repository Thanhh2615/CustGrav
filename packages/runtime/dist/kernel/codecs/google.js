"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mapGeminiToGoogle = mapGeminiToGoogle;
exports.mapGoogleToGemini = mapGoogleToGemini;
exports.mapGoogleChunkToGemini = mapGoogleChunkToGemini;
exports.getGoogleApiUrl = getGoogleApiUrl;
const signatures_js_1 = require("../signatures.js");
function mapGeminiToGoogle(geminiBody, _modelName) {
    const body = { ...geminiBody };
    delete body.model;
    delete body.modelId;
    delete body.model_id;
    delete body.stream;
    delete body.sessionId;
    delete body.conversationId;
    delete body.labels;
    return (0, signatures_js_1.sanitizeGoogleRequestObject)(body).value;
}
function mapGoogleToGemini(googleRes, _modelName) {
    return googleRes;
}
function mapGoogleChunkToGemini(chunk, _modelName) {
    if (!chunk || typeof chunk !== 'object')
        return null;
    const data = chunk;
    const outerMetadata = {
        ...(data.usageMetadata !== undefined ? { usageMetadata: data.usageMetadata } : {}),
        ...(data.promptFeedback !== undefined ? { promptFeedback: data.promptFeedback } : {}),
        ...(data.modelVersion !== undefined ? { modelVersion: data.modelVersion } : {}),
    };
    if (!data.candidates || data.candidates.length === 0) {
        if (Object.keys(outerMetadata).length === 0)
            return null;
        return {
            content: { parts: [], role: 'model' },
            index: 0,
            ...outerMetadata,
        };
    }
    const candidate = data.candidates[0];
    const candidateMetadata = {
        ...(candidate.safetyRatings !== undefined ? { safetyRatings: candidate.safetyRatings } : {}),
        ...(candidate.groundingMetadata !== undefined ? { groundingMetadata: candidate.groundingMetadata } : {}),
        ...(candidate.citationMetadata !== undefined ? { citationMetadata: candidate.citationMetadata } : {}),
        ...(candidate.urlContextMetadata !== undefined ? { urlContextMetadata: candidate.urlContextMetadata } : {}),
        ...(candidate.continuationToken !== undefined ? { continuationToken: candidate.continuationToken } : {}),
    };
    const parts = candidate.content?.parts;
    if (!parts || parts.length === 0) {
        if (candidate.finishReason || Object.keys(candidateMetadata).length > 0 || Object.keys(outerMetadata).length > 0) {
            return {
                content: { parts: [], role: 'model' },
                ...(candidate.finishReason ? { finishReason: candidate.finishReason } : {}),
                index: candidate.index ?? 0,
                ...candidateMetadata,
                ...outerMetadata,
            };
        }
        return null;
    }
    return {
        content: candidate.content,
        finishReason: candidate.finishReason || 'OTHER',
        index: candidate.index ?? 0,
        ...candidateMetadata,
        ...outerMetadata,
    };
}
function getGoogleApiUrl(baseUrl, modelName, isStream) {
    const url = new URL(baseUrl);
    let pathname = url.pathname.replace(/\/+$/, '').replace(/:(?:streamGenerateContent|generateContent)$/, '');
    const modelsIndex = pathname.lastIndexOf('/models/');
    const existingModel = modelsIndex >= 0 ? pathname.slice(modelsIndex + 8) : '';
    let decodedExisting = existingModel;
    try {
        decodedExisting = decodeURIComponent(existingModel);
    }
    catch {
        decodedExisting = existingModel;
    }
    const chosenModel = (modelName || '').replace(/^models\//, '') || decodedExisting;
    if (!chosenModel)
        throw new Error('Google endpoint requires a model name');
    if (modelsIndex >= 0)
        pathname = pathname.slice(0, modelsIndex);
    else if (pathname.endsWith('/models'))
        pathname = pathname.slice(0, -7);
    if (!pathname)
        pathname = '/v1beta';
    url.pathname = `${pathname}/models/${encodeURIComponent(chosenModel)}:${isStream ? 'streamGenerateContent' : 'generateContent'}`;
    if (isStream)
        url.searchParams.set('alt', 'sse');
    else if (url.searchParams.get('alt') === 'sse')
        url.searchParams.delete('alt');
    return url.toString();
}
//# sourceMappingURL=google.js.map
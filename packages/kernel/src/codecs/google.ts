import { sanitizeGoogleRequestObject } from '../signatures.js';
import type { GeminiWireRequestBody, GeminiWireStreamChunk } from './types.js';

export function mapGeminiToGoogle(geminiBody: GeminiWireRequestBody, _modelName: string): GeminiWireRequestBody {
  const body = { ...geminiBody } as GeminiWireRequestBody & {
    stream?: boolean;
    model_id?: string;
    sessionId?: string;
    conversationId?: string;
    labels?: unknown;
  };
  delete body.model;
  delete body.modelId;
  delete body.model_id;
  delete body.stream;
  delete body.sessionId;
  delete body.conversationId;
  delete body.labels;
  return sanitizeGoogleRequestObject(body).value;
}

export function mapGoogleToGemini(googleRes: unknown, _modelName: string): unknown {
  return googleRes;
}

export function mapGoogleChunkToGemini(chunk: unknown, _modelName: string): Record<string, unknown> | null {
  if (!chunk || typeof chunk !== 'object') return null;

  const data = chunk as GeminiWireStreamChunk;
  const outerMetadata: Record<string, unknown> = {
    ...(data.usageMetadata !== undefined ? { usageMetadata: data.usageMetadata } : {}),
    ...(data.promptFeedback !== undefined ? { promptFeedback: data.promptFeedback } : {}),
    ...(data.modelVersion !== undefined ? { modelVersion: data.modelVersion } : {}),
  };

  if (!data.candidates || data.candidates.length === 0) {
    if (Object.keys(outerMetadata).length === 0) return null;
    return {
      content: { parts: [], role: 'model' },
      index: 0,
      ...outerMetadata,
    };
  }

  const candidate = data.candidates[0];
  const candidateMetadata: Record<string, unknown> = {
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

export function getGoogleApiUrl(baseUrl: string, modelName: string, isStream: boolean): string {
  const url = new URL(baseUrl);
  let pathname = url.pathname.replace(/\/+$/, '').replace(/:(?:streamGenerateContent|generateContent)$/, '');
  const modelsIndex = pathname.lastIndexOf('/models/');
  const existingModel = modelsIndex >= 0 ? pathname.slice(modelsIndex + 8) : '';
  let decodedExisting = existingModel;
  try {
    decodedExisting = decodeURIComponent(existingModel);
  } catch {
    decodedExisting = existingModel;
  }
  const chosenModel = (modelName || '').replace(/^models\//, '') || decodedExisting;
  if (!chosenModel) throw new Error('Google endpoint requires a model name');
  if (modelsIndex >= 0) pathname = pathname.slice(0, modelsIndex);
  else if (pathname.endsWith('/models')) pathname = pathname.slice(0, -7);
  if (!pathname) pathname = '/v1beta';
  url.pathname = `${pathname}/models/${encodeURIComponent(chosenModel)}:${isStream ? 'streamGenerateContent' : 'generateContent'}`;
  if (isStream) url.searchParams.set('alt', 'sse');
  else if (url.searchParams.get('alt') === 'sse') url.searchParams.delete('alt');
  return url.toString();
}

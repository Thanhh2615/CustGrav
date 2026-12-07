import log from 'electron-log';
import { normalizeOllamaApiUrl, translateOllamaError } from '@custgrav/kernel';

export { mapGeminiToOpenAI, mapOpenAIToGemini, mapOpenAIChunkToGemini } from './openai';
export { translateOllamaError };

export function getOllamaApiUrl(baseUrl: string): string {
  const { url, addedDefaultPort } = normalizeOllamaApiUrl(baseUrl);
  if (addedDefaultPort) {
    log.info('[OllamaTranslator] Added default Ollama port 11434');
  }
  return url;
}

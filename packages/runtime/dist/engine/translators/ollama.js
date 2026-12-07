"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.translateOllamaError = exports.mapOpenAIChunkToGemini = exports.mapOpenAIToGemini = exports.mapGeminiToOpenAI = void 0;
exports.getOllamaApiUrl = getOllamaApiUrl;
const electron_log_1 = __importDefault(require("electron-log"));
const kernel_1 = require("../../kernel/index.js");
Object.defineProperty(exports, "translateOllamaError", { enumerable: true, get: function () { return kernel_1.translateOllamaError; } });
var openai_1 = require("./openai");
Object.defineProperty(exports, "mapGeminiToOpenAI", { enumerable: true, get: function () { return openai_1.mapGeminiToOpenAI; } });
Object.defineProperty(exports, "mapOpenAIToGemini", { enumerable: true, get: function () { return openai_1.mapOpenAIToGemini; } });
Object.defineProperty(exports, "mapOpenAIChunkToGemini", { enumerable: true, get: function () { return openai_1.mapOpenAIChunkToGemini; } });
function getOllamaApiUrl(baseUrl) {
    const { url, addedDefaultPort } = (0, kernel_1.normalizeOllamaApiUrl)(baseUrl);
    if (addedDefaultPort) {
        electron_log_1.default.info('[OllamaTranslator] Added default Ollama port 11434');
    }
    return url;
}
//# sourceMappingURL=ollama.js.map
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeOllamaApiUrl = normalizeOllamaApiUrl;
exports.translateOllamaError = translateOllamaError;
function normalizeOllamaApiUrl(baseUrl) {
    const parsed = new URL(baseUrl);
    if (/\/api\//.test(parsed.pathname)) {
        return { url: parsed.toString(), addedDefaultPort: false };
    }
    let pathname = parsed.pathname.replace(/\/+$/, '');
    let addedDefaultPort = false;
    if (parsed.protocol === 'http:' && parsed.hostname === 'localhost' && !parsed.port) {
        parsed.port = '11434';
        addedDefaultPort = true;
    }
    if (pathname.endsWith('/v1')) {
        pathname += '/chat/completions';
    }
    else if (!/\/(?:chat\/completions|completions)$/.test(pathname)) {
        pathname += '/v1/chat/completions';
    }
    parsed.pathname = pathname;
    return { url: parsed.toString(), addedDefaultPort };
}
function translateOllamaError(statusCode, body) {
    if (body.includes('ECONNREFUSED') || body.includes('connect ECONNREFUSED')) {
        return 'Ollama is not running. Start it with `ollama serve` or launch the Ollama desktop app.';
    }
    if (statusCode === 404 || (body.includes('model') && body.includes('not found'))) {
        const modelMatch = body.match(/model ['"]([^'"]+)['"]/);
        const modelName = modelMatch ? modelMatch[1] : 'unknown';
        return `Ollama model "${modelName}" not found. Pull it: ollama pull ${modelName}`;
    }
    if (statusCode >= 500) {
        return `Ollama server error (${statusCode}). Check if Ollama has enough resources (RAM/VRAM).`;
    }
    return `Ollama error (${statusCode}): ${body.substring(0, 200)}`;
}
//# sourceMappingURL=ollama.js.map
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseToolArgs = parseToolArgs;
exports.collectToolSchemas = collectToolSchemas;
exports.resolveDeltaToolIndex = resolveDeltaToolIndex;
function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function parseToolArgs(raw) {
    if (raw === null || raw === undefined)
        return {};
    if (typeof raw === 'object')
        return raw;
    try {
        return JSON.parse(raw);
    }
    catch {
        return {};
    }
}
function collectToolSchemas(body) {
    const schemas = new Map();
    if (!body || typeof body !== 'object')
        return schemas;
    const tools = body.tools;
    if (!Array.isArray(tools))
        return schemas;
    for (const group of tools) {
        if (!group || typeof group !== 'object')
            continue;
        const declarations = group.functionDeclarations;
        if (!Array.isArray(declarations))
            continue;
        for (const declaration of declarations) {
            if (!declaration || typeof declaration !== 'object')
                continue;
            const decl = declaration;
            if (typeof decl.name !== 'string')
                continue;
            schemas.set(decl.name, schemas.has(decl.name) ? undefined : (decl.parametersJsonSchema ?? decl.parameters));
        }
    }
    return schemas;
}
function nextToolIndex(buffers) {
    let max = -1;
    for (const key of buffers.keys()) {
        if (Number.isFinite(key) && key > max)
            max = key;
    }
    return max + 1;
}
/**
 * Resolves the target buffer index for an OpenAI streaming `tool_calls` delta chunk,
 * supporting providers that omit explicit `index` fields or interleave multiple calls.
 */
function resolveDeltaToolIndex(buffers, lastIdx, tc, batchSize) {
    if (typeof tc.index === 'number' && Number.isInteger(tc.index) && tc.index >= 0) {
        return tc.index;
    }
    if (typeof tc.id === 'string' && tc.id) {
        for (const [key, buf] of buffers) {
            if (buf.id === tc.id)
                return key;
        }
        return nextToolIndex(buffers);
    }
    const fn = isRecord(tc.function) ? tc.function : undefined;
    const fnName = typeof fn?.name === 'string' ? fn.name : '';
    if (fnName && lastIdx !== undefined) {
        const prev = buffers.get(lastIdx);
        if (prev?.name) {
            const prevArgs = prev.arguments.trim();
            if (batchSize > 1 || fnName !== prev.name || (prevArgs.startsWith('{') && prevArgs.endsWith('}'))) {
                return nextToolIndex(buffers);
            }
        }
    }
    return lastIdx ?? 0;
}
//# sourceMappingURL=tools.js.map
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.guardLoopbackRequest = guardLoopbackRequest;
exports.guardMetricsRequest = guardMetricsRequest;
exports.languageServerModelsUrl = languageServerModelsUrl;
exports.authenticatedGoogleFileUrl = authenticatedGoogleFileUrl;
exports.localFilePath = localFilePath;
const node_crypto_1 = require("node:crypto");
const node_url_1 = require("node:url");
function validPort(port) {
    return Number.isInteger(port) && Number(port) > 0 && Number(port) <= 65535;
}
function loopbackOrigins(port, protocols) {
    return protocols.flatMap((protocol) => [`${protocol}//127.0.0.1:${port}`, `${protocol}//localhost:${port}`]);
}
function hasDuplicateHeader(req, name) {
    return (req.rawHeaders.filter((_, index) => index % 2 === 0 && req.rawHeaders[index].toLowerCase() === name).length > 1);
}
function constantTimeTokenMatch(candidate, expected) {
    const candidateHash = (0, node_crypto_1.createHash)('sha256').update(candidate, 'utf8').digest();
    const expectedHash = (0, node_crypto_1.createHash)('sha256').update(expected, 'utf8').digest();
    return (0, node_crypto_1.timingSafeEqual)(candidateHash, expectedHash);
}
/** Native language-server callers omit Origin; browser callers must use an owned origin. */
function guardLoopbackRequest(req, res, languageServerPort) {
    const port = req.socket.localPort;
    const duplicate = ['host', 'origin', 'sec-fetch-site'].some((name) => hasDuplicateHeader(req, name));
    const allowedOrigins = validPort(port) ? loopbackOrigins(port, ['http:']) : [];
    if (validPort(languageServerPort))
        allowedOrigins.push(...loopbackOrigins(languageServerPort, ['http:', 'https:']));
    const rawSite = req.headers['sec-fetch-site'];
    const site = (Array.isArray(rawSite) ? rawSite[0] : rawSite)?.trim().toLowerCase();
    const browserCrossSite = site === 'cross-site' || site === 'same-site';
    const origin = req.headers.origin;
    const originAllowed = origin !== undefined && allowedOrigins.includes(origin);
    if (duplicate ||
        !validPort(port) ||
        ![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host || '') ||
        (origin !== undefined && !allowedOrigins.includes(origin)) ||
        (browserCrossSite && !originAllowed)) {
        res.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'Service is available only at its loopback origin' }));
        return false;
    }
    return true;
}
/** /metrics never inherits the languageServerPort origin allowlist and honors optional CUSTGRAV_PROXY_TOKEN. */
function guardMetricsRequest(req, res) {
    if (!guardLoopbackRequest(req, res))
        return false;
    const requiredToken = typeof process !== 'undefined' && process.env && typeof process.env.CUSTGRAV_PROXY_TOKEN === 'string'
        ? process.env.CUSTGRAV_PROXY_TOKEN.trim()
        : '';
    if (!requiredToken)
        return true;
    const hasAuthHeader = req.headers.authorization !== undefined;
    const hasCustomHeader = req.headers['x-custgrav-token'] !== undefined;
    if (hasDuplicateHeader(req, 'authorization') ||
        hasDuplicateHeader(req, 'x-custgrav-token') ||
        (hasAuthHeader && hasCustomHeader) ||
        (!hasAuthHeader && !hasCustomHeader)) {
        res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'Proxy authentication token required' }));
        return false;
    }
    let candidate = '';
    if (hasCustomHeader) {
        candidate = typeof req.headers['x-custgrav-token'] === 'string' ? req.headers['x-custgrav-token'].trim() : '';
    }
    else {
        const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
        const bearerMatch = /^Bearer\s+(\S+)$/i.exec(authHeader);
        candidate = bearerMatch ? bearerMatch[1] : '';
    }
    if (!candidate || !constantTimeTokenMatch(candidate, requiredToken)) {
        res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'Proxy authentication token required' }));
        return false;
    }
    return true;
}
/** The desktop supplies its current LS port, never a port learned from an HTTP caller. */
function languageServerModelsUrl(value, port) {
    if (!validPort(port))
        return undefined;
    try {
        const url = new URL(value);
        if (value !== url.href ||
            !loopbackOrigins(port, ['http:', 'https:']).includes(url.origin) ||
            ![
                '/LanguageServerService/GetAvailableModels',
                '/exa.language_server_pb.LanguageServerService/GetAvailableModels',
            ].includes(url.pathname) ||
            url.username ||
            url.password ||
            url.search ||
            url.hash)
            return undefined;
        return url;
    }
    catch {
        return undefined;
    }
}
/** Incoming Google credentials may only accompany HTTPS downloads from Google API hosts. */
function authenticatedGoogleFileUrl(value) {
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' ||
            (url.hostname !== 'googleapis.com' && !url.hostname.endsWith('.googleapis.com')) ||
            url.username ||
            url.password ||
            url.hash ||
            (url.port && url.port !== '443'))
            return undefined;
        return url;
    }
    catch {
        return undefined;
    }
}
/** Converting a file URL must never turn an attachment into a remote SMB read. */
function localFilePath(url) {
    const remoteFileError = 'Only local file URLs are supported; network shares are not allowed.';
    if (url.protocol !== 'file:' ||
        (url.hostname && url.hostname.toLowerCase() !== 'localhost') ||
        /^[\\/]{2}/.test(url.pathname)) {
        throw new Error(remoteFileError);
    }
    let localPath;
    try {
        localPath = (0, node_url_1.fileURLToPath)(url);
    }
    catch {
        throw new Error('Invalid local attachment file URL.');
    }
    if (/^[\\/]{2}/.test(localPath))
        throw new Error(remoteFileError);
    return localPath;
}
//# sourceMappingURL=loopback-security.js.map
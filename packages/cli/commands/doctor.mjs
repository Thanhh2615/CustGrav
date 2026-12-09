#!/usr/bin/env node
/** Read-only diagnostics. Repair uses the existing transactional installer explicitly. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyBuildManifest } from './manifest.mjs';

const DOCTOR_USAGE = 'Usage: custgrav doctor [--json] [--resources PATH] [--models FILE] [--proxy-url URL] [--gateway-url URL]';
export const DOCTOR_HELP_TEXT = [
  'custgrav doctor — Run read-only diagnostics on build artifacts, config, and local endpoints',
  '',
  DOCTOR_USAGE,
  '',
  'Options:',
  '  --json               Print machine-readable JSON report',
  '  --resources <path>   Inspect an Antigravity Desktop resources directory',
  '  --models <file>      Explicit custom_models.json path',
  '  --proxy-url <url>    Loopback proxy health URL (default: http://127.0.0.1:50999)',
  '  --gateway-url <url>  Routing hub health URL (default: http://127.0.0.1:51000)',
  '  -h, --help           Show this help message',
].join('\n');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const require = createRequire(import.meta.url);

/** Explain whether the native model picker can reach the local model catalogue. */
export function languageServerEndpointCheck(mode) {
  if (mode === 'dynamic') {
    return {
      name: 'native model picker',
      status: 'warning',
      message:
        'The recognized Windows language-server binary still targets the remote Cloud Code endpoint. Native model-list requests may bypass the local proxy. If custom models are missing from the native picker, close Antigravity and run `custgrav host --patch-language-server`; this recognized endpoint patch requires local proxy port 50999.',
    };
  }
  if (mode === 'fixed') {
    return {
      name: 'native model picker',
      status: 'ok',
      message: 'The language-server endpoint is configured to use the local proxy on port 50999.',
    };
  }
  return null;
}
function defaultUserConfigDir() {
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support');
  }
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

function defaultLanguageServerLogPath() {
  return path.join(defaultUserConfigDir(), 'Antigravity', 'logs', 'language_server.log');
}

function detectGeminiByokKey(userConfigDir) {
  if (!userConfigDir || typeof userConfigDir !== 'string') return false;
  const candidates = [
    path.join(userConfigDir, 'antigravity', 'byok-secrets.json'),
    path.join(userConfigDir, 'Antigravity', 'byok-secrets.json'),
  ];
  const seen = new Set();
  for (const filePath of candidates) {
    const key = process.platform === 'win32' ? path.resolve(filePath).toLowerCase() : path.resolve(filePath);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (typeof parsed?.gemini_api_key === 'string' && parsed.gemini_api_key.trim().length > 0) {
        return true;
      }
    } catch {
      // Ignore unreadable or malformed BYOK secrets file without exposing contents
    }
  }
  return false;
}

function parseJsonConfig(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    const stripped = raw.replace(/("(?:\\.|[^"\\])*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (_m, quoted) => quoted || '');
    return JSON.parse(stripped);
  }
}

function hasCustomModelsMcpServer(configPaths) {
  const seen = new Set();
  for (const configPath of configPaths) {
    if (!configPath || typeof configPath !== 'string') continue;
    const key = process.platform === 'win32' ? path.resolve(configPath).toLowerCase() : path.resolve(configPath);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!fs.existsSync(configPath)) continue;
    try {
      const parsed = parseJsonConfig(fs.readFileSync(configPath, 'utf8'));
      const entry =
        parsed &&
        typeof parsed === 'object' &&
        parsed.mcpServers &&
        typeof parsed.mcpServers === 'object' &&
        Object.prototype.hasOwnProperty.call(parsed.mcpServers, 'custom-models')
          ? parsed.mcpServers['custom-models']
          : null;
      if (entry && typeof entry === 'object') {
        return true;
      }
    } catch {
      // Ignore unreadable or malformed mcp_config.json
    }
  }
  return false;
}

function detectAicodeMendelFromLog(logPath) {
  if (!logPath || !fs.existsSync(logPath)) return false;
  try {
    const stat = fs.statSync(logPath);
    const maxBytes = 512 * 1024;
    let text;
    if (stat.size <= maxBytes) {
      text = fs.readFileSync(logPath, 'utf8');
    } else {
      const fd = fs.openSync(logPath, 'r');
      try {
        const buffer = Buffer.alloc(maxBytes);
        const bytesRead = fs.readSync(fd, buffer, 0, maxBytes, stat.size - maxBytes);
        text = buffer.subarray(0, bytesRead).toString('utf8');
      } finally {
        fs.closeSync(fd);
      }
    }
    return /UseAICodeMendel routing switch changed:\s*false\s*->\s*true|CCPA routed this account to AICode/i.test(text);
  } catch {
    return false;
  }
}

export async function diagnose(options = {}) {
  const checks = [];
  const add = (name, status, message) => checks.push({ name, status, message });
  const dist = options.dist || path.join(root, 'packages', 'runtime', 'dist');
  try {
    const verified = verifyBuildManifest(dist);
    add('build', 'ok', `All ${verified.length} required addon modules match manifest.json`);
  } catch (error) {
    add('build', 'error', error.message || 'Run npm run build; dist/manifest.json verification failed');
  }
  const modelsFile = options.models || path.join(os.homedir(), '.gemini', 'antigravity', 'custom_models.json');
  let optedInRoleCount = 0;
  if (!fs.existsSync(modelsFile)) add('models', 'info', 'No custom model configuration yet');
  else {
    let readModelConfig;
    let validateCustomModel;
    try {
      ({ readModelConfig } = require(path.join(dist, 'vault/model-store.js')));
      ({ validateCustomModel } = require(path.join(dist, 'vault/schema-validator.js')));
    } catch (error) {
      add(
        'models',
        'error',
        error?.code === 'MODULE_NOT_FOUND'
          ? 'Skipped model validation because compiled runtime modules are missing from dist/. Build the project or reinstall custgrav first.'
          : `Cannot load compiled model validator modules: ${error?.message || String(error)}`,
      );
    }
    if (readModelConfig && validateCustomModel) {
      try {
        const models = readModelConfig(modelsFile);
        const names = new Set(models.map(model => model.name));
        let invalid = 0;
        for (let i = 0; i < models.length; i++) {
          const model = models[i];
          const validation = validateCustomModel(model);
          if (!validation.valid) { invalid++; add(`model ${i + 1}`, 'error', validation.error); }
          const fallbacks = Array.isArray(model.fallbackModels) ? model.fallbackModels : [];
          const absent = fallbacks.filter(name => !names.has(name));
          if (absent.length) add(`model ${i + 1} fallback`, 'warning', `${absent.length} fallback model(s) no longer exist`);
          const disabled = fallbacks.filter(name => models.some(candidate => candidate.name === name && candidate.enabled === false));
          if (disabled.length) add(`model ${i + 1} fallback disabled`, 'warning', `${disabled.length} fallback model(s) are disabled`);
          if (fallbacks.includes(model.name)) add(`model ${i + 1} fallback self`, 'warning', 'Fallback list references the model itself');
          if (model.enabled !== false && Array.isArray(model.nativeRoles) && model.nativeRoles.length > 0) {
            optedInRoleCount++;
          }
        }
        if (names.size !== models.length) add('duplicates', 'error', 'Duplicate saved model names');
        add('models', invalid ? 'error' : 'ok', `${models.length} models, ${models.filter(model => model.enabled !== false).length} enabled, ${invalid} invalid`);
      } catch { add('models', 'error', 'Cannot parse/validate the model configuration. Preserve the file and check its JSON syntax.'); }
    }
  }
  const lockfile = path.join(path.dirname(modelsFile), 'custom_model_identities.lock');
  if (fs.existsSync(lockfile)) {
    try {
      const { pid } = JSON.parse(fs.readFileSync(lockfile, 'utf8'));
      if (Number.isInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 0);
          add('identity lock', 'warning', `Native model identity lock is held by live process ${pid} at ${lockfile}`);
        } catch (error) {
          if (error.code === 'ESRCH') {
            add(
              'identity lock',
              'error',
              `Stale native model identity lock remains from stopped process ${pid} at ${lockfile}. Custom models may disappear from the native picker until Antigravity and proxy processes are closed and only ${lockfile} is removed (preserve custom_model_identities.json).`,
            );
          } else {
            add('identity lock', 'warning', `Native model identity lock exists for process ${pid} at ${lockfile} (${error.code || 'probe blocked'}).`);
          }
        }
      } else {
        add('identity lock', 'warning', `Native model identity lock exists without a valid PID at ${lockfile}`);
      }
    } catch {
      add('identity lock', 'warning', `Native model identity lock is unreadable at ${lockfile}`);
    }
  }
  let proxyHealth = null;
  for (const [service, endpoint] of [['proxy', options.proxyUrl || 'http://127.0.0.1:50999'], ['gateway', options.gatewayUrl || 'http://127.0.0.1:51000']]) {
    try {
      const url = new URL(endpoint);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid service URL');
      url.pathname = '/health'; url.search = ''; url.hash = '';
      const response = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'error' });
      const value = await response.json();
      if (!response.ok || !value || typeof value !== 'object') throw new Error('Unhealthy response');
      if (service === 'proxy') proxyHealth = value;
      add(service, 'ok', 'Health endpoint responded');
    } catch { add(service, 'info', 'Not reachable. Start this optional service if you intend to use it.'); }
  }
  const rolesHealth = proxyHealth?.orchestratorRoles;
  if (optedInRoleCount > 0) {
    const lsLogPath = options.lsLog || (!options.models && !options.proxyUrl ? defaultLanguageServerLogPath() : null);
    const aicodeMendelDetected = proxyHealth?.aicodeMendelActive === true || detectAicodeMendelFromLog(lsLogPath);
    if (rolesHealth?.aicodeFetchConfigSeen === true) {
      const mendelDetail = aicodeMendelDetected
        ? 'AICode Mendel (aicode.googleapis.com) is active and the proxy observed :fetchConfig requests'
        : 'the proxy observed AICode :fetchConfig requests';
      add(
        'orchestrator roles',
        'ok',
        `${optedInRoleCount} enabled model(s) opt into Orchestrator/Executor roles; ${mendelDetail}.`,
      );
    } else if (aicodeMendelDetected) {
      add(
        'orchestrator roles',
        'info',
        `${optedInRoleCount} enabled model(s) opt into Orchestrator/Executor roles; AICode Mendel (aicode.googleapis.com) is active, but the proxy has not intercepted :fetchConfig yet. Ensure AICODE_ENDPOINT_URL targets the proxy via \`custgrav up\` / \`custgrav host\` (Desktop, then restart the app), \`custgrav ide apply\`, \`custgrav ide launch\`, or \`custgrav zero-patch launch\`.`,
      );
    }
  }
  if (rolesHealth?.seedDrift === true) {
    add(
      'orchestrator roles seed drift',
      'warning',
      'Default native orchestrator/executor seed models did not match the observed upstream catalog (seedDrift). Update nativeSeeds in the Orchestrator roles config or via `custgrav models roles set`.',
    );
  }
  const userConfigDir = options.userConfigDir !== undefined ? options.userConfigDir : defaultUserConfigDir();
  if (detectGeminiByokKey(userConfigDir)) {
    add(
      'gemini-byok',
      'warning',
      "Desktop Personal Gemini API Key (BYOK) is configured in byok-secrets.json. Native Gemini traffic bypasses CustGrav's Cloud Code proxy and routes directly to generativelanguage.googleapis.com; custom models remain available via explicit models/custom-* selectors.",
    );
  }
  const mcpConfigPaths =
    options.mcpConfig !== undefined
      ? options.mcpConfig
        ? [options.mcpConfig]
        : []
      : options.models
        ? [path.join(path.dirname(modelsFile), 'mcp_config.json')]
        : [
            path.join(path.dirname(modelsFile), 'mcp_config.json'),
            path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json'),
          ];
  if (hasCustomModelsMcpServer(mcpConfigPaths)) {
    add(
      'mcp-allowlist',
      'info',
      'MCP server "custom-models" is configured in mcp_config.json. If your organization enforces an enterprise MCP Store allowlist, verify that local stdio servers or "custom-models" are permitted.',
    );
  }
  if (options.resources) {
    try {
      const { preflight } = await import('./host.mjs');
      const info = preflight({ resources: options.resources, dist });
      add('installation', 'ok', `Runtime recognized (${info.version || 'version detected'}); patch preflight passed without changes`);
      const endpointCheck = languageServerEndpointCheck(info.plan?.mode);
      if (endpointCheck) checks.push(endpointCheck);
    } catch (error) { add('installation', 'error', error.message); }
  }
  return { healthy: !checks.some(check => check.status === 'error'), checks };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const options = {};
  const names = { '--resources': 'resources', '--models': 'models', '--proxy-url': 'proxyUrl', '--gateway-url': 'gatewayUrl' };
  let jsonOutput = false;
  let showHelp = false;
  try {
    for (let i = 2; i < process.argv.length; i++) {
      const arg = process.argv[i];
      if (arg === '--help' || arg === '-h') { showHelp = true; break; }
      if (arg === '--json') jsonOutput = true;
      else if (names[arg] && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) options[names[arg]] = process.argv[++i];
      else throw new Error(DOCTOR_USAGE);
    }
    if (showHelp) {
      console.log(DOCTOR_HELP_TEXT);
    } else {
      const report = await diagnose(options);
      console.log(jsonOutput ? JSON.stringify(report, null, 2) : report.checks.map(check => `[${check.status.toUpperCase()}] ${check.name}: ${check.message}`).join('\n'));
      process.exitCode = report.healthy ? 0 : 1;
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

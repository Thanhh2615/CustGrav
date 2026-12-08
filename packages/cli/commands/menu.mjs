#!/usr/bin/env node
/** Interactive numbered menu for everyday CustGrav tasks without remembering CLI flags. */
import path from 'node:path';
import readline from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { runUpCommand, formatUpSummary } from './up.mjs';
import { serviceCommand } from './proxy.mjs';
import { runModelsCli } from './models.mjs';
import { diagnose } from './doctor.mjs';
import { proxyEndpoint } from './ide.mjs';
import { HELP_TEXT } from '../bin.mjs';

export const MENU_HELP_TEXT = [
  'custgrav menu — Open interactive numbered quick-action menu',
  '',
  'Usage:',
  '  custgrav menu [options]',
  '',
  'Options:',
  '  --port <n>         Local loopback proxy port (default: 50999)',
  '  --data-dir <path>  CustGrav data/state directory',
  '  -h, --help         Show this help message',
].join('\n');

export function parseMenuArgs(args = []) {
  const options = { help: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '-h' || arg === '--help') {
      return { help: true };
    }
    if (arg === '--port' || arg === '--data-dir') {
      const next = args[i + 1];
      if (!next || next.startsWith('--')) throw new Error(`Missing value for ${arg}. Run "custgrav menu --help".`);
      if (arg === '--port') {
        const parsed = Number(next);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
          throw new Error('--port must be an integer between 1 and 65535.');
        }
        options.port = parsed;
      } else {
        options.dataDirectory = path.resolve(next);
      }
      i++;
      continue;
    }
    throw new Error(`Unknown option: ${arg}. Run "custgrav menu --help".`);
  }
  return options;
}

function writeLine(output, text = '') {
  output.write(`${text}\n`);
}

function menuBanner(output) {
  writeLine(output, '');
  writeLine(output, 'CustGrav Quick Menu');
  writeLine(output, '  1. Apply & reload CustGrav (auto-detect IDE / Desktop, build, restart proxy)');
  writeLine(output, '  2. Launch Antigravity with CustGrav');
  writeLine(output, '  3. Open browser Model Manager UI (IDE/standalone proxy)');
  writeLine(output, '  4. Assign custom model to Orchestrator / Executor roles');
  writeLine(output, '  5. Run health check (doctor)');
  writeLine(output, '  6. Show full CLI command reference');
  writeLine(output, '  0. Exit');
}

async function assignModelRolesFlow(ask, output, { dataDirectory, modelsRunner }) {
  const listed = await modelsRunner({
    args: ['list', ...(dataDirectory ? ['--data-dir', dataDirectory] : [])],
  });
  const models = Array.isArray(listed?.models) ? listed.models : [];
  if (models.length === 0) {
    writeLine(output, '[INFO] No custom models configured yet. Add models in Settings -> Models & Usage first.');
    return;
  }
  writeLine(output, 'Select a model:');
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const rolesText = Array.isArray(model.nativeRoles) && model.nativeRoles.length ? model.nativeRoles.join(', ') : 'off';
    const label = model.displayName || model.name;
    const ext = model.externalModelName ? ` (${model.externalModelName})` : '';
    writeLine(output, `  ${i + 1}. ${label}${ext} [roles: ${rolesText}]`);
  }
  const indexRaw = (await ask(`Model number (1-${models.length}, or Enter to cancel): `)).trim();
  if (!indexRaw) return;
  const index = Number(indexRaw);
  if (!Number.isInteger(index) || index < 1 || index > models.length) {
    writeLine(output, '[WARN] Invalid model selection.');
    return;
  }
  const chosen = models[index - 1];
  writeLine(output, 'Choose role assignment:');
  writeLine(output, '  1. Orchestrator only');
  writeLine(output, '  2. Executor only');
  writeLine(output, '  3. Both Orchestrator & Executor');
  writeLine(output, '  4. Off (remove roles)');
  const roleChoice = (await ask('Choice (1-4): ')).trim();
  const mapping = {
    '1': 'orchestrator',
    '2': 'executor',
    '3': 'orchestrator,executor',
    '4': 'none',
  };
  const rolesSpec = mapping[roleChoice];
  if (!rolesSpec) {
    writeLine(output, '[WARN] Invalid role choice.');
    return;
  }
  await modelsRunner({
    args: ['roles', 'model', chosen.name, rolesSpec, ...(dataDirectory ? ['--data-dir', dataDirectory] : [])],
  });
  writeLine(
    output,
    `[OK] Updated roles for ${chosen.displayName || chosen.name}: ${rolesSpec}. Restart/reload CustGrav if Antigravity is already open.`,
  );
}

export async function runInteractiveMenu(options = {}) {
  const input = options.input || process.stdin;
  const output = options.output || process.stdout;
  const port = options.port ?? 50999;
  const dataDirectory = options.dataDirectory;
  const runners = options.runners || {};
  const upRunner = runners.runUp || runUpCommand;
  const proxyRunner = runners.serviceCommand || serviceCommand;
  const modelsRunner = runners.runModelsCli || runModelsCli;
  const doctorRunner = runners.diagnose || diagnose;
  const helpText = options.helpText || HELP_TEXT;

  const rl = readline.createInterface({ input, output });
  let closed = false;
  let pendingAbort = null;
  rl.once('close', () => {
    closed = true;
    pendingAbort?.abort();
  });
  const isEofError = (error) =>
    closed ||
    error?.code === 'ERR_USE_AFTER_CLOSE' ||
    error?.code === 'ABORT_ERR' ||
    error?.name === 'AbortError';
  const ask = async (prompt) => {
    if (closed) throw Object.assign(new Error('readline closed'), { code: 'ERR_USE_AFTER_CLOSE' });
    const ac = new AbortController();
    pendingAbort = ac;
    try {
      return await rl.question(prompt, { signal: ac.signal });
    } finally {
      if (pendingAbort === ac) pendingAbort = null;
    }
  };
  try {
    while (true) {
      if (closed) break;
      menuBanner(output);
      let choice;
      try {
        choice = (await ask('Select action (0-6): ')).trim().toLowerCase();
      } catch (error) {
        if (isEofError(error)) break;
        throw error;
      }
      if (!choice) continue;
      if (['0', 'q', 'quit', 'exit'].includes(choice)) {
        writeLine(output, 'Bye.');
        return { exited: true };
      }
      try {
        if (choice === '1') {
          const report = await upRunner({ port, ...(dataDirectory ? { dataDirectory } : {}) });
          writeLine(output, formatUpSummary(report));
        } else if (choice === '2') {
          const report = await upRunner({ port, launch: true, ...(dataDirectory ? { dataDirectory } : {}) });
          writeLine(output, formatUpSummary(report));
        } else if (choice === '3') {
          const started = await proxyRunner({
            command: 'start',
            port,
            open: true,
            ...(dataDirectory ? { dataDirectory } : {}),
          });
          writeLine(output, `[OK] Opened Model Manager UI at ${started?.endpoint || `http://127.0.0.1:${port}`}`);
        } else if (choice === '4') {
          await assignModelRolesFlow(ask, output, { dataDirectory, modelsRunner });
        } else if (choice === '5') {
          const report = await doctorRunner({
            ...(dataDirectory ? { models: path.join(dataDirectory, 'custom_models.json') } : {}),
            ...(port !== 50999 ? { proxyUrl: proxyEndpoint({ port }) } : {}),
          });
          for (const check of report?.checks || []) {
            writeLine(output, `[${String(check?.status || 'info').toUpperCase()}] ${check?.name || 'check'}: ${check?.message || ''}`);
          }
        } else if (choice === '6') {
          writeLine(output, helpText);
        } else {
          writeLine(output, `[WARN] Unknown selection "${choice}". Choose 0-6.`);
        }
      } catch (error) {
        if (isEofError(error)) break;
        writeLine(output, `[ERROR] ${error instanceof Error ? error.message : String(error)}`);
      }
      if (options.once) return { exited: false };
    }
    return { exited: true };
  } finally {
    rl.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseMenuArgs(process.argv.slice(2));
    if (options.help) {
      console.log(MENU_HELP_TEXT);
    } else {
      await runInteractiveMenu(options);
    }
  } catch (error) {
    console.error(`[ERROR] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

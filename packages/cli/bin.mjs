#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CLI_DIR = path.dirname(fileURLToPath(import.meta.url));
function readCliPackage() {
  for (const candidate of [path.join(CLI_DIR, 'package.json'), path.resolve(CLI_DIR, '..', '..', 'package.json')]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (parsed && typeof parsed.version === 'string') return parsed;
    } catch {
      // Installed npm packages may omit the workspace package.json under packages/cli/.
    }
  }
  return { version: '2.0.0' };
}
const PKG = readCliPackage();

export const HELP_TEXT = [
  `custgrav ${PKG.version} — CustGrav multi-provider proxy, routing hub, and host manager`,
  '',
  'Usage:',
  '  custgrav                   Open interactive menu in a terminal (or show help non-interactively)',
  '  custgrav up [args...]      One-command build check, host apply, proxy reload & doctor',
  '  custgrav menu              Open interactive numbered quick-action menu',
  '  custgrav <command> [args...]',
  '',
  'Quick Commands:',
  '  up [args...]               Auto-detect host, build if needed, apply config, reload proxy & run doctor',
  '  apply [args...]            Alias for `custgrav up`',
  '  menu                       Open interactive numbered quick-action menu',
  '',
  'Commands:',
  '  host [args...]             Patch, check, or restore a desktop Antigravity installation',
  '  host update <check|prepare>  Inspect or prepare a desktop/IDE update safely',
  '  host clone-mac [args...]   Clone and patch a macOS .app bundle without altering the original',
  '  ide <check|apply|restore|status|launch>  Manage IDE host endpoint configuration',
  '  ide mcp [args...]          Register or remove the CustGrav delegation MCP server in the IDE',
  '  zero-patch <detect|status|sync-ide|launch|install|uninstall>  Opt-in zero-patch IDE fallback',
  '  proxy <start|stop|restart|status>  Run, restart, or inspect the standalone loopback proxy service',
  '  hub [args...]              Run or manage the CustGrav routing hub and web console',
  '  models [args...]           List, add, or configure Orchestrator/Executor roles and models',
  '  doctor [--json]            Run read-only diagnostics on build, config, and endpoints',
  '  workers-ai [args...]       Configure Cloudflare Workers AI credentials and models',
  '  mcp <telemetry|delegation> Start a stdio MCP server for telemetry or model delegation',
  '',
  'Options:',
  '  -h, --help                 Show this help message',
  '  -v, --version              Print version number',
].join('\n');

export function resolveCommand(argv, options = {}) {
  const [first, second, ...rest] = argv;
  if (!first) {
    return options.interactive ? { script: 'commands/menu.mjs', args: [] } : { builtin: 'help' };
  }
  if (first === '-h' || first === '--help' || first === 'help') {
    return { builtin: 'help' };
  }
  if (first === '-v' || first === '--version') {
    return { builtin: 'version' };
  }
  if (first === 'host') {
    if (second === 'update') return { script: 'patcher/update-preflight.mjs', args: rest };
    if (second === 'clone-mac') return { script: 'patcher/macos-clone.mjs', args: rest };
    return { script: 'commands/host.mjs', args: argv.slice(1) };
  }
  if (first === 'ide') {
    if (second === 'mcp') return { script: 'commands/ide-mcp.mjs', args: rest };
    return { script: 'commands/ide.mjs', args: argv.slice(1) };
  }
  if (first === 'mcp') {
    if (second === 'telemetry') return { script: 'mcp/telemetry.mjs', args: rest };
    if (second === 'delegation') return { script: 'mcp/delegation.mjs', args: rest };
    return { error: `Unknown mcp server "${second ?? ''}". Expected "telemetry" or "delegation".` };
  }
  const topLevel = {
    up: 'commands/up.mjs',
    apply: 'commands/up.mjs',
    menu: 'commands/menu.mjs',
    proxy: 'commands/proxy.mjs',
    'zero-patch': 'commands/zero-patch.mjs',
    hub: 'commands/hub.mjs',
    models: 'commands/models.mjs',
    doctor: 'commands/doctor.mjs',
    'workers-ai': 'commands/workers-ai.mjs',
  };
  if (Object.hasOwn(topLevel, first)) {
    return { script: topLevel[first], args: argv.slice(1) };
  }
  return { error: `Unknown command "${first}". Run "custgrav --help" for usage.` };
}

function main(argv) {
  const target = resolveCommand(argv, {
    interactive: Boolean(process.stdin?.isTTY && process.stdout?.isTTY),
  });
  if (target.builtin === 'help') {
    console.log(HELP_TEXT);
    return;
  }
  if (target.builtin === 'version') {
    console.log(PKG.version);
    return;
  }
  if (target.error) {
    console.error(target.error);
    process.exitCode = 1;
    return;
  }
  const scriptPath = path.join(CLI_DIR, target.script);
  const child = spawn(process.execPath, [scriptPath, ...target.args], {
    stdio: 'inherit',
    windowsHide: true,
  });
  child.on('error', (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  child.on('exit', (code, signal) => {
    if (signal) process.exitCode = 1;
    else process.exitCode = code ?? 1;
  });
  process.on('SIGINT', () => child.kill('SIGINT'));
  process.on('SIGTERM', () => child.kill('SIGTERM'));
}

function isDirectInvocation(argv1) {
  if (!argv1) return false;
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return import.meta.url === pathToFileURL(path.resolve(argv1)).href;
  }
}

if (isDirectInvocation(process.argv[1])) {
  main(process.argv.slice(2));
}

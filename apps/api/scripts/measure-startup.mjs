#!/usr/bin/env node
/**
 * Measure billing API startup time until Nest reports it is listening.
 *
 * Usage:
 *   node scripts/measure-startup.mjs --target bun --runs 5
 *   node scripts/measure-startup.mjs --target node --runs 5
 *
 * Options:
 *   --target bun|node   What to start (default: bun)
 *   --runs N            Number of sequential runs (default: 5)
 *   --port PORT         Port passed via BILLING_PORT (default: 3011)
 *   --exe PATH          Bun executable path (default: dist/bun/billing-main.exe)
 *   --timeout MS        Per-run timeout in ms (default: 60000)
 *
 * The timer starts just before spawning the child process and stops when the
 * "Nest application successfully started" log line is emitted. After that the
 * script verifies GET /api/health/live responds 200, then terminates the
 * process.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(scriptDir, '..');

function parseArgs(argv) {
  const args = {
    target: 'bun',
    runs: 5,
    port: 3011,
    exe: path.join(apiRoot, 'dist', 'bun', 'billing-main.exe'),
    timeout: 60_000,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`missing value for ${arg}`);
      return value;
    };
    if (arg === '--target') args.target = next();
    else if (arg === '--runs') args.runs = Number(next());
    else if (arg === '--port') args.port = Number(next());
    else if (arg === '--exe') args.exe = path.resolve(next());
    else if (arg === '--timeout') args.timeout = Number(next());
    else throw new Error(`unknown option: ${arg}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const STARTED_MARKER = 'Nest application successfully started';

function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(500, () => done(false));
  });
}

async function waitForPortFree(port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await canConnect(port))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`port ${port} is still in use`);
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try { child.kill(); } catch { resolve(); }
  });
}

async function verifyLive(port) {
  const deadline = Date.now() + 3000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health/live`);
      if (res.ok) return res.status;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw lastError ?? new Error('health check failed');
}

async function runOnce(runIndex) {
  await waitForPortFree(args.port);

  const isBun = args.target === 'bun';
  if (isBun && !existsSync(args.exe)) {
    throw new Error(`bun executable not found: ${args.exe}`);
  }
  const command = isBun ? args.exe : process.execPath;
  const commandArgs = isBun ? [] : [path.join(apiRoot, 'dist', 'billing-main.js')];
  const env = { ...process.env, BILLING_PORT: String(args.port) };

  const child = spawn(command, commandArgs, {
    cwd: apiRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let output = '';
  let startedAt = 0;
  let elapsedMs;
  let failure;
  let timeoutTimer;

  const startedPromise = new Promise((resolve) => {
    startedAt = performance.now();
    const onData = (chunk) => {
      const text = chunk.toString('utf8');
      output += text;
      if (elapsedMs === undefined && output.includes(STARTED_MARKER)) {
        elapsedMs = performance.now() - startedAt;
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code, signal) => {
      if (elapsedMs === undefined) {
        failure = new Error(`process exited before startup (code=${code}, signal=${signal})`);
        resolve();
      }
    });
    child.once('error', (error) => {
      failure = error;
      resolve();
    });
    timeoutTimer = setTimeout(() => {
      if (elapsedMs === undefined) {
        failure = new Error(`timed out after ${args.timeout}ms waiting for startup`);
        resolve();
      }
    }, args.timeout);
  });

  await startedPromise;
  clearTimeout(timeoutTimer);

  let healthStatus;
  if (!failure) {
    try {
      healthStatus = await verifyLive(args.port);
    } catch (error) {
      failure = new Error(`startup marker seen but health check failed: ${error.message}`);
    }
  }

  await stopChild(child);

  if (failure) {
    const lines = output.split(/\r?\n/).filter(Boolean).slice(-25).join('\n');
    console.error(`run ${runIndex}: FAILED - ${failure.message}`);
    if (lines) console.error(lines);
    process.exitCode = 1;
    return null;
  }

  console.log(`run ${runIndex}: ${elapsedMs.toFixed(1)} ms (health ${healthStatus})`);
  return elapsedMs;
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function main() {
  console.log(
    `measuring ${args.target} startup: ${args.runs} run(s), port ${args.port}, cwd ${apiRoot}`,
  );
  const samples = [];
  for (let i = 1; i <= args.runs; i++) {
    const sample = await runOnce(i);
    if (sample !== null) samples.push(sample);
    await waitForPortFree(args.port);
  }
  if (samples.length === 0) {
    console.error('no successful runs');
    process.exit(1);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = samples.reduce((acc, value) => acc + value, 0);
  console.log('---');
  console.log(`samples (ms): ${samples.map((v) => v.toFixed(1)).join(', ')}`);
  console.log(`min: ${sorted[0].toFixed(1)} ms`);
  console.log(`median: ${percentile(sorted, 50).toFixed(1)} ms`);
  console.log(`mean: ${(sum / samples.length).toFixed(1)} ms`);
  console.log(`p90: ${percentile(sorted, 90).toFixed(1)} ms`);
  console.log(`max: ${sorted[sorted.length - 1].toFixed(1)} ms`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

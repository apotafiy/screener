/**
 * Client for the options-UI harness. Sends one command to the background
 * daemon (scripts/ui-daemon.mjs), which keeps Chromium and the page alive so
 * transient state — open panels, scroll position, form values — survives
 * between commands. The Vite dev server is started on demand too.
 *
 *   npm run ui -- open [url]
 *   npm run ui -- goto <url>
 *   npm run ui -- click <selector>
 *   npm run ui -- fill <selector> <text>
 *   npm run ui -- scroll <px|selector> [innerPx]
 *   npm run ui -- color <light|dark>
 *   npm run ui -- viewport <width> <height>
 *   npm run ui -- shot [path] [--full]
 *   npm run ui -- eval <js>
 *   npm run ui -- seed
 *   npm run ui -- close
 *
 * Add --headed to any command to watch it (switches the daemon to headed).
 *
 * Paths and the port are derived from the checkout path, so two checkouts
 * (e.g. the main tree and a worktree) can run their own harness side by side.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = crypto.createHash('sha1').update(ROOT).digest('hex').slice(0, 8);
const PORT = 5200 + (parseInt(KEY.slice(0, 4), 16) % 300);
const DEV_URL = `http://127.0.0.1:${PORT}/dev/options-dev.html`;
const TMP = path.join('/tmp/opencode', `ui-${KEY}`);
const SOCKET = path.join(TMP, 'ui.sock');
const STATE_FILE = path.join(TMP, 'ui-state.json');
const VITE_LOG = path.join(TMP, 'ui-vite.log');
const VITE_PID = path.join(TMP, 'ui-vite.pid');
const DAEMON_LOG = path.join(TMP, 'ui-daemon.log');
const DAEMON_PID = path.join(TMP, 'ui-daemon.pid');
const DAEMON_MODE = path.join(TMP, 'ui-daemon.mode');
const LOCK = path.join(TMP, 'ui-spawn.lock');
const LOCK_STALE_MS = 60000;

const USAGE = `Usage: npm run ui -- <command> [args] [--headed] [--full]

  open [url]             open the dev options page (starts Vite if needed)
  goto <url>             navigate
  click <selector>       click an element
  fill <sel> <text>      replace an input's value
  scroll <px|selector>   scroll to Y, or an element into view
  scroll <selector> <px> scroll inside a scrollable element (e.g. #log-table)
  color <light|dark>     emulate the OS color scheme
  viewport <w> <h>       resize the page viewport
  shot [path]            screenshot (default ${TMP}/shots/...) [--full]
  eval <js>              evaluate JS in the page, print JSON
  seed                   seed realistic settings + log entries, then reload
  close                  stop the browser, dev server, and forget saved URL

The page stays open between commands, so UI state persists:
  npm run ui -- click '#advanced-toggle'
  npm run ui -- shot`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tail(file, lines = 20) {
  if (!fs.existsSync(file)) return '';
  return fs.readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n');
}

/** Reads /proc/<pid>/cmdline; empty when the process is gone. */
function pidCommand(pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
  } catch {
    return '';
  }
}

/** Alive, and (when a needle is given) actually the expected process. */
function pidAlive(pid, needle) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (!needle) return true;
  return pidCommand(pid).includes(needle);
}

function readPidFile(file) {
  try {
    const pid = Number(fs.readFileSync(file, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function daemonInfo() {
  const pid = readPidFile(DAEMON_PID);
  if (!pid) return null;
  let headed = null;
  try {
    headed = fs.readFileSync(DAEMON_MODE, 'utf8').trim() === 'headed';
  } catch {
    // Mode file missing; treat as unknown.
  }
  return { pid, headed };
}

function daemonAlive(info) {
  return !!info && pidAlive(info.pid, 'ui-daemon.mjs');
}

function send(request, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(SOCKET);
    let buffer = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn(value);
    };
    const timer = setTimeout(
      () => finish(reject, new Error(`daemon did not reply within ${timeoutMs}ms`)),
      timeoutMs,
    );

    socket.on('connect', () => socket.write(JSON.stringify(request) + '\n'));
    socket.on('data', (chunk) => {
      buffer += chunk;
      const end = buffer.indexOf('\n');
      if (end === -1) return;
      try {
        finish(resolve, JSON.parse(buffer.slice(0, end)));
      } catch (error) {
        finish(reject, error);
      }
    });
    socket.on('error', (error) => finish(reject, error));
    socket.on('close', () => finish(reject, new Error('daemon closed the connection without replying')));
  });
}

/** Returns the daemon's status, or null when nothing is listening. */
async function ping(timeoutMs = 700) {
  try {
    const response = await send({ command: 'ping' }, timeoutMs);
    return response.ok ? response.value : null;
  } catch {
    return null;
  }
}

async function waitForPing(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await ping(500);
    if (status) return status;
    await sleep(150);
  }
  return null;
}

async function waitForDaemonExit(pid, timeoutMs = 20000) {
  if (!pid || !pidAlive(pid, 'ui-daemon.mjs')) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!pidAlive(pid, 'ui-daemon.mjs')) return true;
    await sleep(100);
  }
  return false;
}

function removeDaemonFiles() {
  fs.rmSync(SOCKET, { force: true });
  fs.rmSync(DAEMON_PID, { force: true });
  fs.rmSync(DAEMON_MODE, { force: true });
}

/**
 * Removes the daemon files only when they still belong to ownerPid. Without
 * the owner check, a closing client could unlink a daemon another client just
 * started.
 */
function clearDaemonFiles(ownerPid) {
  const current = readPidFile(DAEMON_PID);
  if (ownerPid === undefined) {
    if (current !== null) return;
  } else if (ownerPid !== null && current !== null && current !== ownerPid) {
    return;
  }
  removeDaemonFiles();
}

/**
 * Stops the daemon and waits for the process to exit. Waiting matters: the
 * next launch must not race Chromium's SingletonLock on the shared profile.
 */
async function shutdownDaemon() {
  const target = daemonInfo();
  const owner = target?.pid ?? null;
  let status = await ping();

  if (!status && daemonAlive(target)) {
    // Still starting up; it needs a listener before it can accept shutdown.
    status = await waitForPing(15000);
  }
  if (status) await send({ command: 'shutdown' }, 15000).catch(() => {});

  if (!(await waitForDaemonExit(owner, 20000))) {
    throw new Error(
      `UI daemon${owner ? ` (pid ${owner})` : ''} did not exit within 20s. ` +
        `See ${DAEMON_LOG}; close it before retrying.`,
    );
  }
  clearDaemonFiles(owner);
}

/** Serializes cold starts so two CLI calls can't launch two browsers/Vites. */
function acquireSpawnLock() {
  try {
    return fs.openSync(LOCK, 'wx');
  } catch {
    try {
      if (Date.now() - fs.statSync(LOCK).mtimeMs > LOCK_STALE_MS) {
        fs.rmSync(LOCK, { force: true });
        return fs.openSync(LOCK, 'wx');
      }
    } catch {
      try {
        return fs.openSync(LOCK, 'wx');
      } catch {
        return null;
      }
    }
    return null;
  }
}

function releaseSpawnLock(fd) {
  try {
    fs.closeSync(fd);
  } catch {
    // already closed
  }
  fs.rmSync(LOCK, { force: true });
}

function spawnDaemonProcess(headed) {
  fs.mkdirSync(TMP, { recursive: true });
  const log = fs.openSync(DAEMON_LOG, 'a');
  const daemon = spawn(
    process.execPath,
    [
      path.join(ROOT, 'scripts/ui-daemon.mjs'),
      '--port',
      String(PORT),
      ...(headed ? ['--headed'] : []),
    ],
    { cwd: ROOT, detached: true, stdio: ['ignore', log, log] },
  );
  daemon.unref();
}

async function ensureDaemon(headed) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const status = await ping();
    if (status) {
      if (status.headed === headed) return;
      await shutdownDaemon();
      continue;
    }

    const info = daemonInfo();
    if (daemonAlive(info)) {
      const up = await waitForPing(30000);
      if (!up) {
        throw new Error(
          `UI daemon (pid ${info.pid}) is running but not responding. See ${DAEMON_LOG}.`,
        );
      }
      if (up.headed === headed) return;
      await shutdownDaemon();
      continue;
    }

    const lock = acquireSpawnLock();
    if (lock === null) {
      // Another client is starting one; wait for it instead of racing it.
      const up = await waitForPing(30000);
      if (!up) continue;
      if (up.headed === headed) return;
      await shutdownDaemon();
      continue;
    }

    try {
      removeDaemonFiles();
      spawnDaemonProcess(headed);
      const up = await waitForPing(30000);
      if (!up) throw new Error(`UI daemon did not start. Log tail:\n${tail(DAEMON_LOG)}`);
      if (up.headed !== headed) {
        await shutdownDaemon();
        continue;
      }
      return;
    } finally {
      releaseSpawnLock(lock);
    }
  }
  throw new Error('Could not start the UI daemon.');
}

async function serverUp() {
  try {
    const res = await fetch(DEV_URL, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForServer(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await serverUp()) return true;
    await sleep(250);
  }
  return false;
}

function killVite(pid) {
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
}

async function ensureServer() {
  if (await serverUp()) return;

  const lock = acquireSpawnLock();
  if (lock === null) {
    if (await waitForServer(30000)) return;
    throw new Error(`Another process is starting Vite but it is not serving. See ${VITE_LOG}.`);
  }

  try {
    if (await serverUp()) return;

    const existing = readPidFile(VITE_PID);
    if (pidAlive(existing, 'vite')) {
      // Never overwrite a live pid with a second, failing --strictPort process.
      if (await waitForServer(20000)) return;
      throw new Error(`Vite (pid ${existing}) is running but not serving. See ${VITE_LOG}.`);
    }
    fs.rmSync(VITE_PID, { force: true });

    fs.mkdirSync(TMP, { recursive: true });
    const log = fs.openSync(VITE_LOG, 'a');
    const vite = spawn(
      process.execPath,
      [
        path.join(ROOT, 'node_modules/vite/bin/vite.js'),
        '--config',
        'vite.dev.config.ts',
        '--port',
        String(PORT),
        '--strictPort',
        '--host',
        '127.0.0.1',
      ],
      { cwd: ROOT, detached: true, stdio: ['ignore', log, log] },
    );
    vite.unref();
    fs.writeFileSync(VITE_PID, String(vite.pid));

    if (await waitForServer(20000)) return;
    killVite(vite.pid);
    fs.rmSync(VITE_PID, { force: true });
    throw new Error(`Vite did not start. Log tail:\n${tail(VITE_LOG)}`);
  } finally {
    releaseSpawnLock(lock);
  }
}

async function stopServer() {
  const pid = readPidFile(VITE_PID);
  fs.rmSync(VITE_PID, { force: true });
  if (!pidAlive(pid, 'vite')) return;

  killVite(pid);
  // Don't let an immediate `open` reuse a Vite that is still shutting down.
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && (await serverUp())) await sleep(100);
  if (await serverUp()) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
    await sleep(200);
  }
}

async function run() {
  const argv = process.argv.slice(2);
  const headed = argv.includes('--headed');
  const fullPage = argv.includes('--full');
  const args = argv.filter((a) => !a.startsWith('--'));
  const command = args.shift() ?? 'help';

  if (command === 'help' || command === '--help' || command === '-h') {
    console.log(USAGE);
    return;
  }

  fs.mkdirSync(TMP, { recursive: true });

  if (command === 'close') {
    const status = await ping();
    if (status || daemonAlive(daemonInfo())) {
      await shutdownDaemon();
    } else {
      removeDaemonFiles();
    }
    await stopServer();
    fs.rmSync(STATE_FILE, { force: true });
    console.log('Browser and dev server stopped; saved URL cleared.');
    return;
  }

  await ensureServer();
  await ensureDaemon(headed);
  const response = await send({ command, args, fullPage });
  if (!response.ok) throw new Error(response.error);

  if (response.value !== undefined) {
    console.log(typeof response.value === 'string' ? response.value : JSON.stringify(response.value, null, 2));
  } else if (response.message) {
    console.log(response.message);
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

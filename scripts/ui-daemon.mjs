/**
 * Background daemon for the options-UI harness. Owns one Chromium instance
 * with a persistent profile and one page, and executes commands sent by
 * scripts/ui.mjs over a Unix socket. Keeping the process alive is what makes
 * click → shot sequences work: open panels, scroll offsets, and half-filled
 * forms survive between CLI invocations.
 *
 * Commands are serialized through a single queue, so overlapping CLI calls
 * cannot navigate a page that another command is still reading.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = crypto.createHash('sha1').update(ROOT).digest('hex').slice(0, 8);
const portFlag = process.argv.indexOf('--port');
const PORT = portFlag !== -1 ? Number(process.argv[portFlag + 1]) : 5174;
const DEV_URL = `http://127.0.0.1:${PORT}/dev/options-dev.html`;
const TMP = path.join('/tmp/opencode', `ui-${KEY}`);
const SOCKET = path.join(TMP, 'ui.sock');
const STATE_FILE = path.join(TMP, 'ui-state.json');
const SHOTS = path.join(TMP, 'shots');
const PROFILE = path.join(TMP, 'ui-profile');
const VITE_PID = path.join(TMP, 'ui-vite.pid');
const DAEMON_PID = path.join(TMP, 'ui-daemon.pid');
const DAEMON_MODE = path.join(TMP, 'ui-daemon.mode');
const STORAGE_PREFIX = 'screener.dev.storage.';
const IDLE_MS = 30 * 60 * 1000;
const SAVE_TIMEOUT_MS = 2000;

const headed = process.argv.includes('--headed');

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { url: DEV_URL, scrollY: 0 };
  }
}

async function saveState(page) {
  if (!page || page.isClosed()) return;
  try {
    const scrollY = await Promise.race([
      page.evaluate(() => window.scrollY),
      new Promise((_, reject) => setTimeout(() => reject(new Error('save timeout')), SAVE_TIMEOUT_MS)),
    ]);
    fs.writeFileSync(STATE_FILE, JSON.stringify({ url: page.url(), scrollY }, null, 2));
  } catch {
    // Page navigated or is stuck; the next command recovers.
  }
}

async function waitForApp(page) {
  await page.waitForSelector('#app > *', { timeout: 20000 });
  // Settings load from storage in an effect, one microtask after first paint.
  await page.waitForTimeout(150);
}

function seedData() {
  const now = Date.now();
  const min = 60_000;
  const dayKey = (daysAgo) => {
    const date = new Date(now - daysAgo * 24 * 60 * min);
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };
  return {
    settings: {
      version: 1,
      provider: {
        kind: 'jev',
        presetId: 'openrouter-jev',
        baseUrl: 'https://openrouter.ai/api/alpha/decisions',
        model: 'typesafe/jev-1.13',
        timeoutMs: 5000,
      },
      allowTempBypass: true,
      strictness: 'medium',
      schedules: [
        {
          id: 'work-hours',
          name: 'Work hours',
          enabled: true,
          days: [1, 2, 3, 4, 5],
          startMinutes: 9 * 60,
          endMinutes: 17 * 60,
          allowCriteria:
            'Software engineering, coding, Linux, mathematics, and technical tutorials.',
          blockCriteria: 'Tech hardware reviews, gaming, vlogs, and reaction content.',
          allowKeywords: ['programming', 'rust', 'linux'],
          blockKeywords: ['prank', 'drama'],
        },
        {
          id: 'evening-wind-down',
          name: 'Evening wind-down',
          enabled: true,
          days: [0, 1, 2, 3, 4, 5, 6],
          startMinutes: 18 * 60,
          endMinutes: 22 * 60 + 30,
          allowCriteria: 'Documentaries, lectures, and long-form analysis.',
          blockCriteria: 'Shorts, gaming, and reaction videos.',
          allowKeywords: [],
          blockKeywords: ['#shorts'],
        },
        {
          id: 'weekend-focus',
          name: 'Weekend focus',
          enabled: false,
          days: [0, 6],
          startMinutes: 10 * 60,
          endMinutes: 12 * 60,
          allowCriteria: '',
          blockCriteria: '',
          allowKeywords: [],
          blockKeywords: [],
        },
      ],
    },
    apiKey: 'sk-or-v1-dev-placeholder',
    fallbackApiKey: '',
    blockedStats: {
      daily: {
        [dayKey(0)]: 3,
        [dayKey(1)]: 5,
        [dayKey(2)]: 2,
        [dayKey(8)]: 7,
        [dayKey(35)]: 4,
      },
    },
    decisionLog: [
      {
        timestamp: now - 2 * min,
        videoId: 'a1b2c3d4e5f',
        title: 'Rust ownership explained visually',
        scheduleId: 'work-hours',
        scheduleName: 'Work hours',
        verdict: 'allow',
        reason: 'Technical tutorial on Rust memory management.',
        source: 'ai',
        strictness: 'medium',
        nouls: { matchesBlock: 0.08, matchesAllow: 0.94 },
      },
      {
        timestamp: now - 18 * min,
        videoId: 'f6e5d4c3b2a',
        title: 'I bought the worst gaming PC on the internet',
        scheduleId: 'work-hours',
        scheduleName: 'Work hours',
        verdict: 'block',
        source: 'ai',
        strictness: 'medium',
        nouls: { matchesBlock: 0.88, matchesAllow: 0.19 },
      },
      {
        timestamp: now - 47 * min,
        videoId: 'z9y8x7w6v5u',
        title: 'Linux kernel 7.0 release notes',
        scheduleId: 'work-hours',
        scheduleName: 'Work hours',
        verdict: 'allow',
        reason: 'allow keyword: linux',
        source: 'keyword',
        strictness: 'medium',
      },
      {
        timestamp: now - 73 * min,
        videoId: 'q1w2e3r4t5y',
        title: 'PRANK: I filled my friend’s car with foam',
        scheduleId: 'work-hours',
        scheduleName: 'Work hours',
        verdict: 'block',
        reason: 'block keyword: prank',
        source: 'keyword',
        strictness: 'medium',
      },
      {
        timestamp: now - 2 * 60 * min,
        videoId: 'm1n2b3v4c5x',
        title: 'A 4-hour lecture on category theory',
        scheduleId: 'evening-wind-down',
        scheduleName: 'Evening wind-down',
        verdict: 'block',
        reason: 'Close call against the allow criteria — bypass offered.',
        source: 'ai',
        strictness: 'medium',
        lowConfidence: true,
        nouls: { matchesBlock: 0.41, matchesAllow: 0.47 },
      },
      {
        timestamp: now - 3 * 60 * min,
        videoId: 'p0o9i8u7y6t',
        title: 'Review: 2026 mechanical keyboards',
        scheduleId: 'work-hours',
        scheduleName: 'Work hours',
        verdict: 'block',
        source: 'error',
        error: 'Upstream request timed out after 5000ms',
        strictness: 'medium',
      },
    ],
  };
}

/**
 * Rebuilds the working page on daemon start. Chromium may restore the previous
 * session after an unclean exit, so always navigate instead of trusting the
 * URL, and close any extra restored tabs.
 */
async function createPage(context, saved) {
  const pages = context.pages();
  const [first, ...rest] = pages;
  for (const extra of rest) await extra.close().catch(() => {});
  const page = first && !first.isClosed() ? first : await context.newPage();
  await page.goto(saved.url ?? DEV_URL, { waitUntil: 'domcontentloaded' });
  await waitForApp(page);
  await page.evaluate((y) => window.scrollTo(0, y), saved.scrollY ?? 0);
  return page;
}

async function handle(request, state) {
  const { command, args = [], fullPage = false } = request;

  if (!state.page || state.page.isClosed()) {
    state.page = await createPage(state.context, loadState());
  }
  const page = state.page;

  switch (command) {
    case 'open':
    case 'goto': {
      const url = command === 'open' ? args[0] ?? DEV_URL : args[0];
      if (!url) throw new Error('goto needs a URL');
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await waitForApp(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      return { message: `opened ${page.url()}` };
    }

    case 'click':
      if (!args[0]) throw new Error('click needs a selector');
      await page.click(args[0]);
      await page.waitForTimeout(100);
      return { message: `clicked ${args[0]}` };

    case 'fill':
      if (!args[0]) throw new Error('fill needs a selector and text');
      await page.fill(args[0], args.slice(1).join(' '));
      return { message: `filled ${args[0]}` };

    case 'scroll': {
      const [target, inner] = args;
      if (!target) throw new Error('scroll needs px or a selector');
      if (/^-?\d+$/.test(target)) {
        await page.evaluate((y) => window.scrollTo(0, y), Number(target));
      } else if (inner !== undefined && /^-?\d+$/.test(inner)) {
        await page
          .locator(target)
          .first()
          .evaluate((el, y) => {
            el.scrollTop = y;
          }, Number(inner));
      } else {
        await page.locator(target).first().scrollIntoViewIfNeeded();
      }
      return { message: `scrolled to ${target}${inner !== undefined ? ` (inner ${inner})` : ''}` };
    }

    case 'color': {
      const scheme = args[0];
      if (scheme !== 'light' && scheme !== 'dark') {
        throw new Error('color needs light or dark');
      }
      await page.emulateMedia({ colorScheme: scheme });
      return { message: `color scheme ${scheme}` };
    }

    case 'viewport': {
      const width = Number(args[0]);
      const height = Number(args[1]);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
        throw new Error('viewport needs positive integer width and height');
      }
      await page.setViewportSize({ width, height });
      return { message: `viewport ${width}x${height}` };
    }

    case 'shot': {
      fs.mkdirSync(SHOTS, { recursive: true });      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = path.resolve(args[0] ?? path.join(SHOTS, `ui-${stamp}.png`));
      await page.screenshot({ path: file, fullPage });
      return { value: file };
    }

    case 'eval': {
      const expression = args.join(' ');
      if (!expression) throw new Error('eval needs an expression');
      const result = await page.evaluate(expression);
      return { value: result === undefined ? null : result };
    }

    case 'seed': {
      // Always seed the dev origin, even if a previous goto left the page
      // elsewhere.
      if (page.url() !== DEV_URL) {
        await page.goto(DEV_URL, { waitUntil: 'domcontentloaded' });
        await waitForApp(page);
      }
      const data = seedData();
      await page.evaluate(
        ({ prefix, data }) => {
          for (const [key, value] of Object.entries(data)) {
            localStorage.setItem(prefix + key, JSON.stringify(value));
          }
        },
        { prefix: STORAGE_PREFIX, data },
      );
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForApp(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      return { message: 'seeded settings, API key, and decision log' };
    }

    default:
      throw new Error(`Unknown command "${command}"`);
  }
}

/** Kills a Vite that this harness started (pid file is only written by it). */
function stopHarnessVite() {
  let pid;
  try {
    pid = Number(fs.readFileSync(VITE_PID, 'utf8').trim());
  } catch {
    return;
  }
  fs.rmSync(VITE_PID, { force: true });
  if (!Number.isInteger(pid) || pid <= 0) return;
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

function writeOwnPid() {
  fs.writeFileSync(DAEMON_PID, String(process.pid));
  fs.writeFileSync(DAEMON_MODE, headed ? 'headed' : 'headless');
}

function clearOwnFiles() {
  // Only remove files this process created; a concurrent daemon may already
  // own the socket/pid path.
  try {
    if (Number(fs.readFileSync(DAEMON_PID, 'utf8').trim()) !== process.pid) return;
  } catch {
    return;
  }
  fs.rmSync(SOCKET, { force: true });
  fs.rmSync(DAEMON_PID, { force: true });
  fs.rmSync(DAEMON_MODE, { force: true });
}

async function main() {
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync(PROFILE, { recursive: true });
  writeOwnPid();

  let context;
  try {
    context = await chromium.launchPersistentContext(PROFILE, {
      headless: !headed,
      viewport: { width: 1100, height: 950 },
      colorScheme: 'light',
    });
  } catch (error) {
    clearOwnFiles();
    throw error;
  }

  let page;
  try {
    page = await createPage(context, loadState());
  } catch (error) {
    // A bad saved URL or a Vite compile error must not strand Chromium with
    // the profile's SingletonLock held.
    await context.close().catch(() => {});
    clearOwnFiles();
    throw error;
  }

  let server;
  let shuttingDown = false;
  let queue = Promise.resolve();
  const state = { context, page };

  let idleTimer;
  const scheduleIdleShutdown = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => shutdown(true), IDLE_MS);
  };

  /** Closes the browser first, then releases the socket/pid files. */
  async function shutdown(stopVite) {
    if (shuttingDown) return;
    shuttingDown = true;
    if (idleTimer) clearTimeout(idleTimer);
    server?.close();
    await context.close().catch(() => {});
    if (stopVite) stopHarnessVite();
    clearOwnFiles();
    process.exit(0);
  }

  function replyJson(socket, payload) {
    try {
      socket.write(JSON.stringify(payload) + '\n');
      socket.end();
    } catch {
      // Client went away.
    }
  }

  async function execute(request, socket) {
    let reply;
    try {
      const result = await handle(request, state);
      await saveState(state.page);
      reply = { ok: true, ...result };
    } catch (error) {
      reply = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    replyJson(socket, reply);
  }

  // ping and shutdown bypass the queue: a long or stuck command must not make
  // the harness unrecoverable. Only page commands are serialized.
  function handleLine(socket, line) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      replyJson(socket, { ok: false, error: 'invalid request' });
      return;
    }
    scheduleIdleShutdown();

    if (request.command === 'ping') {
      replyJson(socket, {
        ok: true,
        value: { headed, url: state.page && !state.page.isClosed() ? state.page.url() : null },
      });
      return;
    }
    if (request.command === 'shutdown' || request.command === 'close') {
      replyJson(socket, { ok: true, message: 'daemon stopping' });
      shutdown(false);
      return;
    }

    queue = queue.then(() => execute(request, socket)).catch(() => {});
  }

  // One page command at a time: a shot must never race a seed/reload, and
  // saveState must finish before the next command can navigate.
  server = net.createServer((socket) => {
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        handleLine(socket, line);
      }
    });
    socket.on('error', () => {});
  });

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(SOCKET, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    await context.close().catch(() => {});
    clearOwnFiles();
    throw error;
  }

  // A later server error must still release the browser before exiting.
  server.on('error', (error) => {
    console.error('UI daemon server error:', error);
    shutdown(false);
  });

  scheduleIdleShutdown();
  console.log(`UI daemon ${process.pid} listening on ${SOCKET} (${headed ? 'headed' : 'headless'})`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});

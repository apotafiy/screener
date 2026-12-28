/**
 * Measures native YouTube search-result cards with Playwright so our custom
 * search UI can use real source dimensions instead of approximations.
 *
 *   node scripts/measure-youtube.mjs
 *   node scripts/measure-youtube.mjs --query "python tutorial" --viewport 1440x900
 *   node scripts/measure-youtube.mjs --out /tmp/opencode/yt-source --full
 *
 * Outputs `measurements.json` and PNG screenshots to the output directory
 * (default: /tmp/opencode/youtube-measurements). No extension is loaded.
 */
/* global document, getComputedStyle, location */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const DEFAULT_QUERIES = ['rust programming', 'python tutorial', 'corey schafer'];
const DEFAULT_VIEWPORT = { width: 1280, height: 900 };

const USAGE = `Usage: node scripts/measure-youtube.mjs [options]

  --query <text>          Search query; repeat for multiple (default: ${DEFAULT_QUERIES.join(', ')})
  --viewport <w>x<h>      Viewport; repeat for multiple (default: 1280x900)
  --out <dir>             Output directory (default: /tmp/opencode/youtube-measurements)
  --scheme <light|dark>   Color scheme (default: light)
  --settle <ms>           Extra wait after results render (default: 3000)
  --timeout <ms>          Initial selector timeout (default: 20000)
  --headed                Show the browser window
  --full                  Capture full-page screenshots instead of viewport screenshots
  --no-screenshots        Skip PNG capture
  --help                  Show this help`;

function parseViewport(value) {
  const match = /^(\d+)x(\d+)$/i.exec(value);
  if (!match) throw new Error(`Invalid viewport "${value}"; expected WIDTHxHEIGHT`);
  return { width: Number(match[1]), height: Number(match[2]) };
}

function parseArgs(argv) {
  const options = {
    queries: [],
    viewports: [],
    out: '/tmp/opencode/youtube-measurements',
    scheme: 'light',
    settle: 3000,
    timeout: 20000,
    headed: false,
    full: false,
    screenshots: true,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`Missing value for ${arg}`);
      return value;
    };
    switch (arg) {
      case '--help':
      case '-h':
        console.log(USAGE);
        process.exit(0);
        break;
      case '--query':
        options.queries.push(next());
        break;
      case '--viewport':
        options.viewports.push(parseViewport(next()));
        break;
      case '--out':
        options.out = next();
        break;
      case '--scheme': {
        const scheme = next();
        if (scheme !== 'light' && scheme !== 'dark') {
          throw new Error(`Invalid scheme "${scheme}"; expected light or dark`);
        }
        options.scheme = scheme;
        break;
      }
      case '--settle':
        options.settle = Number(next());
        break;
      case '--timeout':
        options.timeout = Number(next());
        break;
      case '--headed':
        options.headed = true;
        break;
      case '--full':
        options.full = true;
        break;
      case '--no-screenshots':
        options.screenshots = false;
        break;
      default:
        throw new Error(`Unknown option "${arg}"`);
    }
  }

  if (options.queries.length === 0) options.queries = [...DEFAULT_QUERIES];
  if (options.viewports.length === 0) options.viewports = [{ ...DEFAULT_VIEWPORT }];
  return options;
}

function slug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/**
 * Runs in the page. Returns plain JSON describing native result geometry,
 * computed styles, text, and DOM hashes, all relative to the results column.
 */
function measureNativePage() {
  const primary =
    document.querySelector('ytd-two-column-search-results-renderer #primary') ??
    document.querySelector('ytd-search #primary');
  if (!primary) return { error: 'results column not found' };

  const primaryRect = primary.getBoundingClientRect();
  const round = (value) => Math.round(value * 1000) / 1000;
  const rectOf = (element) => {
    const r = element.getBoundingClientRect();
    return {
      x: round(r.x - primaryRect.x),
      y: round(r.y - primaryRect.y),
      width: round(r.width),
      height: round(r.height),
    };
  };
  const STYLE_PROPS = [
    'display',
    'position',
    'boxSizing',
    'padding',
    'margin',
    'border',
    'borderRadius',
    'backgroundColor',
    'color',
    'fontFamily',
    'fontSize',
    'fontWeight',
    'lineHeight',
    'letterSpacing',
    'gap',
    'gridTemplateColumns',
    'aspectRatio',
    'objectFit',
    'overflow',
    'boxShadow',
    'whiteSpace',
    'textOverflow',
    'textAlign',
    'verticalAlign',
  ];
  const styleOf = (element) => {
    const computed = getComputedStyle(element);
    const style = {};
    for (const prop of STYLE_PROPS) style[prop] = computed[prop];
    return style;
  };
  const hashText = (text) => {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  };
  const measure = (element) => {
    if (!element) return null;
    const text = (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
    const html = element.outerHTML;
    return {
      rect: rectOf(element),
      widthPctOfPrimary: round((element.getBoundingClientRect().width / primaryRect.width) * 100),
      style: styleOf(element),
      text: text.slice(0, 160),
      htmlHash: hashText(html),
      htmlLength: html.length,
    };
  };
  const find = (root, selectors) => {
    let fallback = null;
    for (const selector of selectors) {
      if (selector === ':scope') return root;
      for (const element of root.querySelectorAll(selector)) {
        if (!fallback) fallback = element;
        const r = element.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return element;
      }
    }
    return fallback;
  };
  const measureFields = (root, map) => {
    if (!root) return null;
    const output = {};
    for (const [key, selectors] of Object.entries(map)) {
      output[key] = measure(find(root, selectors));
    }
    return output;
  };
  const listMeasure = (elements, max) => ({
    count: elements.length,
    items: elements.slice(0, max).map(measure),
  });

  const isVisible = (element) => {
    const r = element.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const videoRoots = [...document.querySelectorAll('ytd-video-renderer')].filter(isVisible);
  const channelRoots = [...document.querySelectorAll('ytd-channel-renderer')].filter(isVisible);
  const shortRoots = [...document.querySelectorAll('ytm-shorts-lockup-view-model')].filter(isVisible);
  const allLockups = [...document.querySelectorAll('yt-lockup-view-model')].filter(isVisible);
  const playlistRoots = allLockups.filter((el) => /(^|\n)\s*Playlist\s*($|\n)/.test(el.innerText || ''));

  const video = videoRoots[0]
    ? {
        ...measureFields(videoRoots[0], {
          card: ['#dismissible', ':scope'],
          thumbnail: ['ytd-thumbnail', 'a#thumbnail', '#thumbnail'],
          thumbnailImage: ['ytd-thumbnail img', 'yt-image img', 'img'],
          durationBadge: [
            'ytd-thumbnail-overlay-time-status-renderer badge-shape',
            'ytd-thumbnail-overlay-time-status-renderer',
          ],
          durationBadgeText: [
            'ytd-thumbnail-overlay-time-status-renderer .ytBadgeShapeText',
            'ytd-thumbnail-overlay-time-status-renderer span',
          ],
          titleWrapper: ['#title-wrapper', 'h3.title-and-badge', 'h3'],
          title: ['#video-title', 'h3 a#video-title', 'a#video-title'],
          metaBlock: ['ytd-video-meta-block'],
          metaLine: ['#metadata-line'],
          byline: ['#byline-container', 'ytd-channel-name', '#channel-name'],
          channelName: ['#channel-name #text', '#channel-name a', '#channel-name'],
          channelAvatar: [
            '#channel-thumbnail img',
            '#channel-thumbnail',
            '#owner #avatar img',
            '#avatar img',
            '#avatar',
          ],
          description: [
            '.metadata-snippet-text',
            '#description-text',
            'ytd-video-renderer-snippet',
            '.metadata-snippet-container',
          ],
          menu: ['ytd-menu-renderer', '#menu'],
          menuButton: ['ytd-menu-renderer button', 'ytd-menu-renderer yt-icon-button', '#menu button'],
        }),
        siblings: listMeasure(videoRoots, 3),
      }
    : null;

  const channel = channelRoots[0]
    ? {
        ...measureFields(channelRoots[0], {
          card: ['#content-section', ':scope'],
          avatarSection: ['#avatar-section'],
          avatar: ['#avatar img', '#avatar'],
          infoSection: ['#info-section'],
          info: ['#info'],
          title: ['#channel-title #text', '#channel-title', 'ytd-channel-name'],
          handle: ['#subscribers'],
          subscribers: ['#video-count'],
          description: ['#description', '#description-container', 'yt-formatted-string#description'],
          subscribeButton: ['#subscribe-button', '#buttons ytd-button-renderer'],
        }),
        siblings: listMeasure(channelRoots, 3),
      }
    : null;

  const playlist = playlistRoots[0]
    ? {
        ...measureFields(playlistRoots[0], {
          card: ['.ytLockupViewModelHost', ':scope'],
          thumbnailLink: ['.ytLockupViewModelContentImage', 'a'],
          thumbnail: ['yt-thumbnail-view-model', 'yt-collection-thumbnail-view-model'],
          thumbnailImage: ['yt-thumbnail-view-model img', 'img'],
          stack1: ['.ytCollectionsStackCollectionStack1'],
          stack2: ['.ytCollectionsStackCollectionStack2'],
          badge: ['yt-thumbnail-overlay-badge-view-model badge-shape', 'badge-shape'],
          badgeText: ['.ytBadgeShapeText'],
          title: ['.ytLockupMetadataViewModelTitle', 'h3 a', 'h3'],
          metadata: ['.ytLockupMetadataViewModelMetadata', 'yt-content-metadata-view-model'],
          menuButton: [
            '.ytLockupMetadataViewModelMenuButton button',
            'button[aria-label="Action menu"]',
            'button[aria-label="More actions"]',
          ],
        }),
        siblings: listMeasure(playlistRoots, 3),
      }
    : null;

  const shortsShelf = shortRoots[0]?.closest('grid-shelf-view-model') ?? null;
  const shorts = shortRoots[0]
    ? {
        ...measureFields(shortRoots[0], {
          card: [':scope'],
          link: ['a.shortsLockupViewModelHostEndpoint', 'a'],
          thumbnailParent: ['.shortsLockupViewModelHostThumbnailParentContainer'],
          thumbnail: ['yt-thumbnail-view-model', 'yt-thumbnail-view-model img'],
          thumbnailImage: ['yt-thumbnail-view-model img', 'img'],
          badge: ['yt-thumbnail-overlay-badge-view-model badge-shape', 'badge-shape'],
          badgeText: ['.ytBadgeShapeText'],
          title: ['h3.shortsLockupViewModelHostMetadataTitle', 'h3'],
          titleText: ['.shortsLockupViewModelHostMetadataTitle span', 'h3 span'],
          subhead: [
            '.shortsLockupViewModelHostMetadataSubhead',
            '.shortsLockupViewModelHostMetadataSubheadPartText',
          ],
          menu: ['.shortsLockupViewModelHostOutsideMetadataMenu'],
          menuButton: [
            '.shortsLockupViewModelHostOutsideMetadataMenu button',
            'button[aria-label="More actions"]',
          ],
        }),
        shelfHeader: measure(shortsShelf ? find(shortsShelf, ['yt-shelf-header-layout', 'h2']) : null),
        siblings: listMeasure(shortRoots, 5),
      }
    : null;

  const sections = [...(document.querySelector('ytd-search ytd-section-list-renderer > #contents')?.children ?? [])]
    .slice(0, 8)
    .map((element) => ({
      tag: element.tagName.toLowerCase(),
      rect: rectOf(element),
      text: (element.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      htmlHash: hashText(element.outerHTML),
    }));

  return {
    primary: {
      rect: {
        x: round(primaryRect.x),
        y: round(primaryRect.y),
        width: round(primaryRect.width),
        height: round(primaryRect.height),
      },
    },
    page: {
      title: document.title,
      url: location.href,
      dark: document.documentElement.hasAttribute('dark'),
      devicePixelRatio: window.devicePixelRatio,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    },
    counts: {
      videoCards: videoRoots.length,
      channelCards: channelRoots.length,
      playlistCards: playlistRoots.length,
      shortsCards: shortRoots.length,
    },
    sections,
    components: { video, channel, playlist, shorts },
  };
}

async function measureQuery(context, options, viewport, query) {
  const page = await context.newPage();
  await page.setViewportSize(viewport);
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  const result = {
    query,
    url,
    viewport,
    measuredAt: new Date().toISOString(),
  };

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await Promise.race([
      page.waitForSelector(
        'ytd-two-column-search-results-renderer #primary, ytd-search #primary',
        { timeout: options.timeout },
      ),
      page.waitForSelector('ytd-video-renderer, ytd-channel-renderer, grid-shelf-view-model', {
        timeout: options.timeout,
      }),
    ]).catch(() => {});
    await page.evaluate(() => document.fonts?.ready ?? null).catch(() => {});
    await page.waitForTimeout(options.settle);

    const filename = `${slug(query)}-${viewport.width}x${viewport.height}${
      options.scheme === 'light' ? '' : `-${options.scheme}`
    }.png`;
    if (options.screenshots) {
      await page.screenshot({
        path: path.join(options.out, filename),
        fullPage: options.full,
      });
      result.screenshot = filename;
    }

    result.measurements = await page.evaluate(measureNativePage);
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  } finally {
    await page.close();
  }
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  fs.mkdirSync(options.out, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'youtube-measure-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profileDir, {
      channel: 'chromium',
      headless: !options.headed,
      args: [
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
      ],
      viewport: options.viewports[0],
      locale: 'en-US',
      colorScheme: options.scheme === 'dark' ? 'dark' : 'light',
    });

    const pages = [];
    for (const viewport of options.viewports) {
      for (const query of options.queries) {
        process.stdout.write(`Measuring "${query}" at ${viewport.width}x${viewport.height}... `);
        const result = await measureQuery(context, options, viewport, query);
        pages.push(result);
        if (result.error) {
          console.log(`failed: ${result.error}`);
        } else {
          const m = result.measurements;
          console.log(
            m?.error
              ? `failed: ${m.error}`
              : `ok (videos=${m.counts.videoCards}, channels=${m.counts.channelCards}, playlists=${m.counts.playlistCards}, shorts=${m.counts.shortsCards})`,
          );
        }
      }
    }

    const output = {
      source: 'native youtube.com search results',
      generatedAt: new Date().toISOString(),
      scheme: options.scheme,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      pages,
    };
    const file = path.join(options.out, 'measurements.json');
    fs.writeFileSync(file, JSON.stringify(output, null, 2) + '\n');
    console.log(`\nWrote ${file}`);
    if (options.screenshots) {
      console.log(`Screenshots: ${[...new Set(pages.map((p) => p.screenshot).filter(Boolean))].join(', ')}`);
    }
  } finally {
    await context?.close();
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

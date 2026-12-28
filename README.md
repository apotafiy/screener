# Screener – Content Filter for the Web

Blocks content that doesn't match your acceptance criteria, on a schedule you define. Currently supports YouTube, with more platforms (e.g. Reddit) planned. Suitable for self-imposed limits or parental content control.

> **Status: in development.** This is an early, unpublished build.

## Install

1. `npm install && npm run build`
2. Open `chrome://extensions` (or `brave://extensions`) — requires Chrome/Chromium 114 or newer
3. Toggle **Developer mode**
4. **Load unpacked** → select the `dist/` folder

## Provider Setup

Open **Options** (right-click the extension icon):

1. Under **AI Provider**, pick your service (Jev via OpenRouter or TypeSafe, or Mock). You only need to supply your own API key.
2. Enter your **API key** and select a **Model**.
3. Click **Save**. The first save for a real provider asks for host permission — allow it, or the extension won't be able to reach the API.

Schedules require an API key for every configured real provider (primary and backup). While a required key is missing, unchecked schedules cannot be enabled, and saving is blocked if any schedule is enabled; disable all schedules to save without keys. Mock needs no key. **Preview a decision** unlocks after the required keys are saved, because it uses the saved provider configuration.

### Decision-model provider

Screener uses **decision models** exclusively — models that return a typed allow/block decision with calibrated probabilities instead of prose. The default provider is **Jev**, TypeSafe's "System One" decision model (served here via OpenRouter). Decision models are fast, cheap (input tokens only), and structurally can't be mis-parsed.

Two Jev presets are available:

- **OpenRouter (Jev decision model)** — `typesafe/jev-1.13` via OpenRouter, an account you may already have. Default.
- **TypeSafe (Jev decision model)** — the official `api.typesafe.ai` route. Note: TypeSafe paused new console signups in Sep 2026 (early access); use OpenRouter if you don't already have a TypeSafe key.

Internally the check is expressed as two calibrated yes/no (`noul`) questions — "matches the BLOCK criteria?" and "clearly matches the ALLOW criteria?" — and the allow/block rules are applied in code against probability cutoffs set by a global **Strictness** level (Low/Medium/High), mirroring the documented rule order. The raw probabilities are cached and shown in the Preview a decision tool.

### Backup Provider (optional)

Enable the **backup provider** checkbox to specify a second AI service that is tried once when the primary provider fails. When both fail you see the error overlay (Retry/Continue); when only the primary fails and the backup succeeds, a small **toast** appears instead (once per schedule instance). The backup uses its own API key, model, and timeout — consider a shorter timeout since it's a last-resort path.

To test without an API key: use the **Mock** preset. It blocks any video whose title contains "BLOCKME" (case-insensitive) and allows everything else.

## Usage

### Schedule a blocking window

Add a schedule in the Options page:
- **Days** — which days of the week
- **Start / End time** — when blocking is active (end before start = spans midnight)
- **Allow Criteria** — free text describing what to permit (leave empty to allow all)
- **Block Criteria** — free text describing what to block (leave empty to block nothing)
- **Keywords** — automatic case-insensitive substring matching on title and channel; prefix with `channel:` to match channel only; block-list wins over allow-list
- **Enabled** toggle to activate

Enable the schedule and **Save Schedules**. The toolbar icon shows a small glowing blue dot in the bottom-right corner when a schedule is active. While active, every `/watch` page you open (or navigate to via YouTube's in-page links) is paused and evaluated.

### Blocked video flow

If blocked, you see an overlay with the schedule name (and the matched keyword, for keyword blocks). Press **Watch anyway** to start a 5-minute countdown; when it completes you can watch that video until the schedule window ends. Leaving the page resets the wait. Once earned, the bypass survives reloads and browser restarts. This bypass can be turned off under **Blocking** in Options; confident blocks then have no way to continue. A block that only barely missed the allow criteria (within 0.1 of the threshold) still offers the bypass, because the result is uncertain. The same **Blocking** section holds a global **Strictness** level (Low/Medium/High) that shifts how readily the AI blocks.

### Preview a decision

Use the **Preview a decision** section in Options to evaluate a video against any schedule without waiting for a real blocking window. Paste a YouTube link and the extension resolves the same context a live check uses — title, channel, uploader tags, category, and the description — then runs the pipeline. This is 1:1 with a live judgement for that link.

The result shows verdict, source, and latency — plus the calibrated probabilities behind an AI verdict (e.g. `P(matches block) 0.98 · P(matches allow) 0.02`) so you can see how close a video is to the current strictness cutoffs. When YouTube returns no metadata for the link (private, deleted, or a consent wall), the tool reports an error instead of guessing.

### Decision log

Every watch decision is recorded (last 1000 entries) with timestamp, video id, title, surface (`watch`, `search`, `trending`, or `subscriptions`), schedule name, strictness level, verdict, source (`keyword`/`ai`/`cache`/`error`/`empty`/`bypass`), and details — the matched keyword, the error text, or the calibrated match percentages (for example, `80% match on block criteria. 24% match on allow criteria.`) for AI and cache verdicts. Close-call blocks are tagged. A stacked check writes one row per schedule, including cache hits and bypassed schedules. Search-result and Shorts card decisions are logged too. The search query is never stored. Preview/test checks are not logged. Clear it from Options.

### Blocked stats

The popup shows **Videos Blocked Today**. Options shows blocked today, this week (from Monday), this month, and all time. Counts include watch-page blocks, including cache, keyword, AI, and close-call blocks, plus search-result and Shorts cards hidden by the search filter. Daily counts are retained locally, so today's count resets at local midnight while older days remain for the week, month, and all-time totals.

### Decision cache

Verdicts are cached locally so re-checking a video does not call the model again. The cache holds up to 100,000 recent entries and persists across browser restarts and extension updates. Editing a schedule's criteria or switching providers invalidates the affected entries, and the cache is discarded if its stored format changes. The cache is capped below the browser's local-storage quota; if a write ever exceeds it, the oldest entries are dropped and the write retried.

### Import / Export

Export downloads your settings as JSON (API key excluded by design). Import replaces all schedules and provider config after validation and a confirm dialog.

## Manual Test Checklist

- [ ] Off-schedule: no active dot, videos play unimpeded
- [ ] Active schedule: small glowing blue dot appears in the toolbar icon's bottom-right corner
- [ ] Block path: keyword match blocks video with matched keyword shown
- [ ] Allow path: keyword match allows video, overlay dismissed
- [ ] AI block path (requires real API key): criteria-based block
- [ ] AI allow path (requires real API key): criteria-based allow
- [ ] Countdown: press Watch anyway to start 5min wait, navigate away, return — wait reset
- [ ] Earned bypass: complete countdown, reload page (and restart browser) — bypass holds
- [ ] Bypass cleared: schedule window ends, video re-evaluated
- [ ] Midnight-spanning schedule: active across midnight correctly
- [ ] Age-restricted video: falls back to DOM scrape for metadata
- [ ] Bad/missing API key: error overlay with Retry/Continue; Continue plays video
- [ ] SPA navigation: navigate between two videos via YouTube's sidebar without page reload — each gets evaluated
- [ ] Preview a decision: paste URL, verify verdict matches live evaluation
- [ ] Decision cache: re-check a video after a browser restart — the log source is `cache` and no provider call is made
- [ ] Blocked stats: popup shows only Videos Blocked Today
- [ ] Blocked stats: a watch-page block increments today/week/month/all-time
- [ ] Export/Import round-trip preserves all settings
- [ ] Host permission granted on first Save for a real provider (check `chrome://extensions` → Screener → Details)
- [ ] Backup provider: primary fails, backup succeeds → toast appears (once per schedule instance), video not blocked by error overlay
- [ ] Backup provider: primary and backup fail → error overlay with Retry/Continue
- [ ] Backup provider disabled → primary failure still shows error overlay (unchanged)

## Project Structure

### Script Lifecycles

- **`background/service-worker.ts`** — the MV3 background service worker. One instance runs per browser session (not per tab), woken on demand by messages and alarms, and shut down by Chrome when idle.
- **`content/watch-page/index.ts`** — injected fresh into every YouTube tab at `document_start`, and re-runs its checks on every SPA navigation to a new video within that tab.
- **`options/*`** and **`popup/*`** — only load when their respective page is opened (the Options page, or the toolbar popup).

```
src/
  types.ts        # All TypeScript interfaces and message types
  defaults.ts     # Provider presets, default settings, example schedule
  schema.ts       # Settings validator (shared by save/load/import)
  storage.ts      # chrome.storage wrappers (apiKey kept separate from settings)
  schedule.ts     # Weekly window matching (supports midnight spans)
  matcher.ts      # Keyword list matching (title/channel, channel: prefix)
  cache.ts        # 100,000-entry persistent decision cache (storage.local, stores nouls)
  stats.ts        # Daily blocked counts + today/week/month/all-time summary
  log.ts          # Decision log (last 1000 schedule decisions)
  youtube.ts      # Video ID parsing, context resolver (Innertube player, watch page JSON)
  mutex.ts        # In-worker serialization helper for storage ops
  ai/
    decisions.ts  # NoulDecision threshold + verdict derivation
    jev.ts        # Jev (TypeSafe) decision-model adapter
    openai-decisions.ts # Placeholder for OpenAI's Decisions API (not yet public)
    mock.ts       # Deterministic mock adapter for testing
    judge.ts      # Adapter dispatch, timeout, retry/backoff, fallback logic
  background/
    service-worker.ts   # Full decision pipeline, message routing, badge, alarms
    page-actions.ts   # Main-world page-action injection, validation, routing
  content/
    index.ts      # Single IIFE entry: watch page + search results UI
    watch-page/
      index.ts    # Overlay, playback suppression, SPA nav, countdown
    search/
      index.ts    # Search results controller, mount/lifecycle, screening queue
      cards.ts    # Search results view, cards, menu, SearchViewActions seam
      carousel.ts # Carousel state helpers
      dom.ts      # Minimal DOM element builder
  search.ts       # Search fetch + parser for results and menu actions
  options/
    main.tsx      # React entry point
    App.tsx       # Top-level component, state management
    components/   # Provider, schedules, test criteria, log, stats, import/export
  popup/
    main.tsx      # React entry point
    App.tsx       # Status display and blocked-today count
  public/
    gate.css      # Gate overlay styles (copied verbatim to dist/)
    search-ui.css # Search results UI styles (shadow-root tokens and layout)
```

## Build

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest run
npm run build       # both Vite configs → dist/
```

The dual Vite build: `vite.config.ts` emits the ESM service worker, options page, and popup. `vite.content.config.ts` emits the content script as IIFE.

## UI Iteration Harness

For layout and interaction work on the options page, a dev-only harness serves the real React app on Vite with a fake for the `chrome.*` calls, then drives it in headless Chromium with Playwright:

```bash
npx playwright install chromium   # once per machine
npm run ui -- help                # commands: open, goto, click, fill, scroll, shot, eval, seed, close
npm run ui -- seed                # sample settings, API key, decision log
npm run ui -- click '#advanced-toggle'
npm run ui -- shot /tmp/options.png
npm run ui -- close
```

The browser stays open between commands, so open panels, scroll position, and form values persist. Edit a `.tsx`/`.css` file and the next `shot` shows the reloaded page (edits trigger a full page reload, so transient React state resets). Add `--headed` to any command to watch. Default screenshots go under `/tmp/opencode/ui-<checkout-hash>/shots/`.

The stub covers `chrome.storage.local` (get/set/remove), `chrome.storage.onChanged`, `chrome.permissions.request`, and the `chrome.runtime` messages used by Preview and the popup, plus `openOptionsPage`. Manifest/CSP, the service worker, and the content-script overlay are not exercised — load `dist/` for those. Details, fixtures, and gotchas are in `HANDOFF-ui-harness.md`.

## Browser Support

- **Chrome** 102+
- **Brave** — identical support. Note: Shields does not block service-worker-originated network requests, so AI API calls work fine.
- **Edge / Opera / Vivaldi** — also Chromium-based, expected to work.
- **Firefox** — not supported (different MV3 background model; would need a `browser.*` shim).

## Troubleshooting

**Nothing happens on YouTube?** Check the service worker console (click "service worker" on the extension card in `chrome://extensions`). Verify a schedule is enabled and the current time falls within it.

**"Videos Blocked Today" shows 0?** The popup reads stored local counts. A count appears after a completed watch-page block or a search card hidden by the filter. Today's count resets at local midnight, while older days remain for the week, month, and all-time totals.

**API calls failing?** The error overlay appears on the video. Check your API key and model name in Options → Provider. Make sure you granted host permission when prompted on the first Save (check `chrome://extensions` → Screener → Details → "Has access to sites"). Use the Mock preset to verify the pipeline without an API key.

**Blocked incorrectly?** Check the decision log in Options — it shows the source (keyword, AI, or cache) and, for keyword verdicts, the matched keyword. Tune your criteria in the Preview a decision tool, which also shows the calibrated probabilities behind an AI verdict.

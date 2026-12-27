# Plan — browser harness for the search-results UI

Written 2026-12-13 for `screener-yt-search-ui-worktree`, branch `screener-yt-search-ui`.
Not implemented: the user wants to merge the `ui-overhaul` work first, then decide
the Playwright details. This file records the verified probes and the design so
the work can resume without re-deriving it.

Scope: let the agent working on the custom search UI see its own changes in a
real browser instead of the user screenshotting results back to it.

## Verified on this machine

Probes were run from `/tmp/opencode/probe*.mjs` against the current `dist/`,
using `playwright 1.66.0` borrowed from
`/home/Work/workspace/screener-yt-ui-overhaul-worktree/node_modules` (not added
to this worktree). Chromium `1259` is already in `~/.cache/ms-playwright`.

| Check | Result |
| --- | --- |
| Headless + unpacked extension | Works with `channel: 'chromium'`, `--load-extension=dist`; SW registers, id discoverable |
| Real YouTube | `results?search_query=rust+programming` → 200, no consent or bot wall |
| No seeded settings | Custom UI absent, native results visible (schedule inactive) |
| Seeded `settings` (mock provider + always-on schedule) | Custom UI mounted **560 ms** after navigation; native `ytd-section-list-renderer > #contents` → `display: none` |
| Shadow-root screenshot | Rendered correctly at 1280×900 |
| Content-script edit pickup | `page.reload()` and `chrome.runtime.reload()` both serve the **old** `content.js`; only a fresh browser launch sees the new one (2.3 s) |
| Build cost | `npm run build` 2.8 s; content bundle alone ~0.7 s |

Seeding JSON that worked (mock adapter, no API key, window 00:00–23:59 all days):

```js
const settings = {
  version: 1,
  provider: { kind: 'mock', presetId: 'mock', baseUrl: '', model: 'mock', timeoutMs: 5000 },
  allowTempBypass: true,
  strictness: 'medium',
  schedules: [{
    id: 'harness', name: 'Harness (always on)', enabled: true,
    days: [0, 1, 2, 3, 4, 5, 6], startMinutes: 0, endMinutes: 1439,
    allowCriteria: 'Technical tutorials and programming courses.',
    blockCriteria: 'Gaming, vlogs, reaction content.',
    allowKeywords: [], blockKeywords: [],
  }],
};
// written from an extension page:
// page.goto(`chrome-extension://${id}/options/options.html`)
// page.evaluate(s => chrome.storage.local.set({ settings: s }), settings)
```

The mock adapter waits 3 s per video and the UI caps concurrent screenings at
`MAX_OUTSTANDING = 6`, so results reveal progressively. A fixed `waitForTimeout`
takes misleading screenshots; the harness needs a settle condition.

## Design (pending merge)

Prefer extending the harness that arrives with the `ui-overhaul` merge
(`scripts/ui.mjs`, `scripts/ui-daemon.mjs`, `playwright` devDependency, hashed
per-checkout state dir under `/tmp/opencode/ui-<hash>/`) rather than adding a
second, divergent one. The differences are launch (extension + persistent
profile instead of a Vite stub page) and the settle/report step.

- **Browser:** Playwright's bundled Chromium, `channel: 'chromium'`, headless by
  default, `--headed` to watch. Not flatpak Chrome, no Xvfb.
- **State:** temp profile per checkout, seeded with the settings above.
  `--no-seed` to keep whatever the profile holds. The user's real Chrome profile
  is never touched.
- **Freshness:** compare newest `src/`+`public/` mtime with `dist/`; rebuild and
  relaunch the browser when stale (all content-script edits need a relaunch).
- **Feedback:**
  - `report` → JSON: section names and item counts, pending count, native
    `#contents` computed display, host box, console errors/warnings.
  - `shot` → PNG under `/tmp/opencode/ui-<hash>/shots/`, clipped to the results
    column; `--full` for the page.
- **Commands:** `up`, `goto`, `wait <sel|js>`, `shot [--full]`, `report`,
  `click <sel|text>`, `scroll`, `eval <js>`, `css <file>` (live-inject a
  stylesheet into the shadow root for pre-edit experiments), `logs`, `seed`,
  `close`. Playwright CSS selectors pierce open shadow roots.
- **Loop cost:** ~3 s per content/CSS change, ~5 s when the manifest or options
  bundle changes.

## Limits

- Signed out: no personalized results, no YouTube account state.
- Mock verdicts, not real model output; real API keys stay out of fixtures.
- Network-dependent; YouTube DOM drift can break assertions.
- Does not cover the options page or popup (already covered by the other harness).
- Bot-check risk is low in the probe but not zero; if it appears, replay a
  captured Innertube response through `page.route()` instead of hitting the
  network.

## Optional later

- Innertube fixture replay via `page.route()` for offline, fully deterministic runs.
- Attach mode over CDP to the user's own Chrome (`flatpak run com.google.Chrome
  --remote-debugging-port=9222`) for "signed in, my real profile" checks. Shares
  the user's browser while attached, so use only on request.

## Decisions so far

- Isolated harness, not attach mode.
- Screenshots plus JSON report.
- Playwright install deferred until after the `ui-overhaul` merge.

# Handoff — Browser UI iteration harness (Screener options page)

Written 2026-12-07. Nothing has been implemented yet; this file is the full
context from the planning conversation so a fresh session can continue without
re-deriving it.

## Status snapshot

- **Option 1 is implemented** (2026-12-10). The notes below are the original
  planning rationale; this top section reflects the current state.
- Harness: `src/dev/chrome-stub.ts`, `src/dev/options-dev.{html,tsx}`,
  `src/dev/popup-dev.{html,tsx}` (popup preview), `vite.dev.config.ts`,
  `scripts/ui.mjs` (client), `scripts/ui-daemon.mjs` (keep-alive browser).
  Production code untouched.
- The stub also implements `storage.onChanged`, canned ExtensionStatus for the
  popup, and `openOptionsPage`. Seed data includes settings, log, and stats.
- `color <light|dark>` and `viewport <w> <h>` support visual theme/responsive
  checks.
- `playwright ^1.66.0` installed; Chromium lives in `~/.cache/ms-playwright`.
- The daemon keeps Chromium open between CLI calls, so panel/scroll/form state
  survives `click` → `shot`. Storage is localStorage-backed and seeded.
- Verified end to end: seed, baseline screenshot, click (advanced panel),
  scroll, fill, canned Preview result, Save All Settings, `--headed` switch.
- Checks run clean: `npm run typecheck`, `npm run lint`, `npm test`
  (178 passing), `npm run build`.

## User's goal (verbatim intent)

> set up a system so that you can automatically make edits, view the end
> results in the browser, click buttons, scroll, enter values, and iterate on
> that.

Clarified constraints from Q&A:

| Question | Answer |
|---|---|
| Real extension or stubbed UI? | UI only right now; mocking/stubbing behavior is fine. Wants the **simplest solution that can reasonably iterate**. |
| Control style (harness vs MCP)? | Undecided — pick after deeper comparison. |
| Install Playwright + Chromium (~150 MB, user space)? | **Yes** (approved in principle; install never executed). |
| Headless or visible? | **Headless**, with visible-on-demand **if simple**. |
| First target? | **Options page** (`src/options/*`), not the gate overlay. |

## Environment facts (verified)

- Fedora Linux 44, Node v22.23.1.
- `DISPLAY=:0` exists (a desktop session is available), but `Xvfb`/`xvfb-run`
  are not installed.
- No Chrome/Chromium/Brave/Firefox on `PATH`; nothing in `/usr/bin`.
- Required Chromium shared libraries are **present**: `libnss3`, `libatk-1.0`,
  `libgbm`, `libasound`, `libxkbcommon`. The Playwright download should work
  without `sudo install-deps`.
- Network works (`registry.npmjs.org` returns 200).
- Playwright's Chromium is not downloaded (`~/.cache/ms-playwright` absent).
- OpenCode config: `~/.config/opencode/opencode.json`. No MCP servers
  configured. Default agent is `plan` (edit/shell restricted), but shell calls
  have been running under the current session's agent.

## What the Options UI actually depends on

Only five `chrome.*` calls are used by the options page, which is why stubbing
is cheap:

- `chrome.storage.local.get` / `.set` — `src/storage.ts` (settings + both API
  keys), `src/log.ts` (decision log)
- `chrome.storage.local.remove` — `src/log.ts` (clear log)
- `chrome.permissions.request` — `src/options/App.tsx` (`handleSaveAll`, for
  non-mock provider host permissions)
- `chrome.runtime.sendMessage` — `src/options/components/TestSection.tsx`
  (Preview a decision, advanced panel only)

Other relevant facts:

- Entry: `src/options/options.html` → `options.ts` → `main.tsx` → `App.tsx`.
- `defaultSettings()` uses the **Jev** provider (real API), so the default page
  renders the Jev state; "Save All Settings" would trigger a permission prompt.
- Advanced panel (`#advanced-toggle`) contains Preview a decision, Decision
  Log, Import/Export.
- Options page is ~1,400 lines total across `App.tsx` + 7 components.
- Popup is a separate page (`popup/popup.html`); Playwright cannot click the
  toolbar icon, but can open the popup HTML as a normal page. Not needed for
  this task.
- Gate overlay (`src/content/gate.ts` + `public/gate.css`) is deferred. When
  needed, it can be tested by loading the real extension and serving local
  fixture HTML at real `https://www.youtube.com/watch?v=...` URLs via
  `page.route()`.
- Main checkout has unrelated in-progress work (`feed.ts`, changed
  `service-worker.ts`, etc.) that is **not** in this worktree. Port it only if
  the UI work depends on it.

## Options considered

Four approaches were evaluated. Two were eliminated for this task:

- **B. Playwright MCP server** — native `browser_*` tools, but requires a
  config edit + **session restart**, needs a manual Chromium launch with the
  extension and a CDP connection, and gives less control over launch flags.
  Not worth it for a UI-only loop.
- **C. Chrome DevTools MCP** — richer debugging (console/network/perf), same
  restart + two-process setup, more surface than needed.
- **D. Vite stub against localhost** — becomes part of Option 1 below.
- **A. Custom Playwright harness** — the driver used by both surviving
  options. A thin CLI (`open/click/fill/scroll/shot/eval`) attached to a
  persistent browser beats driving it through MCP for this workflow: it works
  immediately, keeps state between commands, and screenshots can be read
  directly as images.

The two surviving designs differ only in whether the **real extension** runs.

## Option 1 — Localhost harness with stubbed `chrome.*` (recommended)

Run the Options app on Vite's dev server as a normal web page with a small
fake for the extension APIs.

### Files to add

```
src/dev/chrome-stub.ts      # localStorage-backed storage; permissions.request -> true;
                            # runtime.sendMessage -> canned preview response
src/dev/options-dev.tsx     # imports stub, then renders the real <App />
vite.dev.config.ts          # root: src, dev server (or a dev:ui npm script)
scripts/ui.mjs              # Playwright CLI, persistent browser
```

Production code is untouched.

### Iteration loop

Edit `.tsx`/`.css` → Vite HMR reloads → run `node scripts/ui.mjs shot` → read
the PNG → `click`/`fill`/`scroll` → `shot` again. Roughly **1–2 s** per cycle.
No build, no extension reload, no service worker.

### What is real vs faked

- Real: same React components, same CSS, real layout/viewport, real
  interactions, real routing/reload behavior.
- Faked: the five `chrome.*` calls. `permissions.request` auto-grants, so the
  Save flow is testable without browser-chrome dialogs.
- TestSection returns a canned preview result; only its visuals are verified.

### Seeding

Because storage is localStorage-backed, sample schedules/log entries/API key
state can be preloaded so screenshots show populated states without clicking
through setup.

### Pros

- Fastest loop; no `dist/`, no extension reload, no service worker failures.
- Deterministic state via seeding.
- Small surface; only Playwright launch issues to debug.
- Visible mode is a single flag.

### Cons

- Cannot catch extension-only problems: manifest paths, CSP,
  `chrome-extension://` wiring, service-worker messaging, permission dialogs.
- Preview-a-decision is only visually verified.
- Stub can drift if new `chrome.*` APIs are added (low risk today).

### Effort

~1 hour, mostly `scripts/ui.mjs`.

## Option 2 — Real extension harness

Build `dist/`, load it into Chromium with
`--disable-extensions-except=dist --load-extension=dist` in a persistent
context (new headless mode; bundled headless shell does not support
extensions), discover the extension ID from the service-worker URL, then drive
`chrome-extension://<id>/options/options.html`.

### Files to add

```
scripts/ui.mjs        # same command set; extension launch + ID discovery
scripts/seed.mjs      # or `ui eval` calling chrome.storage.local.set from the page
npm script(s)         # build + reload helper
```

### Iteration loop

Edit → `npm run build` (~2–3 s) → page reload → shot. Roughly **3–5 s** per
cycle. `vite build --watch` trims part of the wait but the page still reloads.

### What is real vs faked

Everything: storage, permissions, messaging, extension URLs, manifest, CSP.
No stubs.

### Pros

- Production truth; catches packaging/manifest/CSP regressions.
- Reusable later for the gate overlay and popup.
- No stub drift.

### Cons

- **Permission prompt friction:** "Save All Settings" with the default Jev
  provider calls `chrome.permissions.request`, which opens browser-chrome UI
  Playwright cannot click. In headless it won't grant, so the flow ends in an
  error toast unless a `mock` provider is seeded or saving is avoided. This is
  a recurring annoyance for purely visual work.
- Service-worker idling, extension ID discovery, headless extension support add
  failure modes unrelated to the UI change.
- Slower feedback; reloads reset flow/state more often.

### Effort

~2–3 hours including debugging.

## Comparison

| | Option 1 (stub) | Option 2 (real extension) |
|---|---|---|
| Iteration | ~1–2 s, HMR | ~3–5 s, rebuild + reload |
| Setup | ~1 h | ~2–3 h |
| Fidelity | UI-exact, extension faked | Full production |
| Save/permission flow | Works, auto-granted | Needs mock provider or workaround |
| Gate overlay later | Needs Option 2 anyway | Ready |
| Failure modes | Few | Several, unrelated to UI |
| Stub maintenance | 5 APIs | None |

## Recommendation

**Option 1 now.** The task is UI changes and the UI touches only five
`chrome.*` calls. The stub is small and the loop is several times faster. The
Playwright CLI, screenshot workflow, and seeding helpers carry over unchanged
if Option 2 is added later.

Guard against drift: before calling a UI change done, do a single real-extension
check (build once, load `dist/`, screenshot). That is an add-on, not the full
harness.

## Implementation plan if Option 1 is chosen

1. `npm install -D playwright`
2. `npx playwright install chromium` (user space; no sudo expected)
3. Add `src/dev/chrome-stub.ts`, `src/dev/options-dev.tsx`,
   `vite.dev.config.ts`.
4. Add `scripts/ui.mjs`:
   - commands: `open`, `goto`, `click <selector>`, `fill <selector> <text>`,
     `scroll <px|selector>`, `shot [path]`, `eval <js>`, `close`
   - `--headed` flag for visible mode
   - screenshots default to `/tmp/opencode/shots/` (readable by the agent)
5. Add `npm run dev:ui` and `npm run ui -- <command>` scripts.
6. Seed a realistic state (Jev provider, example schedule, a few log rows) and
   capture a baseline screenshot of the Options page.
7. Only then start UI changes.

### Notes and gotchas

- For Option 2, use `channel: 'chromium'` / new headless; the headless shell
  cannot load extensions.
- `page.route()` works for content-script fixtures but **not** for fetches made
  by the extension service worker; gate/preview network paths need stubbing or
  the mock provider.
- Keep screenshots in `/tmp/opencode`, not in the repo.
- The `chrome-stub` must be imported before `App` so storage calls resolve.

## Repo/workflow rules in effect (from AGENTS.md)

- Ask before starting feature work in a separate worktree unless one was
  requested; worktree name is `<project>-<feature>-worktree`, branch is
  `<project>-<feature>` (no `-worktree` suffix).
- If work happened in a worktree, **rebase its branch onto local main/master
  before merging or pushing**; resolve conflicts and rerun checks. Never
  force-push without explicit approval.
- **Always ask before `git push`**, even if previously approved.
- Build agent/builder may commit directly; other agents must ask.
- Code changes should be verified with the relevant tests/build/typecheck/lint;
  never claim verification that was not run.
- No secrets in commits. The extension's API keys are user-supplied at runtime;
  do not put real keys in fixtures.

## Conversation timeline (for context)

1. Created a first worktree (`ui-overhaul`), then removed it at the user's
   request; session moved back to the main checkout. Cleaned up an empty
   scaffolding directory afterward.
2. AGENTS.md gained worktree naming rules; created
   `screener-yt-ui-overhaul-worktree` with branch `screener-yt-ui-overhaul` and
   moved the session in. Worktree starts at `master`; main checkout's
   uncommitted work is not present.
3. User asked for a system to edit → view in browser → click/scroll/type →
   iterate. Environment inspected; four approaches compared; user answered the
   scoping questions; two designs narrowed down.
4. Playwright install was declined pending discussion; the follow-up choice
   question was dismissed; server restarted. No implementation yet.

## Next action

Harness is ready; start UI work on `src/options`. Quick start:

```sh
npm run ui -- seed        # realistic settings, API key, decision log
npm run ui -- open        # dev options page (Vite auto-starts)
npm run ui -- click '#advanced-toggle'
npm run ui -- fill '#test-url' 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
npm run ui -- click '#test-run'
npm run ui -- shot        # prints the PNG path under /tmp/opencode/ui-<hash>/shots
npm run ui -- close       # stop the browser and Vite
```

`--headed` on any command switches the daemon to a visible window. Edit a
`.tsx`/`.css` file and take a new shot; Vite reloads automatically (full page
reload, so React state resets — the daemon restores URL and scroll). Commands
are serialized, so overlapping calls are safe; `close` also works while a
command is stuck. The state/log directory is keyed by checkout path
(`/tmp/opencode/ui-<hash>/`), so the main tree and a worktree can run their
own harness at the same time on different ports.

Seed data lives in that directory's persistent Chromium profile, so it
survives `close`; delete `/tmp/opencode/ui-<hash>/` to start clean. The daemon
exits on its own after 30 idle minutes.

Before calling a UI change done, still do the single real-extension check
described under "Recommendation".

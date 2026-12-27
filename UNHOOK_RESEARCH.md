# Unhook source review — DOM manipulation patterns

Research note for the search-results UI rewrite. Findings only; nothing here is
a decided plan. Not committed unless the user asks.

Scope: how Unhook (Chrome Web Store `khncfooichmfjbepaaaebmommgaepoid`, v1.6.9,
March 2026) hides and manipulates YouTube's DOM, and which of its techniques look
relevant to this branch's custom search UI (`src/content/search-ui.ts`).

## Getting the source

Unhook is closed source. Its `LICENSE.txt` is all rights reserved, so the code is
readable but not reusable.

The packaged code is not obfuscated and is small enough to read in one sitting
(~27 KB of HTML/CSS/JS). Three ways to obtain it were tried or checked:

**1. Local install** (Chrome/Brave/Chromium, after installing the extension):

```bash
ls ~/.config/google-chrome/Default/Extensions/khncfooichmfjbepaaaebmommgaepoid/
# -> 1.6.9_0/
```

**2. Download the CRX without installing** (worked at the time of writing:
HTTP 200, 38 KB):

```bash
curl -L -o /tmp/opencode/unhook.crx \
  'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=130.0&acceptformat=crx2,crx3&x=id%3Dkhncfooichmfjbepaaaebmommgaepoid%26uc'
unzip -o /tmp/opencode/unhook.crx -d /tmp/opencode/unhook
```

`unzip` skipped the CRX3 header on its own. If that stops working, the layout is:
bytes 0–3 `Cr24`, bytes 4–7 version, bytes 8–11 header length for CRX3, ZIP
starting at `12 + header length`.

**3. Firefox build** — same code, no CRX wrapper:

```bash
curl -L -o /tmp/opencode/unhook.xpi \
  https://addons.mozilla.org/firefox/downloads/latest/youtube-recommended-videos/latest.xpi
unzip -o /tmp/opencode/unhook.xpi -d /tmp/opencode/unhook-firefox
```

The shipped files are single-line minified, so they were formatted for reading:

```bash
npx -y prettier@3 --write /tmp/opencode/unhook/js/*.js /tmp/opencode/unhook/css/*.css
```

An open-source GPL-3.0 fork, Unhook NG (`github.com/TheArchons/unhookng`), is
easier to browse and diff, but it is a derivative, not the code in the store
listing.

## File map (v1.6.9)

| File | Lines | Role |
| --- | --- | --- |
| `manifest.json` | — | Content script at `document_start`, `css: ["/css/content.css"]`, `all_frames: true`, `unhook-yt.js` in `web_accessible_resources` |
| `js/content.js` | 63 | Reads settings from storage, mirrors every `hide_*` key onto `<html>` as an attribute, injects the page script |
| `js/unhook-yt.js` | 243 | Main-world code: clicks YouTube's autoplay/annotations toggles, strips notification counts from the tab title, rewrites the logo link |
| `css/content.css` | 191 | Every hide rule; no JS hides anything |
| `js/popup.js` | ~120 | Writes settings to storage, sets root attributes in the popup itself |
| `js/background.js` | ~100 | Defaults, icon state, `webRequest` redirects for trending/subscriptions |

The split that matters: the content script only mirrors settings into attributes,
the stylesheet does all hiding, and the injected page script handles only what CSS
cannot express (clicking native toggles, rewriting links, changing text).

## Core technique: state on `<html>`, hiding in CSS

Each feature is a boolean attribute plus a stylesheet rule:

```css
html[hide_shorts="true"] ytd-reel-shelf-renderer,
html[hide_shorts="true"] ytd-rich-item-renderer:has(a[href*="/shorts/"]) {
  display: none !important;
}
```

The stylesheet ships through `content_scripts.css`, so Chrome injects it at
`document_start`, before the page builds. Two properties follow from that:

- **No flicker.** The rule already applies when an element is created. Per-card
  JS always races the first paint.
- **The hide survives re-renders and SPA navigation.** Selector matching is
  re-evaluated automatically, so there is no re-hiding, no map of element
  identities, and no re-attach logic.

Other observed behaviour:

- Live updates are one attribute write. `chrome.storage.onChanged` flips the
  attribute and open tabs update without reload.
- `:has()` does the structural classification — "hide this card because it links
  to a Short", "hide this shelf because it contains one" — without JS traversal.
  It needs Chrome 105+; Screener already requires 112.
- Hiding is `display: none !important`, never `visibility`. `!important` appears
  to be there to beat YouTube's inline `display` styles.

Search-specific rules in `content.css` that touch the same areas as this
branch's goals:

```css
html[hide_search="true"] #primary > .ytd-two-column-search-results-renderer
  ytd-shelf-renderer,
html[hide_search="true"] #primary > .ytd-two-column-search-results-renderer
  ytd-horizontal-card-list-renderer { display: none !important; }

html[hide_shorts="true"] .ytd-search grid-shelf-view-model,
html[hide_shorts="true"] ytd-reel-shelf-renderer,
html[hide_shorts="true"] ytd-rich-shelf-renderer[is-shorts],
html[hide_shorts="true"] ytd-video-renderer:has(a[href*="/shorts/"]) { ... }
```

Whether the current YouTube DOM still matches these selectors was not checked.

## Other patterns observed

**Main-world helper through a script tag.** `content.js` appends
`<script src={chrome.runtime.getURL('js/unhook-yt.js')}>` and lists the file in
`web_accessible_resources`. That is the handoff's "inject a small main-world
helper" step without the `scripting` permission. Limitation: a script tag cannot
return a value, so the injected script communicates back through DOM attributes
or events. For reading `ytcfg` / `INNERTUBE_CONTEXT`, parsing `ytInitialData` or
`ytcfg.set(...)` text from the page looks simpler; a main-world helper would need
an attribute or `CustomEvent` round-trip.

**Feature-scoped observers.** Each `MutationObserver` watches one small element,
guarded by a module-level boolean, and calls `this.disconnect()` once the
condition it waits for is met. There is no single body-wide observer running for
the tab's lifetime.

**Navigation events.** They listen for `yt-page-data-updated`,
`state-navigateend`, and `window load` in addition to running at `document_start`.
The extra events support their click-driven toggles; `yt-navigate-finish` covers
search navigation for this branch.

**Popup as a pure writer.** The popup only writes storage; the content script
only reads it. One direction, no cross-context calls.

## What did not look worth reusing

- Brittle selectors and timing hacks: `setTimeout(1500)` / `2500` around autoplay
  and annotation clicks, class-name dependencies like `.ytd-rich-grid-renderer`
  with no fallback. There are no tests.
- The hide-only architecture. Unhook cannot reorder, filter, or re-render results,
  so none of its code addresses the custom list itself — only suppression of the
  native UI.
- No shadow-DOM isolation (it injects no UI). Nothing to learn there for the
  custom results list.
- The licence. Ideas only.

## Where the technique could apply here (undecided)

`src/content/search-ui.ts` currently hides the native list imperatively:

```ts
const contents = sectionList?.querySelector(':scope > #contents') ?? null;
hiddenContents = contents;
hiddenContentsDisplay = contents.style.display === 'none' ? '' : contents.style.display;
contents.style.display = 'none';
```

`ensureNativeHidden()` then re-pins that one element on every tick, which covers
YouTube replacing the subtree.

A selector plus root attribute would express the same thing without holding a
reference to the element. Rough sketch, not a proposed patch:

```css
/* e.g. public/search-hide.css, added to content_scripts.css if taken forward */
html[screener-search-ui="active"] ytd-section-list-renderer > #contents,
html[screener-search-ui="active"] ytd-two-column-search-results-renderer #primary {
  display: none !important;
}
```

```ts
document.documentElement.toggleAttribute('screener-search-ui', active);
```

Trade-offs as they look from here:

- `hiddenContents`, `hiddenContentsDisplay`, `hideNativeResults()`, and
  `ensureNativeHidden()` would have no equivalent, replaced by one attribute write
  at mount/unmount and a CSS file shipped by the manifest.
- The hide would survive YouTube replacing the section list, because selector
  matching does not depend on element identity.
- No per-tick work would be needed for the hide.
- The attribute can be set only while a schedule is active, so native results
  return as soon as the custom UI unmounts.
- Open question: the second selector above hides the whole `#primary`, while the
  current code hides only `#contents` inside `ytd-section-list-renderer`. The
  narrower target leaves the filter bar alone and keeps the continuation sentinel
  inside a zero-size subtree, which is the behaviour the handoff describes. Which
  target is actually correct depends on the current DOM and was not verified.

Same idea inside the shadow root, with less urgency: a `data-state` attribute per
card plus rules in `public/search-ui.css`, instead of inline styles set from JS.
The shadow root's styles are authoritative, so there is no `!important` conflict;
the gain would be keeping appearance defined in one place rather than spread
through the render path.

## Caveats

- The CRX download endpoint is unofficial and can change; the local-install path
  is the fallback.
- Version reviewed is 1.6.9. Unhook updates rarely, so the techniques are stable
  but the YouTube selectors in it are not authoritative for the current DOM.
- This is a reading exercise, not a dependency. Nothing from Unhook belongs in
  `dist/`.

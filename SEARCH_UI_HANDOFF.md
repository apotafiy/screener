# Search Results UI Handoff

Local handoff document for the search-results UI rewrite. Do not commit unless the
user asks.

## Goal

Replace YouTube's search-results box with a simpler custom results UI instead of
fighting YouTube's per-card rendering lifecycle.

Show only:

- Channels (unfiltered)
- Shorts
- Videos

Do not include shelves such as "Latest from <creator>", "People also search for",
related-search carousels, playlists, ads, or other non-result modules.

## Worktree

- Path: `/home/Work/workspace/screener-yt-search-ui-worktree`
- Branch: `screener-yt-search-ui`
- Base: `c744720` (current committed baseline)
- The worktree is clean except for this handoff file.
- `node_modules` is not installed here. Run `npm ci` before checks.
- This branch intentionally does **not** include the uncommitted audit-log/stats
  work from `screener-yt-audit-log-stats-worktree`.

## Agreed decisions

- Replace YouTube's results only while at least one schedule is active.
- Replace the primary results column only. Keep the right sidebar and YouTube's
  filter bar.
- Channels are display-only and unfiltered.
- Keep the existing search-feed adapter in the main/audit worktree until the new
  UI prototype works. In this prototype branch, disable it to avoid two systems
  managing the same results.
- Pagination is deferred until after the feasibility spike. Manual "Load more"
  is the likely first version because it keeps AI/token use predictable.
- "New results" is not the same as "Load more":
  - Load more = next continuation page for the same query.
  - New since last search = re-run the query and diff seen IDs. This is a
    separate, less reliable feature because YouTube search is ranking-based.
- Do not add detached/`screenId` logging. That was explicitly dropped.
- The custom UI should reuse the existing `ScreenVideo` screening pipeline when
  merged with the audit-log/stats branch.

## Recommended architecture

1. Detect `/results?...search_query=...`.
2. Ask the service worker whether a schedule is active (`ExtensionStatus` has
   `schedules`). Poll every 30–60 seconds; mount/unmount as schedules start/end.
3. Hide `ytd-search` with `display: none` and mount a custom container inside the
   primary results column, preferably in a shadow root to isolate CSS.
4. Fetch search data through YouTube's Innertube search endpoint from the content
   script using the page origin. The service worker cannot do this reliably:
   cross-origin POSTs carry the extension origin and YouTube rejects them.
5. Parse only video, channel, Shorts, and continuation renderers. Ignore shelves,
   playlists, ads, and related searches.
6. Render sections: Channels, Shorts, Videos.
7. Send each video/Short to the existing `ScreenVideo` flow. Show pending
   placeholders, reveal allowed/close-call items, remove confident blocks.
   Keep a `Map<videoId, verdict>` per run so each video is screened once.
8. Paginate using continuation tokens. Start with a manual button; auto-load can
   be added later.
9. On query change or leaving `/results`, tear down the custom UI and restore the
   native results.

## Search data feasibility

This is the make-or-break part. Prototype before building the UI.

The likely request:

```text
POST /youtubei/v1/search
{
  context: {
    client: {
      clientName: "WEB",
      clientVersion: "<from ytcfg or fallback>",
      hl: "en",
      gl: "US"
    }
  },
  query: "<search query>"
}
```

Use the content script and the YouTube page origin. The existing player metadata
fetch proves that page-origin Innertube calls work. Search may additionally need:

- `INNERTUBE_API_KEY`
- `INNERTUBE_CONTEXT`
- `visitorData`
- `X-Goog-Visitor-Id`

Content scripts cannot read `window.ytcfg` directly because they run in an
isolated world. Fallbacks, in order:

1. Try a plausible hardcoded WEB client context, as the player fetch does.
2. Parse `ytcfg.set({...})` from page script text.
3. Inject a small main-world helper if necessary.
4. Parse `ytInitialData` for the first page and use continuation for more.

## Spike steps

Do this before writing UI code:

1. On a `/results` page, send a direct search POST from the content script.
2. Log the status and the top-level renderer types in the response.
3. Extract one video, one channel, and one Shorts item.
4. Take the continuation token and fetch page 2.
5. Repeat after an in-page search navigation, not just a full reload.
6. Read the URL `sp` filter parameter and test passing it as `params`.
7. If direct search fails, parse ytcfg from page scripts and retry.
8. Save redacted JSON fixtures for parser tests.

Search response shapes to look for:

- `videoRenderer`
- `channelRenderer`
- Shorts lockups / reel shelves
- `continuationItemRenderer`
- ignore `shelfRenderer`, `playlistRenderer`, `radioRenderer`,
  `horizontalCardListRenderer`, ads, and related searches

## Rendering details

- Use a shadow root for style isolation.
- Hide native results with `display: none`, not `visibility: hidden`, so YouTube's
  continuation sentinel does not keep loading behind the custom UI.
- Re-mount on `yt-navigate-finish`; a light mutation observer may be needed if
  YouTube replaces the primary column.
- Keep native search bar and filter bar.
- Use semantic links to `/watch`, `/shorts`, and channel URLs.
- Support light/dark mode via CSS media queries or page variables.
- If the search fetch fails, show an error state with a "Show YouTube results"
  fallback that removes the custom container and restores native results.

## Screening integration

The base branch (`c744720`) has `ScreenVideoRequest` with `videoId` and `surface`
only. The uncommitted Stage 4 branch adds `screenRunId` for stats dedupe. When the
UI is merged with that branch, send the run id too.

- Channels: no screening.
- Videos and Shorts: `ScreenVideo` with `surface: EvaluationSource.Search`.
- Pending: skeleton or hidden placeholder.
- Confident block: remove/hide.
- Close call: keep visible, optionally badge it.
- Error: fail open and show the item.
- Dedupe by video id within the run; the service worker also has a run-key
  dedupe in the Stage 4 branch.

## Old feed adapter in this prototype

The base still contains:

- `src/content/feed.ts`
- `public/feed.css`
- `import './feed'` in `src/content/index.ts`
- `feed.css` in `public/manifest.json`

For the prototype, disable the old adapter so both systems do not manage the
results column. Do not delete it permanently here until the new UI works; the main
worktree is keeping it for now.

## Current state of the other worktree

`/home/Work/workspace/screener-yt-audit-log-stats-worktree` contains uncommitted:

- Feed card restoration and side-shelf fixes (`src/content/feed.ts`)
- Stage 3 audit logging
- Stage 4 blocked-only stats
- Thin-cache metadata guard (`src/cache.ts`, `src/cache.test.ts`,
  `src/service-worker.ts`, `src/types.ts`)
- Local `PLAN.md`

Those changes are being reviewed and committed one group at a time. The UI
worktree should not depend on them for the initial prototype.

## Suggested first-session prompt

> Read `SEARCH_UI_HANDOFF.md`. Run `npm ci`. Start with the Innertube search
> feasibility spike only: fetch one search page, log renderer types, extract
> video/channel/Shorts items, then fetch the next continuation. Do not build the
> UI until the spike works.

## Open questions for the user

- Should the first UI version have a manual "Load more" button only?
- Should YouTube's filter bar be honored via the `sp` parameter, or hidden for
  the first version?
- Vanilla DOM or React inside the content shadow root? Vanilla keeps the content
  bundle small; React is more consistent with the Options/popup code.
- What empty state should appear when every loaded video is blocked?

# Counterspace Typography Timeline

Interactive, horizontally scrolling timeline of typography history (15,000 BCE → 2026 CE),
built for Counterspace. Live at **https://timeline.counterspace.us**.

This repo is the **API**. The whole system is three pieces:

| Piece | Where the code lives | Deploys to |
|---|---|---|
| API (this repo) — Node/Express + Turso | `counterspace27/typography-timeline-api` | Vercel → `typography-timeline-api.vercel.app` (auto on push to `main`) |
| Public timeline — `frontend/index.html` + `frontend/timeline.css` | `frontend/` in this repo | GitHub Action `deploy-frontend.yml` → SFTP to DreamHost `timeline.counterspace.us/` on push to `main` touching `frontend/` (not deployed by Vercel) |
| Standalone React admin (Vite) — the only admin UI | `counterspace27/-typography-timeline-admin` | Vercel, behind Basic Auth (`middleware.js`) |

`frontend/` is the source of truth for the timeline. When `timeline.css` changes, bump the
`?v=` on its `<link>` in `index.html`, or browsers keep the cached old stylesheet. Merging a frontend change to `main`
uploads it to DreamHost automatically (`.github/workflows/deploy-frontend.yml`, needs the
`DREAMHOST_*` repo secrets, see DEPLOY.md). After a merge, check the Actions run went green
instead of asking the user to upload by hand. Vercel's `vercel.json` only builds `api/index.js`,
so `frontend/` doesn't affect the API deploy.

## API

- Entry: `api/index.js` (Vercel serverless) imports `src/server.js` (Express app).
- DB: Turso / libSQL via `@libsql/client`. DB `typography-timeline`, account `counterspace27`.
- Local: `npm install && npm run dev` (needs `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` in env).
- `README.md` is **stale** (still describes Prisma/local SQLite). `DEPLOY.md` is closer to reality.

Vercel env vars (values live in Vercel, never commit them):
`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ALLOWED_ORIGIN`, `SEED_SECRET`, `WRITE_API_KEY`.

Writes (POST/PATCH/DELETE) require an `x-api-key` header equal to `WRITE_API_KEY`;
if that env var is unset, writes stay open and a warning is logged. `/api/seed` is refused
unless `SEED_SECRET` is set and sent as `x-seed-secret`.

### Endpoints

```
GET/POST           /api/typography      GET/PATCH/DELETE /api/typography/:id
GET/POST           /api/historical      GET/PATCH/DELETE /api/historical/:id
GET/POST           /api/movements       GET/PATCH/DELETE /api/movements/:id
GET  /api/typography/:id/related         — linked events, both directions
GET/POST           /api/links           DELETE /api/links/:id   (EventLink)
GET  /api/search?q=term   — searches all three types
GET  /api/export          — timeline-ready JSON
POST /api/seed            — requires x-seed-secret header
GET  /api/health
```
List endpoints accept `?q=`, `?sort=`, `?order=asc|desc`; `/api/typography` also `?category=`, `?script=`.

CORS allows: localhost:5173/3000, `*.vercel.app`, `*.dreamhost.com`, `*.counterspace.us`,
`counterspace.us`, `timeline.counterspace.us`, plus `ALLOWED_ORIGIN`.

### Schema

```sql
TypographyEvent(id, year INTEGER /* negative = BCE */, dateLabel, name,
  description /* empty = text-only label, no card */, imageUrl,
  position /* top|upper|middle|lower|bottom */,
  fontName /* exact Google Fonts family, e.g. "EB Garamond" */,
  category /* writing system|tool & technology|typeface|designer|foundry & business|standard & format|publication */,
  script, region, designer, sources /* JSON [{title,url}], returned as an array */,
  slug /* unique deep-link id, auto from name */, specimenText, fontIsProxy /* 0|1 */, imageCredit,
  createdAt, updatedAt)
HistoricalEvent(id, year, dateLabel, name, createdAt, updatedAt)
ArtMovement(id, startYear, endYear, datesLabel, name, description, row /* unused by the timeline since it went to one row */, createdAt, updatedAt)
EventLink(id, fromId, toId, kind /* related|influenced|revival_of|successor_of|same_designer */, createdAt)
```
Schema changes: add a file under `migrations/`, and make them additive. `ensureSchema()` in
`server.js` adds missing columns/tables on cold start (and backfills slugs), so a deploy migrates Turso.

## Frontend (`frontend/`)

Plain HTML/CSS/JS, no build step. All JS is inline in `index.html`. Fonts: Bebas Neue,
DM Mono, Crimson Pro (Google Fonts). Google Analytics `G-1TVQ0T42R7` via a `track()` helper.
Data loads from the API on page load (`loadFromAPI()`), mapping API fields to short names
(`description→desc`, `imageUrl→img`, `position→pos`, `startYear→start`, `endYear→end`).

Layout top→bottom: header (title, minimap, search) · era nav bar (fades when idle) ·
art-movement line (1 row; each drawn until the next starts) · event rows above the ruler · ruler with date labels · event
rows below · historical pills (2 rows) fixed to bottom.

Constants: `YEAR_START=-15000`, `YEAR_END=2030`, `RULER_H=24`, `BUFFER=600` (px at each end).
`HEADER_H`, `ERA_BAR_H`, `HIST_H` are read by `readLayout()` from the CSS variables
`--header-h`, `--era-h`, `--timeline-h` (desktop 96/32/64), so media queries in
`timeline.css` drive them. `#tl-wrap` starts below the era bar.
Rows per side are computed by `calcGlobalRowCount()` (3–8) from the densest scale zone;
same-year events are spread horizontally; `position` maps to a preferred row/side.

Variable-density scale (px/year):
```
-15000→-3000 0.06 | -3000→1000 0.8 | 1000→1400 0.6 | 1400→1500 10 | 1500→1700 16
1700→1800 24 | 1800→1850 40 | 1850→1900 60 | 1900→1910 80 | 1910→1960 100
1960→1975 100 | 1975→1990 140 | 1990→2010 160 | 2010→2030 130
```

Behaviour:
- Event with description → dark card, thumbnail (text-only card if no image), connector, ruler dot, popup on click.
  No description → grey text label, not clickable.
- `fontName` set → popup shows Google Fonts specimen (21/24px) + Google Fonts & Adobe Fonts links.
- Custom orange ring cursor (`cursor: none`); distance from screen centre drives scroll speed, dead zone in middle.
- Search: button or `/`, searches all three types, orange highlight, click scrolls to event.
- Minimap: white viewport box (8% fill), click/drag to navigate. Each event is a 3px square
  stacked in its column: orange = has a description (opens a popup), grey = label only (incl. historical).
- Era nav: buttons jump to era start years; active era highlights as you scroll.
- Deep links: opening a popup sets `#slug-of-event-name`; `resolveHash()` jumps + opens on load.
- Sharing: round share icon beside the popup close button copies (or native-shares on phones) `/e/<slug>/`. Those pages,
  `/events/` (crawlable list) and `sitemap.xml` are generated by `scripts/build-share-pages.mjs`
  in the deploy workflow (also runs daily) and are git-ignored. `og-image.png` is rendered from
  `scripts/share/og-image.html` via `scripts/share/render-og-image.mjs`. Page-level OG/Twitter
  tags and JSON-LD live in the `<head>` of `index.html`.
- Vertical mouse wheel is disabled on the timeline; popup/search panels still scroll, and a
  sideways trackpad swipe pans. `Esc` closes popup/search/tooltip.
- Touch: one-finger swipe pans with momentum (`drag`/`inertia`); `body.touch-mode` hides
  the custom cursor and turns off cursor-position scrolling. Minimap uses pointer events.
- Responsive: ≤700px wide → two-row header, scrollable era bar, compact cards, popup as a
  bottom sheet (`#popup.sheet`), search at the top. ≤560px tall (landscape phones) → no era
  bar, no art-movement bands, text-only cards. Card sizes in `buildTypoEvents()` must match
  the `.t-card` CSS for each breakpoint.
- Keyboard: ←/→ move between event cards (and between popups when one is open),
  Shift+←/→ or PageUp/PageDown a screen, Home/End, Enter/Space opens. Cards and art
  movements are focusable `role="button"`; popup/search are dialogs that return focus;
  `announce()` writes to the `#sr-status` live region.

## Roadmap

- Fill `fontName` for key events (EB Garamond, Futura, Gill Sans…); add images; richer descriptions
- Static JSON export/publish step to remove API latency
- Done: era quick-nav, current-era indicator, deep links, analytics, mobile/touch, keyboard nav

## Known issues

- Write endpoints are only protected once `WRITE_API_KEY` is set in Vercel and the admin
  sends it as `x-api-key`; until then anyone can edit or delete data with curl.
- Admin credentials are hard-coded in the public admin repo's `middleware.js`. Both repos are public.
- `timeline.css` still contains unused styles for the old built-in admin panel and login
  modal (`#admin-panel`, `#adm-*`, `#login-*`, `#admin-btn`); `index.html` no longer has them.
- `--orange-bg` is referenced in CSS but never defined.
- API text is escaped with `esc()` before any `innerHTML` in `frontend/index.html`;
  keep using `esc()` / `safeUrl()` (or `textContent`) for any new markup built from data.

## Workflow

- Commit to a branch and open a PR; merging to `main` redeploys Vercel.
- Never commit secrets; this repo is public.

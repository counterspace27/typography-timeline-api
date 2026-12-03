# Counterspace Typography Timeline

Interactive, horizontally scrolling timeline of typography history (15,000 BCE → 2026 CE),
built for Counterspace. Live at **https://timeline.counterspace.us**.

This repo is the **API**. The whole system is three pieces:

| Piece | Where the code lives | Deploys to |
|---|---|---|
| API (this repo) — Node/Express + Turso | `counterspace27/typography-timeline-api` | Vercel → `typography-timeline-api.vercel.app` (auto on push to `main`) |
| Public timeline — single `index.html` + `timeline.css`, includes a built-in admin panel | **Not in git yet** (only on DreamHost) | DreamHost file manager → `timeline.counterspace.us/` |
| Standalone React admin (Vite) | `counterspace27/-typography-timeline-admin` | Vercel, behind Basic Auth (`middleware.js`) |

If you need to change the timeline frontend, ask the user for the current `index.html` /
`timeline.css` — don't reconstruct them.

## API

- Entry: `api/index.js` (Vercel serverless) imports `src/server.js` (Express app).
- DB: Turso / libSQL via `@libsql/client`. DB `typography-timeline`, account `counterspace27`.
- Local: `npm install && npm run dev` (needs `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` in env).
- `README.md` is **stale** (still describes Prisma/local SQLite). `DEPLOY.md` is closer to reality.

Vercel env vars (values live in Vercel, never commit them):
`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ALLOWED_ORIGIN`, `SEED_SECRET`.

### Endpoints

```
GET/POST           /api/typography      GET/PATCH/DELETE /api/typography/:id
GET/POST           /api/historical      GET/PATCH/DELETE /api/historical/:id
GET/POST           /api/movements       GET/PATCH/DELETE /api/movements/:id
GET  /api/search?q=term   — searches all three types
GET  /api/export          — timeline-ready JSON
POST /api/seed            — requires x-seed-secret header
GET  /api/health
```
List endpoints accept `?q=`, `?sort=`, `?order=asc|desc`.

CORS allows: localhost:5173/3000, `*.vercel.app`, `*.dreamhost.com`, `*.counterspace.us`,
`counterspace.us`, `timeline.counterspace.us`, plus `ALLOWED_ORIGIN`.

### Schema

```sql
TypographyEvent(id, year INTEGER /* negative = BCE */, dateLabel, name,
  description /* empty = text-only label, no card */, imageUrl,
  position /* top|upper|middle|lower|bottom */,
  fontName /* exact Google Fonts family, e.g. "EB Garamond" */, createdAt, updatedAt)
HistoricalEvent(id, year, dateLabel, name, createdAt, updatedAt)
ArtMovement(id, startYear, endYear, datesLabel, name, description, createdAt, updatedAt)
```
Schema changes: run the migration in the Turso SQL console, then update `server.js`.

## Frontend reference (index.html, on DreamHost)

Layout top→bottom: header (title, minimap, search, admin) · art-movement bands (~3 rows) ·
5 event rows above the ruler · ruler with date labels · 5 event rows below · historical pills
fixed to bottom.

Constants: `YEAR_START=-15000`, `YEAR_END=2030`, `HEADER_H=96`, `RULER_H=48`, `HIST_H=72`,
`BUFFER=600` (px at each end).

Variable-density scale (px/year):
```
-15000→-3000 0.06 | -3000→1000 0.8 | 1000→1400 0.6 | 1400→1500 10 | 1500→1700 16
1700→1800 24 | 1800→1850 40 | 1850→1900 60 | 1900→1910 80 | 1910→1960 100
1960→1975 100 | 1975→1990 140 | 1990→2010 160 | 2010→2030 130
```

Behaviour:
- Event with description → dark card, thumbnail, connector, ruler dot, popup on click.
  No description → grey text label, not clickable.
- `fontName` set → popup shows Google Fonts specimen (21/24px) + Google Fonts & Adobe Fonts links.
- Custom orange ring cursor (`cursor: none`); distance from screen centre drives scroll speed, dead zone in middle.
- Search: button or `/`, searches all three types, orange highlight, click scrolls to event.
- Minimap: white viewport box (8% fill), click/drag to navigate, orange dots = typography events.
- Built-in admin: login-gated (SHA-256 hash in `ADMIN_HASH`), full-screen two-panel, tabs
  Typography / Historical / Art Movements; saves via PATCH/POST.

## Roadmap

- Era quick-nav buttons; current-era indicator in header
- Shareable deep links (`#gutenberg`); keyboard arrow navigation between events
- Fill `fontName` for key events (EB Garamond, Futura, Gill Sans…); add images; richer descriptions
- Static JSON export/publish step to remove API latency
- Get `index.html` + `timeline.css` into git

## Known issues

- Write endpoints (POST/PATCH/DELETE) have **no authentication** — CORS doesn't stop
  non-browser clients. Anyone can edit or delete data with curl.
- Admin credentials are hard-coded in the public admin repo's `middleware.js` and the
  frontend's client-side hash. Both repos are public.

## Workflow

- Commit to a branch and open a PR; merging to `main` redeploys Vercel.
- Never commit secrets; this repo is public.

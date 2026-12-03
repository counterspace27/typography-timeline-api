import express from 'express'
import cors from 'cors'
import { createClient } from '@libsql/client'
import { timingSafeEqual } from 'node:crypto'

const app = express()
const PORT = process.env.PORT || 3001

// ── Database ─────────────────────────────────────────────────────────
const db = createClient({
  url:       process.env.TURSO_DATABASE_URL || 'file:./timeline.db',
  authToken: process.env.TURSO_AUTH_TOKEN,
})

async function initDb() {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS TypographyEvent (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      year        INTEGER NOT NULL,
      dateLabel   TEXT NOT NULL DEFAULT '',
      name        TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      imageUrl    TEXT NOT NULL DEFAULT '',
      position    TEXT NOT NULL DEFAULT 'top',
      fontName    TEXT NOT NULL DEFAULT '',
      createdAt   TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt   TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS HistoricalEvent (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      year      INTEGER NOT NULL,
      dateLabel TEXT NOT NULL DEFAULT '',
      name      TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ArtMovement (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      startYear   INTEGER NOT NULL,
      endYear     INTEGER NOT NULL,
      datesLabel  TEXT NOT NULL DEFAULT '',
      name        TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      createdAt   TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt   TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)
}

// Additive columns from migrations/001_content_fields.sql, applied if missing
const TYPO_EXTRA_COLUMNS = {
  category:     "TEXT NOT NULL DEFAULT ''",
  script:       "TEXT NOT NULL DEFAULT ''",
  region:       "TEXT NOT NULL DEFAULT ''",
  designer:     "TEXT NOT NULL DEFAULT ''",
  sources:      "TEXT NOT NULL DEFAULT '[]'",
  slug:         "TEXT NOT NULL DEFAULT ''",
  specimenText: "TEXT NOT NULL DEFAULT ''",
  fontIsProxy:  'INTEGER NOT NULL DEFAULT 0',
  imageCredit:  "TEXT NOT NULL DEFAULT ''",
}

async function addMissingColumns(table, columns) {
  const info = await db.execute(`PRAGMA table_info(${table})`)
  const have = new Set(info.rows.map(r => r.name))
  for (const [col, def] of Object.entries(columns)) {
    if (!have.has(col)) await db.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`)
  }
}

async function ensureSchema() {
  await addMissingColumns('TypographyEvent', TYPO_EXTRA_COLUMNS)
  await addMissingColumns('ArtMovement', { row: 'INTEGER' })
  await db.execute(`
    CREATE TABLE IF NOT EXISTS EventLink (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      fromId    INTEGER NOT NULL REFERENCES TypographyEvent(id) ON DELETE CASCADE,
      toId      INTEGER NOT NULL REFERENCES TypographyEvent(id) ON DELETE CASCADE,
      kind      TEXT    NOT NULL DEFAULT 'related',
      createdAt TEXT    NOT NULL DEFAULT (datetime('now')),
      UNIQUE (fromId, toId, kind)
    )`)
  // Backfill slugs for rows that don't have one yet
  const missing = await db.execute("SELECT id, year, name FROM TypographyEvent WHERE slug = '' ORDER BY year, id")
  for (const row of missing.rows) {
    await db.execute({ sql: 'UPDATE TypographyEvent SET slug = ? WHERE id = ?',
      args: [await uniqueSlug(row.name, row.year, row.id), row.id] })
  }
  await db.execute("CREATE UNIQUE INDEX IF NOT EXISTS TypographyEvent_slug ON TypographyEvent(slug) WHERE slug <> ''")
}

// Every request waits for the schema to be ready (once per cold start)
const ready = initDb().then(ensureSchema).catch(e => console.error('DB init error:', e.message))

// ── CORS ─────────────────────────────────────────────────────────────
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  /\.vercel\.app$/,
  /\.dreamhost\.com$/,
  /\.counterspace\.us$/,
  'https://counterspace.us',
  'https://timeline.counterspace.us',
  process.env.ALLOWED_ORIGIN,
].filter(Boolean)

app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true)
    const ok = allowedOrigins.some(o =>
      typeof o === 'string' ? o === origin : o.test(origin)
    )
    cb(ok ? null : new Error('Not allowed by CORS'), ok)
  },
  credentials: true,
}))
app.use(express.json())
app.use(async (req, res, next) => { await ready; next() })

// ── Write auth ───────────────────────────────────────────────────────
// POST/PATCH/DELETE need an `x-api-key` header matching WRITE_API_KEY.
// If WRITE_API_KEY isn't set yet, writes stay open (with a warning) so the
// admin keeps working until the key is configured in Vercel and the admin.
function keyMatches(given, expected) {
  if (typeof given !== 'string' || !expected) return false
  const a = Buffer.from(given), b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

let warnedOpenWrites = false
function requireWriteKey(req, res, next) {
  const expected = process.env.WRITE_API_KEY
  if (!expected) {
    if (!warnedOpenWrites) {
      console.warn('WRITE_API_KEY is not set: write endpoints are open to anyone')
      warnedOpenWrites = true
    }
    return next()
  }
  if (keyMatches(req.get('x-api-key'), expected)) return next()
  res.status(401).json({ error: 'Unauthorized' })
}

app.use('/api', (req, res, next) =>
  ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && req.path !== '/seed'
    ? requireWriteKey(req, res, next)
    : next()
)

// ── Helpers ───────────────────────────────────────────────────────────
function fmtY(y) { return y <= 0 ? `${Math.abs(y)} BCE` : `${y} CE` }

// Same rules as slugify() in frontend/index.html, so existing #deep-links keep working
function slugify(name) {
  return String(name).toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

async function uniqueSlug(name, year, exceptId = 0) {
  const base = slugify(name) || `event-${year}`
  for (let n = 0; n < 50; n++) {
    const candidate = n === 0 ? base : n === 1 ? `${base}-${Math.abs(year)}` : `${base}-${n}`
    const hit = await db.execute({ sql: 'SELECT id FROM TypographyEvent WHERE slug = ? AND id <> ?', args: [candidate, exceptId] })
    if (!hit.rows.length) return candidate
  }
  return `${base}-${Date.now()}`
}

const CATEGORIES = ['writing system', 'tool & technology', 'typeface', 'designer',
  'foundry & business', 'standard & format', 'publication']
const LINK_KINDS = ['related', 'influenced', 'revival_of', 'successor_of', 'same_designer']

// sources: accept an array of {title,url} (or a JSON string of one); keep only http(s) urls
function normSources(v) {
  if (typeof v === 'string') { try { v = JSON.parse(v || '[]') } catch { v = [] } }
  if (!Array.isArray(v)) v = []
  return JSON.stringify(v
    .filter(x => x && /^https?:\/\//i.test(String(x.url || '')))
    .map(x => ({ title: String(x.title || x.url).slice(0, 200), url: String(x.url) })))
}

// API shape for a typography row: sources as an array, fontIsProxy as a boolean
function typoOut(row) {
  let sources = []
  try { sources = JSON.parse(row.sources || '[]') } catch {}
  return { ...row, sources, fontIsProxy: !!row.fontIsProxy }
}

const TYPO_FIELDS = ['year', 'dateLabel', 'name', 'description', 'imageUrl', 'position', 'fontName',
  'category', 'script', 'region', 'designer', 'sources', 'slug', 'specimenText', 'fontIsProxy', 'imageCredit']

function typoValue(field, v) {
  if (field === 'year') return Number(v)
  if (field === 'sources') return normSources(v)
  if (field === 'fontIsProxy') return v ? 1 : 0
  return v == null ? '' : String(v)
}

function validateTypo(body) {
  if ('category' in body && body.category && !CATEGORIES.includes(body.category))
    return `category must be one of: ${CATEGORIES.join(', ')}`
  return null
}

function applySearch(rows, q) {
  if (!q) return rows
  const term = q.toLowerCase()
  return rows.filter(r => {
    const fields = [r.name, r.dateLabel, r.datesLabel, r.description,
      r.designer, r.category, r.script, r.region,
      String(r.year ?? ''), String(r.startYear ?? ''), String(r.endYear ?? '')]
    return fields.filter(Boolean).some(f => f.toLowerCase().includes(term))
  })
}

function sortRows(rows, sort, order) {
  return [...rows].sort((a, b) => {
    const av = a[sort] ?? 0
    const bv = b[sort] ?? 0
    const cmp = typeof av === 'string' ? av.localeCompare(bv) : av - bv
    return order === 'desc' ? -cmp : cmp
  })
}

// ── TYPOGRAPHY EVENTS ─────────────────────────────────────────────────

app.get('/api/typography', async (req, res) => {
  try {
    const { q, sort = 'year', order = 'asc', category, script } = req.query
    const result = await db.execute('SELECT * FROM TypographyEvent')
    let rows = result.rows
    if (category) rows = rows.filter(r => r.category === category)
    if (script)   rows = rows.filter(r => r.script === script)
    if (q) rows = applySearch(rows, q)
    rows = sortRows(rows, sort, order).map(typoOut)
    res.json({ data: rows, total: rows.length })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/api/typography/:id', async (req, res) => {
  try {
    const result = await db.execute({ sql: 'SELECT * FROM TypographyEvent WHERE id = ?', args: [req.params.id] })
    if (!result.rows.length) return res.status(404).json({ error: 'Not found' })
    res.json(typoOut(result.rows[0]))
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/api/typography', async (req, res) => {
  try {
    const b = req.body
    if (b.year == null || b.year === '' || !b.name) return res.status(400).json({ error: 'year and name required' })
    const bad = validateTypo(b)
    if (bad) return res.status(400).json({ error: bad })
    const row = {
      ...Object.fromEntries(TYPO_FIELDS.filter(f => f in b).map(f => [f, typoValue(f, b[f])])),
      dateLabel: b.dateLabel || fmtY(Number(b.year)),
      position:  b.position || 'top',
    }
    row.slug = await uniqueSlug(b.slug || b.name, row.year)
    const cols = Object.keys(row)
    const result = await db.execute({
      sql: `INSERT INTO TypographyEvent (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) RETURNING *`,
      args: cols.map(c => row[c])
    })
    res.status(201).json(typoOut(result.rows[0]))
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.patch('/api/typography/:id', async (req, res) => {
  try {
    const fields = Object.keys(req.body).filter(k => TYPO_FIELDS.includes(k))
    if (!fields.length) return res.status(400).json({ error: 'No valid fields' })
    const bad = validateTypo(req.body)
    if (bad) return res.status(400).json({ error: bad })
    const values = fields.map(f => typoValue(f, req.body[f]))
    const si = fields.indexOf('slug')
    if (si !== -1) values[si] = await uniqueSlug(values[si], 0, Number(req.params.id))
    const sets = fields.map(f => `${f} = ?`).join(', ')
    const result = await db.execute({
      sql: `UPDATE TypographyEvent SET ${sets}, updatedAt = datetime('now') WHERE id = ? RETURNING *`,
      args: [...values, req.params.id]
    })
    if (!result.rows.length) return res.status(404).json({ error: 'Not found' })
    res.json(typoOut(result.rows[0]))
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.delete('/api/typography/:id', async (req, res) => {
  try {
    await db.execute({ sql: 'DELETE FROM EventLink WHERE fromId = ? OR toId = ?', args: [req.params.id, req.params.id] })
    await db.execute({ sql: 'DELETE FROM TypographyEvent WHERE id = ?', args: [req.params.id] })
    res.json({ deleted: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// Related events, in both directions
app.get('/api/typography/:id/related', async (req, res) => {
  try {
    const result = await db.execute({
      sql: `SELECT l.id AS linkId, l.kind, CASE WHEN l.fromId = ? THEN 'out' ELSE 'in' END AS direction, t.*
            FROM EventLink l
            JOIN TypographyEvent t ON t.id = CASE WHEN l.fromId = ? THEN l.toId ELSE l.fromId END
            WHERE l.fromId = ? OR l.toId = ?
            ORDER BY t.year`,
      args: Array(4).fill(req.params.id)
    })
    res.json({ data: result.rows.map(typoOut), total: result.rows.length })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ── EVENT LINKS ───────────────────────────────────────────────────────

app.get('/api/links', async (_, res) => {
  try {
    const result = await db.execute('SELECT * FROM EventLink ORDER BY id')
    res.json({ data: result.rows, total: result.rows.length })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/api/links', async (req, res) => {
  try {
    const fromId = Number(req.body.fromId), toId = Number(req.body.toId)
    const kind = req.body.kind || 'related'
    if (!fromId || !toId || fromId === toId) return res.status(400).json({ error: 'fromId and toId (different) required' })
    if (!LINK_KINDS.includes(kind)) return res.status(400).json({ error: `kind must be one of: ${LINK_KINDS.join(', ')}` })
    const both = await db.execute({ sql: 'SELECT COUNT(*) AS n FROM TypographyEvent WHERE id IN (?, ?)', args: [fromId, toId] })
    if (Number(both.rows[0].n) !== 2) return res.status(404).json({ error: 'Event not found' })
    const result = await db.execute({
      sql: 'INSERT OR IGNORE INTO EventLink (fromId, toId, kind) VALUES (?, ?, ?) RETURNING *',
      args: [fromId, toId, kind]
    })
    if (!result.rows.length) return res.status(409).json({ error: 'Link already exists' })
    res.status(201).json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.delete('/api/links/:id', async (req, res) => {
  try {
    await db.execute({ sql: 'DELETE FROM EventLink WHERE id = ?', args: [req.params.id] })
    res.json({ deleted: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ── HISTORICAL EVENTS ─────────────────────────────────────────────────

app.get('/api/historical', async (req, res) => {
  try {
    const { q, sort = 'year', order = 'asc' } = req.query
    const result = await db.execute('SELECT * FROM HistoricalEvent')
    let rows = result.rows
    if (q) rows = applySearch(rows, q)
    rows = sortRows(rows, sort, order)
    res.json({ data: rows, total: rows.length })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/api/historical/:id', async (req, res) => {
  try {
    const result = await db.execute({ sql: 'SELECT * FROM HistoricalEvent WHERE id = ?', args: [req.params.id] })
    if (!result.rows.length) return res.status(404).json({ error: 'Not found' })
    res.json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/api/historical', async (req, res) => {
  try {
    const { year, dateLabel, name } = req.body
    if (!year || !name) return res.status(400).json({ error: 'year and name required' })
    const result = await db.execute({
      sql: 'INSERT INTO HistoricalEvent (year, dateLabel, name) VALUES (?, ?, ?) RETURNING *',
      args: [Number(year), dateLabel || fmtY(Number(year)), name]
    })
    res.status(201).json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.patch('/api/historical/:id', async (req, res) => {
  try {
    const allowed = ['year', 'dateLabel', 'name']
    const fields = Object.keys(req.body).filter(k => allowed.includes(k))
    if (!fields.length) return res.status(400).json({ error: 'No valid fields' })
    const sets = fields.map(f => `${f} = ?`).join(', ')
    const args = [...fields.map(f => f === 'year' ? Number(req.body[f]) : req.body[f]), req.params.id]
    const result = await db.execute({
      sql: `UPDATE HistoricalEvent SET ${sets}, updatedAt = datetime('now') WHERE id = ? RETURNING *`,
      args
    })
    if (!result.rows.length) return res.status(404).json({ error: 'Not found' })
    res.json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.delete('/api/historical/:id', async (req, res) => {
  try {
    await db.execute({ sql: 'DELETE FROM HistoricalEvent WHERE id = ?', args: [req.params.id] })
    res.json({ deleted: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ── ART MOVEMENTS ─────────────────────────────────────────────────────

app.get('/api/movements', async (req, res) => {
  try {
    const { q, sort = 'startYear', order = 'asc' } = req.query
    const result = await db.execute('SELECT * FROM ArtMovement')
    let rows = result.rows
    if (q) rows = applySearch(rows, q)
    rows = sortRows(rows, sort, order)
    res.json({ data: rows, total: rows.length })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/api/movements/:id', async (req, res) => {
  try {
    const result = await db.execute({ sql: 'SELECT * FROM ArtMovement WHERE id = ?', args: [req.params.id] })
    if (!result.rows.length) return res.status(404).json({ error: 'Not found' })
    res.json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/api/movements', async (req, res) => {
  try {
    const { startYear, endYear, datesLabel, name, description, row } = req.body
    if (!startYear || !endYear || !name) return res.status(400).json({ error: 'startYear, endYear, name required' })
    const result = await db.execute({
      sql: `INSERT INTO ArtMovement (startYear, endYear, datesLabel, name, description, row)
            VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
      args: [Number(startYear), Number(endYear), datesLabel || `${fmtY(Number(startYear))}–${fmtY(Number(endYear))}`, name, description || '',
        row === '' || row == null ? null : Number(row)]
    })
    res.status(201).json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.patch('/api/movements/:id', async (req, res) => {
  try {
    const allowed = ['startYear', 'endYear', 'datesLabel', 'name', 'description', 'row']
    const fields = Object.keys(req.body).filter(k => allowed.includes(k))
    if (!fields.length) return res.status(400).json({ error: 'No valid fields' })
    const numFields = ['startYear', 'endYear']
    const val = (f, v) => f === 'row' ? (v === '' || v == null ? null : Number(v)) : numFields.includes(f) ? Number(v) : v
    const sets = fields.map(f => `${f} = ?`).join(', ')
    const args = [...fields.map(f => val(f, req.body[f])), req.params.id]
    const result = await db.execute({
      sql: `UPDATE ArtMovement SET ${sets}, updatedAt = datetime('now') WHERE id = ? RETURNING *`,
      args
    })
    if (!result.rows.length) return res.status(404).json({ error: 'Not found' })
    res.json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.delete('/api/movements/:id', async (req, res) => {
  try {
    await db.execute({ sql: 'DELETE FROM ArtMovement WHERE id = ?', args: [req.params.id] })
    res.json({ deleted: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ── GLOBAL SEARCH ─────────────────────────────────────────────────────

app.get('/api/search', async (req, res) => {
  try {
    const { q } = req.query
    if (!q) return res.json({ typography: [], historical: [], movements: [] })
    const [t, h, a] = await Promise.all([
      db.execute('SELECT * FROM TypographyEvent'),
      db.execute('SELECT * FROM HistoricalEvent'),
      db.execute('SELECT * FROM ArtMovement'),
    ])
    res.json({
      typography: applySearch(t.rows, q).map(typoOut),
      historical:  applySearch(h.rows, q),
      movements:   applySearch(a.rows, q),
    })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ── EXPORT ────────────────────────────────────────────────────────────

app.get('/api/export', async (req, res) => {
  try {
    const [t, h, a, l] = await Promise.all([
      db.execute('SELECT * FROM TypographyEvent ORDER BY year ASC'),
      db.execute('SELECT * FROM HistoricalEvent ORDER BY year ASC'),
      db.execute('SELECT * FROM ArtMovement ORDER BY startYear ASC'),
      db.execute('SELECT fromId, toId, kind FROM EventLink ORDER BY id'),
    ])
    const payload = {
      exportedAt: new Date().toISOString(),
      typoEvents:   t.rows.map(typoOut).map(e => ({ id: e.id, slug: e.slug, year: e.year, dateLabel: e.dateLabel, name: e.name,
        desc: e.description, img: e.imageUrl, imgCredit: e.imageCredit, pos: e.position, fontName: e.fontName,
        fontIsProxy: e.fontIsProxy, specimenText: e.specimenText, category: e.category, script: e.script,
        region: e.region, designer: e.designer, sources: e.sources })),
      links:        l.rows,
      histEvents:   h.rows.map(e => ({ year: e.year, dateLabel: e.dateLabel, name: e.name })),
      artMovements: a.rows.map(m => ({ start: m.startYear, end: m.endYear, datesLabel: m.datesLabel, name: m.name, desc: m.description, row: m.row })),
    }
    res.setHeader('Content-Disposition', 'attachment; filename="timeline-data.json"')
    res.json(payload)
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ── SEED (POST /api/seed — run once to populate Turso) ───────────────

app.post('/api/seed', async (req, res) => {
  // Seeding wipes every table, so it is refused unless SEED_SECRET is set and matches
  if (!keyMatches(req.get('x-seed-secret'), process.env.SEED_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  try {
    const { seedDatabase } = await import('./seed-data.js')
    await db.execute('DELETE FROM EventLink')
    const counts = await seedDatabase(db)
    await ensureSchema() // backfill slugs for the seeded rows
    res.json({ seeded: true, ...counts })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// ── HEALTH ────────────────────────────────────────────────────────────

app.get('/api/health', async (_, res) => {
  try {
    await db.execute('SELECT 1')
    res.json({ status: 'ok', db: 'connected', timestamp: new Date().toISOString() })
  } catch (e) {
    res.status(500).json({ status: 'error', db: e.message })
  }
})

// ── START ─────────────────────────────────────────────────────────────

app.listen(PORT, () => console.log(`Timeline API on http://localhost:${PORT}`))

export default app
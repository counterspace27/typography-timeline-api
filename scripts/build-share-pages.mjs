#!/usr/bin/env node
// Builds the static, crawlable side of the timeline into frontend/ at deploy time:
//   e/<slug>/index.html  one page per event card, with link-preview (Open Graph / Twitter)
//                        tags, then forwards people to /#<slug> on the live timeline
//   events/index.html    every event as a plain HTML list that search engines can index
//   sitemap.xml          home, /events/ and every event page
// The timeline itself is drawn by JavaScript, so link previews and search engines
// can't see individual events without these pages.
//
// Usage: node scripts/build-share-pages.mjs [--from export.json] [--out frontend]
// Env:   API_URL (default the production API), SITE_URL (default timeline.counterspace.us)
// The generated files are git-ignored; the deploy workflow builds them fresh each run.

import { mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import path from 'node:path'

const args = process.argv.slice(2)
const argVal = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }

const API_URL  = (process.env.API_URL  || 'https://typography-timeline-api.vercel.app').replace(/\/$/, '')
const SITE_URL = (process.env.SITE_URL || 'https://timeline.counterspace.us').replace(/\/$/, '')
const OUT      = argVal('--out') || 'frontend'
const FROM     = argVal('--from')
const DEFAULT_IMAGE = SITE_URL + '/og-image.png'

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const httpsUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null } catch { return null } }
// JSON inside <script> must not be able to close the tag
const jsonLd = obj => JSON.stringify(obj).replace(/</g, '\\u003c')

// Same rules as slugify() in frontend/index.html, for events the API returns without a slug
const slugify = name => String(name).toLowerCase().replace(/['']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function clip(text, max = 200) {
  const t = String(text || '').replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max - 1)
  return cut.slice(0, cut.lastIndexOf(' ') > max * 0.6 ? cut.lastIndexOf(' ') : cut.length).replace(/[,;:.\s]+$/, '') + '…'
}

const CATEGORY_LABELS = {
  'writing system': 'Writing system', 'tool & technology': 'Tool & technology', 'typeface': 'Typeface',
  'designer': 'Designer', 'foundry & business': 'Foundry & business', 'standard & format': 'Standard & format',
  'publication': 'Publication',
}

async function loadEvents() {
  const data = FROM
    ? JSON.parse(await readFile(FROM, 'utf8'))
    : await fetch(API_URL + '/api/export').then(r => {
        if (!r.ok) throw new Error('GET /api/export returned HTTP ' + r.status)
        return r.json()
      })
  const events = (data.typoEvents || []).map(e => ({ ...e, slug: e.slug || slugify(e.name) }))
  // Only events with a description are cards people can open and share
  // Slugs become folder names, so anything other than letters, digits and hyphens is skipped
  const bad = events.filter(e => !/^[a-z0-9-]+$/i.test(e.slug))
  for (const e of bad) console.warn(`::warning::Skipping "${e.name}": slug "${e.slug}" is not letters, digits and hyphens`)
  return events.filter(e => /^[a-z0-9-]+$/i.test(e.slug) && String(e.desc || '').trim()).sort((a, b) => a.year - b.year)
}

const FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com">\n'
  + '<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Mono:wght@300;400&family=Crimson+Pro:ital,wght@0,300;0,600;1,300&display=swap" rel="stylesheet">'

const STYLE = `<style>
:root{--bg:#111110;--surface:#1e1e1b;--orange:#e8801a;--text:#ccc8bc;--dim:#706b60;--line:#2e2e2a}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:300 19px/1.5 'Crimson Pro',Georgia,serif}
main{max-width:720px;margin:0 auto;padding:48px 20px 80px}
a{color:var(--orange)}
.kicker,.meta,.date{font:400 11px/1.6 'DM Mono',monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--dim)}
h1{font:400 56px/1 'Bebas Neue',Impact,sans-serif;letter-spacing:.02em;color:#E8E8E8;margin:12px 0 8px}
h2{font:400 28px/1.1 'Bebas Neue',Impact,sans-serif;letter-spacing:.03em;color:#E8E8E8;margin:0}
.btn{display:inline-block;margin:20px 0;padding:10px 18px;border:1px solid var(--orange);border-radius:3px;font:400 11px 'DM Mono',monospace;letter-spacing:.14em;text-transform:uppercase;text-decoration:none}
.btn:hover{background:var(--orange);color:var(--bg)}
img{max-width:100%;height:auto;border-radius:4px;margin:16px 0}
ul.sources{padding-left:18px;font-size:16px}
ol.events{list-style:none;padding:0;margin:32px 0 0}
ol.events li{padding:18px 0;border-top:1px solid var(--line)}
ol.events p{margin:6px 0 0;font-size:17px}
ol.events h2 a{color:inherit;text-decoration:none}
ol.events h2 a:hover{color:var(--orange)}
footer{margin-top:40px;font-size:15px;color:var(--dim)}
</style>`

function eventPage(ev) {
  const pageUrl  = `${SITE_URL}/e/${encodeURIComponent(ev.slug)}/`
  const timeline = `${SITE_URL}/#${encodeURIComponent(ev.slug)}`
  const title    = `${ev.name} (${ev.dateLabel}) · Counterspace Typography Timeline`
  const desc     = clip(ev.desc)
  const image    = httpsUrl(ev.img) || DEFAULT_IMAGE
  const meta     = [ev.designer, ev.region, CATEGORY_LABELS[ev.category] || ev.category].filter(Boolean)
  const sources  = (Array.isArray(ev.sources) ? ev.sources : []).filter(s => httpsUrl(s.url) || /^http:/.test(s.url || ''))
  const ld = {
    '@context': 'https://schema.org', '@type': 'Article', headline: ev.name, description: desc,
    url: pageUrl, image, about: ev.fontName || undefined,
    isPartOf: { '@type': 'WebSite', name: 'Counterspace Typography Timeline', url: SITE_URL + '/' },
    publisher: { '@type': 'Organization', name: 'Counterspace', url: 'https://counterspace.us' },
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(pageUrl)}">
<meta name="theme-color" content="#111110">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Counterspace Typography Timeline">
<meta property="og:title" content="${esc(ev.name + ' · ' + ev.dateLabel)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(pageUrl)}">
<meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(ev.name + ' · ' + ev.dateLabel)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(image)}">
<script type="application/ld+json">${jsonLd(ld)}</script>
<script>location.replace(${jsonLd(timeline)})</script>
${FONTS}
${STYLE}
</head>
<body>
<main>
  <div class="kicker"><a href="${esc(SITE_URL)}/">Counterspace Typography Timeline</a></div>
  <h1>${esc(ev.name)}</h1>
  <div class="date">${esc(ev.dateLabel)}${meta.length ? ' · ' + esc(meta.join(' · ')) : ''}</div>
  ${httpsUrl(ev.img) ? `<img src="${esc(ev.img)}" alt="${esc(ev.name)}">` : ''}
  <p>${esc(ev.desc)}</p>
  ${ev.fontName ? `<p class="meta">Typeface: ${esc(ev.fontName)}${ev.fontIsProxy ? ' (closest Google Fonts match)' : ''}</p>` : ''}
  <a class="btn" href="${esc(timeline)}">Open on the timeline</a>
  ${sources.length ? `<h2>Sources</h2>\n  <ul class="sources">${sources.map(s => `<li><a href="${esc(s.url)}" rel="noopener">${esc(s.title || s.url)}</a></li>`).join('')}</ul>` : ''}
  ${ev.img && ev.imgCredit ? `<footer>Image: ${esc(ev.imgCredit)}</footer>` : ''}
  <footer><a href="${esc(SITE_URL)}/events/">All events</a></footer>
</main>
</body>
</html>
`
}

function listPage(events) {
  const title = 'All events · Counterspace Typography Timeline'
  const desc  = `Every one of the ${events.length} events on the Counterspace Typography Timeline, from 15,000 BCE to today: writing systems, typefaces, designers, foundries and technologies.`
  const ld = {
    '@context': 'https://schema.org', '@type': 'ItemList', name: title, numberOfItems: events.length,
    itemListElement: events.map((e, i) => ({ '@type': 'ListItem', position: i + 1, name: e.name, url: `${SITE_URL}/e/${encodeURIComponent(e.slug)}/` })),
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(SITE_URL)}/events/">
<meta name="theme-color" content="#111110">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(SITE_URL)}/events/">
<meta property="og:image" content="${esc(DEFAULT_IMAGE)}">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${jsonLd(ld)}</script>
${FONTS}
${STYLE}
</head>
<body>
<main>
  <div class="kicker"><a href="${esc(SITE_URL)}/">Counterspace Typography Timeline</a></div>
  <h1>All events</h1>
  <p>${esc(desc)} <a href="${esc(SITE_URL)}/">Explore them on the timeline.</a></p>
  <ol class="events">
${events.map(e => `    <li><div class="date">${esc(e.dateLabel)}</div><h2><a href="${esc(SITE_URL)}/e/${encodeURIComponent(e.slug)}/">${esc(e.name)}</a></h2><p>${esc(clip(e.desc, 240))}</p></li>`).join('\n')}
  </ol>
</main>
</body>
</html>
`
}

function sitemap(events) {
  const today = new Date().toISOString().slice(0, 10)
  const urls = [SITE_URL + '/', SITE_URL + '/events/', ...events.map(e => `${SITE_URL}/e/${encodeURIComponent(e.slug)}/`)]
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map(u => `  <url><loc>${esc(u)}</loc><lastmod>${today}</lastmod></url>`).join('\n')
    + '\n</urlset>\n'
}

const events = await loadEvents()
if (!events.length) throw new Error('No events with a description came back; refusing to write empty pages')

// Duplicate slugs would overwrite each other's pages
const seen = new Map()
for (const e of events) {
  if (seen.has(e.slug)) console.warn(`::warning::Duplicate slug "${e.slug}" (${seen.get(e.slug)} and ${e.name}); keeping the later one`)
  seen.set(e.slug, e.name)
}

await rm(path.join(OUT, 'e'), { recursive: true, force: true })
for (const ev of events) {
  const dir = path.join(OUT, 'e', ev.slug)
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'index.html'), eventPage(ev))
}
await mkdir(path.join(OUT, 'events'), { recursive: true })
await writeFile(path.join(OUT, 'events', 'index.html'), listPage(events))
await writeFile(path.join(OUT, 'sitemap.xml'), sitemap(events))
console.log(`Wrote ${events.length} event pages, events/index.html and sitemap.xml into ${OUT}/`)

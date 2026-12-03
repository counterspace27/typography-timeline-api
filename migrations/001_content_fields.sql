-- Content plan, step 2: richer typography events, related events, fixed movement rows.
-- The API also applies these on startup (ensureSchema in src/server.js), so running this
-- by hand in the Turso console is optional. Every statement is additive.

ALTER TABLE TypographyEvent ADD COLUMN category     TEXT    NOT NULL DEFAULT '';
ALTER TABLE TypographyEvent ADD COLUMN script       TEXT    NOT NULL DEFAULT '';
ALTER TABLE TypographyEvent ADD COLUMN region       TEXT    NOT NULL DEFAULT '';
ALTER TABLE TypographyEvent ADD COLUMN designer     TEXT    NOT NULL DEFAULT '';
ALTER TABLE TypographyEvent ADD COLUMN sources      TEXT    NOT NULL DEFAULT '[]'; -- JSON [{title,url}]
ALTER TABLE TypographyEvent ADD COLUMN slug         TEXT    NOT NULL DEFAULT '';
ALTER TABLE TypographyEvent ADD COLUMN specimenText TEXT    NOT NULL DEFAULT '';
ALTER TABLE TypographyEvent ADD COLUMN fontIsProxy  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE TypographyEvent ADD COLUMN imageCredit  TEXT    NOT NULL DEFAULT '';

ALTER TABLE ArtMovement ADD COLUMN row INTEGER; -- NULL = automatic (index % 3)

CREATE TABLE IF NOT EXISTS EventLink (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  fromId    INTEGER NOT NULL REFERENCES TypographyEvent(id) ON DELETE CASCADE,
  toId      INTEGER NOT NULL REFERENCES TypographyEvent(id) ON DELETE CASCADE,
  kind      TEXT    NOT NULL DEFAULT 'related', -- related|influenced|revival_of|successor_of|same_designer
  createdAt TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (fromId, toId, kind)
);

-- After slugs are backfilled (the API does this on startup):
CREATE UNIQUE INDEX IF NOT EXISTS TypographyEvent_slug ON TypographyEvent(slug) WHERE slug <> '';

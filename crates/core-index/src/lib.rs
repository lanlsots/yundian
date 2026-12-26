use std::collections::{HashMap, HashSet};
use std::path::Path;

use core_model::{
    BacklinkEntry, CoreError, CoreResult, DatabaseSpec, EdgeKindCountsDto, HeadingRef, KeyCountDto,
    NoteWritingStatDto, PropertyValue, RelPath, Span, TagCount, VaultWritingStatsDto,
    WikilinkCandidate,
};
use core_parser::{normalize_link_target, parse_markdown};
use core_vault::{VaultManager, blake3_hex};
use rusqlite::{Connection, OptionalExtension, params};

const SCHEMA_VERSION: i64 = 2;

#[derive(Debug, Clone)]
pub struct RawGraphNote {
    pub id: i64,
    pub rel_path: String,
    pub stem_key: String,
    pub path_no_ext_key: String,
    pub title: String,
    pub title_key: String,
    pub mtime_ms: i64,
    pub raw_size: u64,
    pub body: String,
    pub tags: Vec<String>,
    pub maturity: Option<String>,
    pub importance: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct RawGraphLink {
    pub src_note_id: i64,
    pub dst_note_id: Option<i64>,
    pub raw_target: String,
    pub target_key: String,
    pub heading: Option<String>,
    pub block_anchor: Option<String>,
    pub is_embed: bool,
    pub relation_key: Option<String>,
    pub byte_start: usize,
    pub context: String,
}

#[derive(Debug, Clone)]
pub struct RawGraphRelation {
    pub src_note_id: i64,
    pub key: String,
    pub raw_value: String,
    pub dst_note_id: Option<i64>,
}

pub struct IndexStore {
    conn: Connection,
    generation: u64,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct SyncStats {
    pub notes_indexed: usize,
    pub notes_removed: usize,
    pub dbs_indexed: usize,
    pub dbs_removed: usize,
    pub links_resolved: usize,
}

impl IndexStore {
    pub fn open(db_path: &Path) -> CoreResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(db_path).map_err(db_err)?;
        let mut store = Self {
            conn,
            generation: 1,
        };
        store.configure_and_migrate()?;
        Ok(store)
    }

    pub fn open_in_memory() -> CoreResult<Self> {
        let conn = Connection::open_in_memory().map_err(db_err)?;
        let mut store = Self {
            conn,
            generation: 1,
        };
        store.configure_and_migrate()?;
        Ok(store)
    }

    pub fn conn(&self) -> &Connection {
        &self.conn
    }

    /// Monotonic counter incremented whenever index contents mutate.
    pub fn generation(&self) -> u64 {
        self.generation
    }

    fn bump_generation(&mut self) {
        self.generation = self.generation.wrapping_add(1);
    }

    fn configure_and_migrate(&mut self) -> CoreResult<()> {
        self.conn
            .execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA foreign_keys = ON;
                 PRAGMA synchronous = NORMAL;",
            )
            .map_err(db_err)?;

        let version: i64 = self
            .conn
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .map_err(db_err)?;

        if version < 1 {
            self.conn
                .execute_batch(
                    "CREATE TABLE IF NOT EXISTS notes (
                        id              INTEGER PRIMARY KEY,
                        rel_path        TEXT UNIQUE NOT NULL,
                        stem_key        TEXT NOT NULL,
                        path_no_ext_key TEXT NOT NULL,
                        title           TEXT NOT NULL,
                        title_key       TEXT NOT NULL,
                        mtime_ms        INTEGER NOT NULL,
                        content_sha     TEXT NOT NULL,
                        raw_size        INTEGER NOT NULL,
                        has_frontmatter INTEGER NOT NULL,
                        parse_error     TEXT
                    );
                    CREATE INDEX IF NOT EXISTS idx_notes_stem ON notes(stem_key);
                    CREATE INDEX IF NOT EXISTS idx_notes_path_key ON notes(path_no_ext_key);
                    CREATE INDEX IF NOT EXISTS idx_notes_title_key ON notes(title_key);

                    CREATE TABLE IF NOT EXISTS notes_text (
                        note_id  INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
                        title    TEXT NOT NULL,
                        body     TEXT NOT NULL
                    );

                    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
                        rel_path,
                        title,
                        body,
                        tokenize = 'trigram'
                    );

                    CREATE TABLE IF NOT EXISTS blocks (
                        id            INTEGER PRIMARY KEY,
                        note_id       INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
                        anchor_id     TEXT,
                        kind          TEXT NOT NULL,
                        heading_level INTEGER,
                        byte_start    INTEGER NOT NULL,
                        byte_end      INTEGER NOT NULL,
                        text_preview  TEXT NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS idx_blocks_note ON blocks(note_id);
                    CREATE INDEX IF NOT EXISTS idx_blocks_anchor ON blocks(note_id, anchor_id);

                    CREATE TABLE IF NOT EXISTS properties (
                        note_id  INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
                        key      TEXT NOT NULL,
                        val_type TEXT NOT NULL,
                        val_text TEXT,
                        val_num  REAL,
                        val_bool INTEGER,
                        ord      INTEGER NOT NULL DEFAULT 0
                    );
                    CREATE INDEX IF NOT EXISTS idx_props_key_val ON properties(key, val_text);
                    CREATE INDEX IF NOT EXISTS idx_props_note_key ON properties(note_id, key);

                    CREATE TABLE IF NOT EXISTS tags (
                        note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
                        tag     TEXT NOT NULL,
                        raw_tag TEXT NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS idx_tags_tag ON tags(tag);
                    CREATE INDEX IF NOT EXISTS idx_tags_note ON tags(note_id);

                    CREATE TABLE IF NOT EXISTS links (
                        id           INTEGER PRIMARY KEY,
                        src_note_id  INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
                        raw_target   TEXT NOT NULL,
                        target_key   TEXT NOT NULL,
                        alias        TEXT,
                        dst_note_id  INTEGER REFERENCES notes(id) ON DELETE SET NULL,
                        heading      TEXT,
                        block_anchor TEXT,
                        is_embed     INTEGER NOT NULL DEFAULT 0,
                        relation_key TEXT,
                        byte_start   INTEGER NOT NULL,
                        byte_end     INTEGER NOT NULL,
                        context      TEXT NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS idx_links_dst ON links(dst_note_id);
                    CREATE INDEX IF NOT EXISTS idx_links_target_key ON links(target_key);
                    CREATE INDEX IF NOT EXISTS idx_links_src ON links(src_note_id);

                    CREATE TABLE IF NOT EXISTS databases (
                        id          INTEGER PRIMARY KEY,
                        rel_path    TEXT UNIQUE NOT NULL,
                        db_id       TEXT NOT NULL,
                        name        TEXT NOT NULL,
                        spec_json   TEXT NOT NULL,
                        mtime_ms    INTEGER NOT NULL,
                        content_sha TEXT NOT NULL
                    );

                    PRAGMA user_version = 2;",
                )
                .map_err(db_err)?;
        } else if version < SCHEMA_VERSION {
            // Derived cache upgrade from v1 -> v2: add `links.relation_key` and force a clean re-parse on next sync.
            let has_rel_col: bool = {
                let mut stmt = self
                    .conn
                    .prepare("PRAGMA table_info(links)")
                    .map_err(db_err)?;
                let rows = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(db_err)?;
                rows.filter_map(Result::ok).any(|c| c == "relation_key")
            };
            if !has_rel_col {
                self.conn
                    .execute_batch("ALTER TABLE links ADD COLUMN relation_key TEXT;")
                    .map_err(db_err)?;
            }
            self.conn
                .execute_batch(
                    "DELETE FROM notes;
                     DELETE FROM notes_fts;
                     PRAGMA user_version = 2;",
                )
                .map_err(db_err)?;
        }
        Ok(())
    }

    /// Incrementally syncs all Markdown and `.ydbase.yaml` files in the vault.
    pub fn sync_vault(&mut self, vault: &VaultManager) -> CoreResult<SyncStats> {
        let files = vault.scan_files()?;
        let mut stats = SyncStats::default();

        let existing_notes = self.load_file_meta("notes")?;
        let existing_dbs = self.load_file_meta("databases")?;
        let mut seen_notes: HashSet<String> = HashSet::new();
        let mut seen_dbs: HashSet<String> = HashSet::new();

        for f in &files {
            if f.rel_path.is_markdown() {
                let rel_str = f.rel_path.as_str().to_string();
                seen_notes.insert(rel_str.clone());
                let skip = existing_notes
                    .get(&rel_str)
                    .is_some_and(|(m, s, _)| *m == f.mtime_ms && *s == f.size);
                if skip {
                    continue;
                }
                let Ok(bytes) = std::fs::read(&f.abs_path) else {
                    continue;
                };
                let sha = blake3_hex(&bytes);
                if existing_notes
                    .get(&rel_str)
                    .is_some_and(|(_, _, old_sha)| old_sha == &sha)
                {
                    self.conn
                        .execute(
                            "UPDATE notes SET mtime_ms = ?1, raw_size = ?2 WHERE rel_path = ?3",
                            params![f.mtime_ms, f.size as i64, rel_str],
                        )
                        .map_err(db_err)?;
                    continue;
                }
                let Ok(text) = String::from_utf8(bytes) else {
                    continue;
                };
                self.upsert_note(&f.rel_path, &text, f.mtime_ms, f.size, &sha)?;
                stats.notes_indexed += 1;
            } else if f.rel_path.is_database() {
                let rel_str = f.rel_path.as_str().to_string();
                seen_dbs.insert(rel_str.clone());
                let skip = existing_dbs
                    .get(&rel_str)
                    .is_some_and(|(m, _, _)| *m == f.mtime_ms);
                if skip {
                    continue;
                }
                let Ok(bytes) = std::fs::read(&f.abs_path) else {
                    continue;
                };
                let sha = blake3_hex(&bytes);
                let Ok(text) = String::from_utf8(bytes) else {
                    continue;
                };
                self.upsert_database(&f.rel_path, &text, f.mtime_ms, &sha)?;
                stats.dbs_indexed += 1;
            }
        }

        for old in existing_notes.keys() {
            if !seen_notes.contains(old) {
                self.remove_note(old)?;
                stats.notes_removed += 1;
            }
        }
        for old in existing_dbs.keys() {
            if !seen_dbs.contains(old) {
                self.conn
                    .execute("DELETE FROM databases WHERE rel_path = ?1", params![old])
                    .map_err(db_err)?;
                stats.dbs_removed += 1;
            }
        }

        if stats.notes_indexed > 0 || stats.notes_removed > 0 {
            stats.links_resolved = self.resolve_all_links()?;
        } else if stats.dbs_indexed > 0 || stats.dbs_removed > 0 {
            self.bump_generation();
        }
        Ok(stats)
    }

    pub fn rebuild_all(&mut self, vault: &VaultManager) -> CoreResult<SyncStats> {
        self.conn
            .execute_batch(
                "DELETE FROM notes_fts;
                 DELETE FROM notes;
                 DELETE FROM databases;",
            )
            .map_err(db_err)?;
        self.bump_generation();
        self.sync_vault(vault)
    }

    pub fn upsert_single_file(&mut self, vault: &VaultManager, rel: &RelPath) -> CoreResult<()> {
        let abs = vault.resolve(rel);
        let meta = std::fs::metadata(&abs)?;
        let bytes = std::fs::read(&abs)?;
        let sha = blake3_hex(&bytes);
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let text = String::from_utf8(bytes)
            .map_err(|e| CoreError::Parse(format!("non-UTF-8 file {rel}: {e}")))?;

        if rel.is_markdown() {
            self.upsert_note(rel, &text, mtime_ms, meta.len(), &sha)?;
            self.resolve_all_links()?;
        } else if rel.is_database() {
            self.upsert_database(rel, &text, mtime_ms, &sha)?;
            self.bump_generation();
        }
        Ok(())
    }

    pub fn remove_single_file(&mut self, rel: &RelPath) -> CoreResult<()> {
        if rel.is_markdown() {
            self.remove_note(rel.as_str())?;
            self.resolve_all_links()?;
        } else if rel.is_database() {
            self.conn
                .execute(
                    "DELETE FROM databases WHERE rel_path = ?1",
                    params![rel.as_str()],
                )
                .map_err(db_err)?;
            self.bump_generation();
        }
        Ok(())
    }

    fn load_file_meta(&self, table: &str) -> CoreResult<HashMap<String, (i64, u64, String)>> {
        let sql = if table == "notes" {
            "SELECT rel_path, mtime_ms, raw_size, content_sha FROM notes"
        } else {
            "SELECT rel_path, mtime_ms, 0, content_sha FROM databases"
        };
        let mut stmt = self.conn.prepare(sql).map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    (
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)? as u64,
                        r.get::<_, String>(3)?,
                    ),
                ))
            })
            .map_err(db_err)?;
        let mut map = HashMap::new();
        for row in rows {
            let (k, v) = row.map_err(db_err)?;
            map.insert(k, v);
        }
        Ok(map)
    }

    fn upsert_note(
        &mut self,
        rel: &RelPath,
        src: &str,
        mtime_ms: i64,
        raw_size: u64,
        content_sha: &str,
    ) -> CoreResult<i64> {
        let parsed = parse_markdown(src);
        let stem = rel.stem().to_string();
        let title = parsed.title.clone().unwrap_or_else(|| stem.clone());
        let stem_key = stem.to_lowercase();
        let path_no_ext_key = rel.strip_md_extension().to_lowercase();
        let title_key = title.to_lowercase();
        let parse_err = parsed
            .diagnostics
            .iter()
            .find(|d| d.severity == core_model::DiagnosticSeverity::Error)
            .map(|d| d.message.clone());

        let tx = self.conn.transaction().map_err(db_err)?;

        let existing_id: Option<i64> = tx
            .query_row(
                "SELECT id FROM notes WHERE rel_path = ?1",
                params![rel.as_str()],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;

        let note_id = if let Some(id) = existing_id {
            tx.execute(
                "UPDATE notes
                 SET stem_key = ?1, path_no_ext_key = ?2, title = ?3, title_key = ?4,
                     mtime_ms = ?5, content_sha = ?6, raw_size = ?7,
                     has_frontmatter = ?8, parse_error = ?9
                 WHERE id = ?10",
                params![
                    stem_key,
                    path_no_ext_key,
                    title,
                    title_key,
                    mtime_ms,
                    content_sha,
                    raw_size as i64,
                    i32::from(parsed.frontmatter_span.is_some()),
                    parse_err,
                    id
                ],
            )
            .map_err(db_err)?;
            tx.execute("DELETE FROM notes_fts WHERE rowid = ?1", params![id])
                .map_err(db_err)?;
            tx.execute("DELETE FROM notes_text WHERE note_id = ?1", params![id])
                .map_err(db_err)?;
            tx.execute("DELETE FROM blocks WHERE note_id = ?1", params![id])
                .map_err(db_err)?;
            tx.execute("DELETE FROM properties WHERE note_id = ?1", params![id])
                .map_err(db_err)?;
            tx.execute("DELETE FROM tags WHERE note_id = ?1", params![id])
                .map_err(db_err)?;
            tx.execute("DELETE FROM links WHERE src_note_id = ?1", params![id])
                .map_err(db_err)?;
            id
        } else {
            tx.execute(
                "INSERT INTO notes (
                    rel_path, stem_key, path_no_ext_key, title, title_key,
                    mtime_ms, content_sha, raw_size, has_frontmatter, parse_error
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    rel.as_str(),
                    stem_key,
                    path_no_ext_key,
                    title,
                    title_key,
                    mtime_ms,
                    content_sha,
                    raw_size as i64,
                    i32::from(parsed.frontmatter_span.is_some()),
                    parse_err
                ],
            )
            .map_err(db_err)?;
            tx.last_insert_rowid()
        };

        tx.execute(
            "INSERT INTO notes_text (note_id, title, body) VALUES (?1, ?2, ?3)",
            params![note_id, title, parsed.plain_body],
        )
        .map_err(db_err)?;
        tx.execute(
            "INSERT INTO notes_fts (rowid, rel_path, title, body) VALUES (?1, ?2, ?3, ?4)",
            params![note_id, rel.as_str(), title, parsed.plain_body],
        )
        .map_err(db_err)?;

        {
            let mut stmt = tx
                .prepare(
                    "INSERT INTO blocks (note_id, anchor_id, kind, heading_level, byte_start, byte_end, text_preview)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                )
                .map_err(db_err)?;
            for b in &parsed.blocks {
                let (kind, level) = block_kind_meta(b.kind);
                stmt.execute(params![
                    note_id,
                    b.id,
                    kind,
                    level,
                    b.span.start as i64,
                    b.span.end as i64,
                    b.text_preview
                ])
                .map_err(db_err)?;
            }
        }

        // Frontmatter properties + inline/frontmatter tags merged cleanly.
        let mut seen_tags: HashSet<String> = HashSet::new();
        {
            let mut prop_stmt = tx
                .prepare(
                    "INSERT INTO properties (note_id, key, val_type, val_text, val_num, val_bool, ord)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                )
                .map_err(db_err)?;
            let mut tag_stmt = tx
                .prepare("INSERT INTO tags (note_id, tag, raw_tag) VALUES (?1, ?2, ?3)")
                .map_err(db_err)?;

            for (key, val) in &parsed.properties {
                match val {
                    PropertyValue::Null => {}
                    PropertyValue::Text(s) => {
                        prop_stmt
                            .execute(params![
                                note_id,
                                key,
                                "text",
                                s,
                                Option::<f64>::None,
                                Option::<i32>::None,
                                0
                            ])
                            .map_err(db_err)?;
                    }
                    PropertyValue::Date(s) => {
                        prop_stmt
                            .execute(params![
                                note_id,
                                key,
                                "date",
                                s,
                                Option::<f64>::None,
                                Option::<i32>::None,
                                0
                            ])
                            .map_err(db_err)?;
                    }
                    PropertyValue::Url(s) => {
                        prop_stmt
                            .execute(params![
                                note_id,
                                key,
                                "url",
                                s,
                                Option::<f64>::None,
                                Option::<i32>::None,
                                0
                            ])
                            .map_err(db_err)?;
                    }
                    PropertyValue::Number(n) => {
                        prop_stmt
                            .execute(params![
                                note_id,
                                key,
                                "number",
                                n.to_string(),
                                *n,
                                Option::<i32>::None,
                                0
                            ])
                            .map_err(db_err)?;
                    }
                    PropertyValue::Bool(b) => {
                        prop_stmt
                            .execute(params![
                                note_id,
                                key,
                                "checkbox",
                                b.to_string(),
                                Option::<f64>::None,
                                i32::from(*b),
                                0
                            ])
                            .map_err(db_err)?;
                    }
                    PropertyValue::List(items) | PropertyValue::Relation(items) => {
                        let vt = if matches!(val, PropertyValue::Relation(_)) {
                            "relation"
                        } else {
                            "list"
                        };
                        for (ord, item) in items.iter().enumerate() {
                            prop_stmt
                                .execute(params![
                                    note_id,
                                    key,
                                    vt,
                                    item,
                                    Option::<f64>::None,
                                    Option::<i32>::None,
                                    ord as i64
                                ])
                                .map_err(db_err)?;
                            if key.eq_ignore_ascii_case("tags") {
                                let norm = item.trim_start_matches('#').to_lowercase();
                                if !norm.is_empty() && seen_tags.insert(norm.clone()) {
                                    tag_stmt
                                        .execute(params![note_id, norm, item])
                                        .map_err(db_err)?;
                                }
                            }
                        }
                    }
                }
            }

            for t in &parsed.tags {
                if seen_tags.insert(t.normalized.clone()) {
                    tag_stmt
                        .execute(params![note_id, t.normalized, t.raw])
                        .map_err(db_err)?;
                }
            }
        }

        {
            let mut link_stmt = tx
                .prepare(
                    "INSERT INTO links (
                        src_note_id, raw_target, target_key, alias, dst_note_id,
                        heading, block_anchor, is_embed, relation_key, byte_start, byte_end, context
                    ) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                )
                .map_err(db_err)?;
            for l in &parsed.links {
                let ctx = extract_line_context(src, l.span);
                link_stmt
                    .execute(params![
                        note_id,
                        l.raw_target,
                        l.target_key,
                        l.alias,
                        l.heading,
                        l.block_anchor,
                        i32::from(l.is_embed),
                        l.relation_key,
                        l.span.start as i64,
                        l.span.end as i64,
                        ctx
                    ])
                    .map_err(db_err)?;
            }
        }

        tx.commit().map_err(db_err)?;
        Ok(note_id)
    }

    fn upsert_database(
        &mut self,
        rel: &RelPath,
        src: &str,
        mtime_ms: i64,
        content_sha: &str,
    ) -> CoreResult<()> {
        let spec: DatabaseSpec = serde_yaml_ng::from_str(src)
            .map_err(|e| CoreError::Parse(format!("invalid database spec {rel}: {e}")))?;
        let spec_json =
            serde_json::to_string(&spec).map_err(|e| CoreError::Parse(e.to_string()))?;
        self.conn
            .execute(
                "INSERT INTO databases (rel_path, db_id, name, spec_json, mtime_ms, content_sha)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(rel_path) DO UPDATE SET
                   db_id = excluded.db_id,
                   name = excluded.name,
                   spec_json = excluded.spec_json,
                   mtime_ms = excluded.mtime_ms,
                   content_sha = excluded.content_sha",
                params![
                    rel.as_str(),
                    spec.id,
                    spec.name,
                    spec_json,
                    mtime_ms,
                    content_sha
                ],
            )
            .map_err(db_err)?;
        Ok(())
    }

    fn remove_note(&mut self, rel_path: &str) -> CoreResult<()> {
        let tx = self.conn.transaction().map_err(db_err)?;
        let id: Option<i64> = tx
            .query_row(
                "SELECT id FROM notes WHERE rel_path = ?1",
                params![rel_path],
                |r| r.get(0),
            )
            .optional()
            .map_err(db_err)?;
        if let Some(id) = id {
            tx.execute("DELETE FROM notes_fts WHERE rowid = ?1", params![id])
                .map_err(db_err)?;
            tx.execute("DELETE FROM notes WHERE id = ?1", params![id])
                .map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(())
    }

    /// Resolves `links.dst_note_id` by matching full path without extension, then stem, then title.
    pub fn resolve_all_links(&mut self) -> CoreResult<usize> {
        let mut by_path: HashMap<String, i64> = HashMap::new();
        let mut by_stem: HashMap<String, i64> = HashMap::new();
        let mut by_title: HashMap<String, i64> = HashMap::new();

        {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id, path_no_ext_key, stem_key, title_key FROM notes ORDER BY rel_path",
                )
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                })
                .map_err(db_err)?;
            for row in rows {
                let (id, p, s, t) = row.map_err(db_err)?;
                by_path.entry(p).or_insert(id);
                by_stem.entry(s).or_insert(id);
                by_title.entry(t).or_insert(id);
            }
        }

        let links: Vec<(i64, String, Option<i64>)> = {
            let mut stmt = self
                .conn
                .prepare("SELECT id, target_key, dst_note_id FROM links")
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .map_err(db_err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(db_err)?
        };

        let tx = self.conn.transaction().map_err(db_err)?;
        let mut resolved = 0usize;
        {
            let mut upd = tx
                .prepare("UPDATE links SET dst_note_id = ?1 WHERE id = ?2")
                .map_err(db_err)?;
            for (link_id, key, old_dst) in links {
                let new_dst = by_path
                    .get(&key)
                    .or_else(|| by_stem.get(&key))
                    .or_else(|| by_title.get(&key))
                    .copied();
                if new_dst.is_some() {
                    resolved += 1;
                }
                if new_dst != old_dst {
                    upd.execute(params![new_dst, link_id]).map_err(db_err)?;
                }
            }
        }
        tx.commit().map_err(db_err)?;
        self.bump_generation();
        Ok(resolved)
    }

    pub fn backlinks_for(&self, rel_path: &str) -> CoreResult<Vec<BacklinkEntry>> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT n.id, n.rel_path, n.title, l.raw_target, l.heading, l.block_anchor, l.is_embed, l.context
                 FROM links l
                 JOIN notes dst ON l.dst_note_id = dst.id
                 JOIN notes n ON l.src_note_id = n.id
                 WHERE dst.rel_path = ?1
                 ORDER BY n.rel_path, l.byte_start",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map(params![rel_path], |r| {
                Ok(BacklinkEntry {
                    src_note_id: r.get(0)?,
                    src_rel_path: r.get(1)?,
                    src_title: r.get(2)?,
                    raw_target: r.get(3)?,
                    heading: r.get(4)?,
                    block_anchor: r.get(5)?,
                    is_embed: r.get::<_, i32>(6)? != 0,
                    context: r.get(7)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }

    pub fn outline_for(&self, rel_path: &str) -> CoreResult<Vec<HeadingRef>> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT b.heading_level, b.text_preview, b.byte_start, b.byte_end
                 FROM blocks b
                 JOIN notes n ON b.note_id = n.id
                 WHERE n.rel_path = ?1 AND b.kind = 'heading'
                 ORDER BY b.byte_start",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map(params![rel_path], |r| {
                let raw_text: String = r.get(1)?;
                let cleaned = raw_text.trim_start_matches('#').trim().to_string();
                Ok(HeadingRef {
                    level: r.get::<_, i64>(0)? as u8,
                    text: cleaned,
                    span: Span::new(r.get::<_, i64>(2)? as usize, r.get::<_, i64>(3)? as usize),
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }

    pub fn suggest_wikilinks(
        &self,
        query: &str,
        limit: usize,
    ) -> CoreResult<Vec<WikilinkCandidate>> {
        let pattern = format!("%{}%", query.trim().to_lowercase());
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, rel_path, title, stem_key
                 FROM notes
                 WHERE title_key LIKE ?1 OR path_no_ext_key LIKE ?1
                 ORDER BY CASE WHEN stem_key = ?2 THEN 0 WHEN title_key LIKE ?3 THEN 1 ELSE 2 END, rel_path
                 LIMIT ?4",
            )
            .map_err(db_err)?;
        let exact = query.trim().to_lowercase();
        let prefix = format!("{exact}%");
        let rows = stmt
            .query_map(params![pattern, exact, prefix, limit as i64], |r| {
                Ok(WikilinkCandidate {
                    note_id: r.get(0)?,
                    rel_path: r.get(1)?,
                    title: r.get(2)?,
                    stem: r.get(3)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }

    pub fn list_tags(&self) -> CoreResult<Vec<TagCount>> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT tag, COUNT(DISTINCT note_id) AS cnt
                 FROM tags
                 GROUP BY tag
                 ORDER BY cnt DESC, tag ASC",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TagCount {
                    tag: r.get(0)?,
                    count: r.get::<_, i64>(1)? as u64,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }

    pub fn list_databases(&self) -> CoreResult<Vec<(String, DatabaseSpec)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT rel_path, spec_json FROM databases ORDER BY rel_path")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(db_err)?;
        let mut out = Vec::new();
        for row in rows {
            let (rel, json) = row.map_err(db_err)?;
            let spec: DatabaseSpec = serde_json::from_str(&json)
                .map_err(|e| CoreError::Db(format!("corrupt spec_json for {rel}: {e}")))?;
            out.push((rel, spec));
        }
        Ok(out)
    }

    pub fn load_graph_notes(&self) -> CoreResult<Vec<RawGraphNote>> {
        let mut tags_by_note: HashMap<i64, Vec<String>> = HashMap::new();
        {
            let mut stmt = self
                .conn
                .prepare("SELECT note_id, tag FROM tags ORDER BY tag")
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
                .map_err(db_err)?;
            for row in rows {
                let (nid, tag) = row.map_err(db_err)?;
                tags_by_note.entry(nid).or_default().push(tag);
            }
        }

        let mut maturity_by_note: HashMap<i64, String> = HashMap::new();
        let mut importance_by_note: HashMap<i64, f64> = HashMap::new();
        {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT note_id, LOWER(key), val_text, val_num
                     FROM properties
                     WHERE LOWER(key) IN ('maturity', 'status', 'stage', 'importance', 'priority', 'weight')",
                )
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<f64>>(3)?,
                    ))
                })
                .map_err(db_err)?;
            for row in rows {
                let (nid, key, vt, vn) = row.map_err(db_err)?;
                match key.as_str() {
                    "maturity" | "stage" => {
                        if let Some(s) = vt.filter(|v| !v.trim().is_empty()) {
                            maturity_by_note.insert(nid, s);
                        }
                    }
                    "status" => {
                        if !maturity_by_note.contains_key(&nid)
                            && let Some(s) = vt.filter(|v| !v.trim().is_empty())
                        {
                            maturity_by_note.insert(nid, s);
                        }
                    }
                    "importance" | "weight" => {
                        if let Some(n) = vn {
                            importance_by_note.insert(nid, n);
                        }
                    }
                    "priority" => {
                        if !importance_by_note.contains_key(&nid)
                            && let Some(n) = vn
                        {
                            importance_by_note.insert(nid, n);
                        }
                    }
                    _ => {}
                }
            }
        }

        let mut stmt = self
            .conn
            .prepare(
                "SELECT n.id, n.rel_path, n.stem_key, n.path_no_ext_key, n.title, n.title_key,
                        n.mtime_ms, n.raw_size, COALESCE(t.body, '')
                 FROM notes n
                 LEFT JOIN notes_text t ON t.note_id = n.id
                 ORDER BY n.rel_path",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| {
                let id: i64 = r.get(0)?;
                Ok(RawGraphNote {
                    id,
                    rel_path: r.get(1)?,
                    stem_key: r.get(2)?,
                    path_no_ext_key: r.get(3)?,
                    title: r.get(4)?,
                    title_key: r.get(5)?,
                    mtime_ms: r.get(6)?,
                    raw_size: r.get::<_, i64>(7)?.max(0) as u64,
                    body: r.get(8)?,
                    tags: tags_by_note.remove(&id).unwrap_or_default(),
                    maturity: maturity_by_note.remove(&id),
                    importance: importance_by_note.remove(&id),
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }

    pub fn load_graph_links(&self) -> CoreResult<Vec<RawGraphLink>> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT src_note_id, dst_note_id, raw_target, target_key, heading, block_anchor,
                        is_embed, relation_key, byte_start, context
                 FROM links
                 ORDER BY src_note_id, byte_start",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| {
                Ok(RawGraphLink {
                    src_note_id: r.get(0)?,
                    dst_note_id: r.get(1)?,
                    raw_target: r.get(2)?,
                    target_key: r.get(3)?,
                    heading: r.get(4)?,
                    block_anchor: r.get(5)?,
                    is_embed: r.get::<_, i32>(6)? != 0,
                    relation_key: r.get(7)?,
                    byte_start: r.get::<_, i64>(8)?.max(0) as usize,
                    context: r.get(9)?,
                })
            })
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }

    /// Loads typed relation edges declared either as `val_type = 'relation'` in frontmatter
    /// OR matching any property declared as `type: relation` inside any `.ydbase.yaml`.
    pub fn load_graph_relations(&self) -> CoreResult<Vec<RawGraphRelation>> {
        let mut relation_schema_keys: HashSet<String> = HashSet::new();
        for (_rel, spec) in self.list_databases()? {
            for (k, prop) in spec.properties {
                if prop.prop_type == core_model::PropertyType::Relation {
                    relation_schema_keys.insert(k.to_lowercase());
                }
            }
        }

        let mut stmt = self
            .conn
            .prepare(
                "SELECT note_id, key, val_type, val_text
                 FROM properties
                 WHERE val_text IS NOT NULL AND TRIM(val_text) != ''
                 ORDER BY note_id, key, ord",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })
            .map_err(db_err)?;

        let mut out = Vec::new();
        for row in rows {
            let (src_note_id, key, val_type, raw_value) = row.map_err(db_err)?;
            let is_schema_rel = relation_schema_keys.contains(&key.to_lowercase());
            let trimmed = raw_value.trim();
            let looks_like_wikilink = trimmed.starts_with("[[") && trimmed.ends_with("]]");
            if val_type != "relation" && !is_schema_rel && !looks_like_wikilink {
                continue;
            }
            let target = self.resolve_note_by_target(trimmed)?.map(|(id, _, _)| id);
            out.push(RawGraphRelation {
                src_note_id,
                key,
                raw_value,
                dst_note_id: target,
            });
        }
        Ok(out)
    }

    pub fn resolve_note_by_target(&self, raw: &str) -> CoreResult<Option<(i64, String, String)>> {
        let inner = raw
            .trim()
            .trim_start_matches("[[")
            .trim_end_matches("]]")
            .split('|')
            .next()
            .unwrap_or("")
            .split('#')
            .next()
            .unwrap_or("");
        let key = normalize_link_target(inner);
        if key.is_empty() {
            return Ok(None);
        }
        self.conn
            .query_row(
                "SELECT id, rel_path, title FROM notes
                 WHERE path_no_ext_key = ?1 OR stem_key = ?1 OR title_key = ?1
                 ORDER BY CASE WHEN path_no_ext_key = ?1 THEN 0 WHEN stem_key = ?1 THEN 1 ELSE 2 END
                 LIMIT 1",
                params![key],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(db_err)
    }

    /// Computes read-only writing statistics directly from existing SQLite tables
    /// (zero schema migration): per-note chars/words/dates, edge breakdown, and relation keys.
    pub fn load_writing_stats(&self) -> CoreResult<VaultWritingStatsDto> {
        let mut created_by_note: HashMap<i64, String> = HashMap::new();
        {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT note_id, key, val_text FROM properties
                     WHERE val_text IS NOT NULL AND LOWER(key) IN ('created', 'date', 'published')",
                )
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })
                .map_err(db_err)?;
            for row in rows {
                let (nid, key, raw) = row.map_err(db_err)?;
                if let Some(date_str) = extract_iso_date(&raw) {
                    // Prefer `created` over `date`/`published` if multiple exist.
                    let is_created = key.eq_ignore_ascii_case("created");
                    if is_created || !created_by_note.contains_key(&nid) {
                        created_by_note.insert(nid, date_str);
                    }
                }
            }
        }

        let mut notes = Vec::new();
        let mut total_chars = 0usize;
        let mut total_words = 0usize;
        {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT n.id, n.rel_path, n.title, n.mtime_ms, COALESCE(t.body, '')
                     FROM notes n
                     LEFT JOIN notes_text t ON t.note_id = n.id
                     ORDER BY n.mtime_ms DESC",
                )
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)?,
                        r.get::<_, String>(4)?,
                    ))
                })
                .map_err(db_err)?;
            for row in rows {
                let (id, rel_path, title, mtime_ms, body) = row.map_err(db_err)?;
                let (char_count, word_count) = count_chars_and_words(&body);
                let folder = rel_path
                    .split_once('/')
                    .map_or_else(String::new, |(f, _)| f.to_string());
                total_chars += char_count;
                total_words += word_count;
                notes.push(NoteWritingStatDto {
                    rel_path,
                    title,
                    folder,
                    mtime_ms,
                    created_date: created_by_note.remove(&id),
                    char_count,
                    word_count,
                });
            }
        }

        let mut edge_counts = EdgeKindCountsDto::default();
        let mut rel_key_map: HashMap<String, usize> = HashMap::new();
        {
            let mut stmt = self
                .conn
                .prepare("SELECT is_embed, dst_note_id, relation_key FROM links")
                .map_err(db_err)?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, Option<i64>>(1)?,
                        r.get::<_, Option<String>>(2)?,
                    ))
                })
                .map_err(db_err)?;
            for row in rows {
                let (is_embed, dst_note_id, rel_key) = row.map_err(db_err)?;
                if dst_note_id.is_none() {
                    edge_counts.unresolved += 1;
                } else if is_embed != 0 {
                    edge_counts.embed += 1;
                } else if let Some(k) = rel_key.filter(|s| !s.trim().is_empty()) {
                    edge_counts.relation += 1;
                    *rel_key_map.entry(k).or_insert(0) += 1;
                } else {
                    edge_counts.wikilink += 1;
                }
            }
        }

        let mut top_relation_keys: Vec<KeyCountDto> = rel_key_map
            .into_iter()
            .map(|(key, count)| KeyCountDto { key, count })
            .collect();
        top_relation_keys.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.key.cmp(&b.key)));
        top_relation_keys.truncate(10);

        Ok(VaultWritingStatsDto {
            notes,
            total_chars,
            total_words,
            edge_counts,
            top_relation_keys,
        })
    }
}

fn is_cjk_char(ch: char) -> bool {
    matches!(
        ch as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3040..=0x30FF | 0xAC00..=0xD7AF
    )
}

fn count_chars_and_words(body: &str) -> (usize, usize) {
    let mut chars = 0usize;
    let mut words = 0usize;
    let mut in_ascii_word = false;
    for ch in body.chars() {
        if !ch.is_whitespace() {
            chars += 1;
        }
        if is_cjk_char(ch) {
            if in_ascii_word {
                words += 1;
                in_ascii_word = false;
            }
            words += 1;
        } else if ch.is_alphanumeric() {
            in_ascii_word = true;
        } else if in_ascii_word {
            words += 1;
            in_ascii_word = false;
        }
    }
    if in_ascii_word {
        words += 1;
    }
    (chars, words)
}

fn extract_iso_date(raw: &str) -> Option<String> {
    let s = raw.trim().trim_matches('"').trim_matches('\'');
    if s.len() >= 10 {
        let prefix = &s[..10];
        let b = prefix.as_bytes();
        if b.len() == 10
            && b[4] == b'-'
            && b[7] == b'-'
            && b[0..4].iter().all(u8::is_ascii_digit)
            && b[5..7].iter().all(u8::is_ascii_digit)
            && b[8..10].iter().all(u8::is_ascii_digit)
        {
            return Some(prefix.to_string());
        }
    }
    None
}

fn block_kind_meta(kind: core_model::BlockKind) -> (&'static str, Option<i64>) {
    match kind {
        core_model::BlockKind::Heading(lvl) => ("heading", Some(i64::from(lvl))),
        core_model::BlockKind::Paragraph => ("paragraph", None),
        core_model::BlockKind::List => ("list", None),
        core_model::BlockKind::TaskList => ("task_list", None),
        core_model::BlockKind::Blockquote => ("blockquote", None),
        core_model::BlockKind::Callout => ("callout", None),
        core_model::BlockKind::CodeFence => ("code_fence", None),
        core_model::BlockKind::Table => ("table", None),
        core_model::BlockKind::ThematicBreak => ("thematic_break", None),
        core_model::BlockKind::Columns => ("columns", None),
        core_model::BlockKind::Embed => ("embed", None),
        core_model::BlockKind::Raw => ("raw", None),
    }
}

fn extract_line_context(src: &str, span: Span) -> String {
    let line_start = src[..span.start].rfind('\n').map_or(0, |i| i + 1);
    let line_end = src[span.end..]
        .find('\n')
        .map_or(src.len(), |i| span.end + i);
    src[line_start..line_end].trim().to_string()
}

pub fn db_err(e: rusqlite::Error) -> CoreError {
    CoreError::Db(e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn incremental_sync_matches_full_rebuild_and_resolves_backlinks() {
        let dir = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(dir.path(), cache.path()).unwrap();

        let a = RelPath::parse("A.md").unwrap();
        let b = RelPath::parse("folder/B.md").unwrap();
        vault
            .write_text_atomic(
                &a,
                "---\nstatus: todo\n---\n\n# Alpha\nSee [[B]] #rust/core\n",
                None,
            )
            .unwrap();
        vault
            .write_text_atomic(&b, "# Beta\nBack home [[A]]\n", None)
            .unwrap();

        let mut inc = IndexStore::open(&vault.index_db_path()).unwrap();
        let st = inc.sync_vault(&vault).unwrap();
        assert_eq!(st.notes_indexed, 2);
        assert_eq!(st.links_resolved, 2);

        let bl = inc.backlinks_for("folder/B.md").unwrap();
        assert_eq!(bl.len(), 1);
        assert_eq!(bl[0].src_rel_path, "A.md");

        // Remove B, re-sync, verify link becomes unresolved cleanly.
        std::fs::remove_file(vault.resolve(&b)).unwrap();
        let st2 = inc.sync_vault(&vault).unwrap();
        assert_eq!(st2.notes_removed, 1);
        assert_eq!(st2.links_resolved, 0);

        let mut full = IndexStore::open_in_memory().unwrap();
        full.rebuild_all(&vault).unwrap();
        assert_eq!(inc.list_tags().unwrap(), full.list_tags().unwrap());
    }

    #[test]
    fn loads_writing_stats_with_dates_counts_and_relation_breakdown() {
        let dir = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(dir.path(), cache.path()).unwrap();
        vault
            .write_text_atomic(
                &RelPath::parse("notes/A.md").unwrap(),
                "---\ncreated: 2026-03-13\n---\n# Alpha\n\n你好 world\n延伸:: [[B]]\n[[缺失概念]]\n",
                None,
            )
            .unwrap();
        vault
            .write_text_atomic(
                &RelPath::parse("notes/B.md").unwrap(),
                "# Beta\n\n[[A]]\n",
                None,
            )
            .unwrap();

        let mut store = IndexStore::open(&vault.index_db_path()).unwrap();
        store.sync_vault(&vault).unwrap();
        let stats = store.load_writing_stats().unwrap();
        assert_eq!(stats.notes.len(), 2);
        let a = stats
            .notes
            .iter()
            .find(|n| n.rel_path == "notes/A.md")
            .unwrap();
        assert_eq!(a.created_date.as_deref(), Some("2026-03-13"));
        assert_eq!(a.folder, "notes");
        assert!(a.char_count > 5 && a.word_count >= 3);
        assert_eq!(stats.edge_counts.relation, 1);
        assert_eq!(stats.edge_counts.wikilink, 1);
        assert_eq!(stats.edge_counts.unresolved, 1);
        assert_eq!(stats.top_relation_keys[0].key, "延伸");
        assert_eq!(stats.top_relation_keys[0].count, 1);
    }
}

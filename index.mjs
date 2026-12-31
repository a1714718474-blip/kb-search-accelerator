import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const hash = value => createHash('sha256').update(value).digest('hex');
const words = text => (text.normalize('NFKC').toLowerCase()
  .replace(/(\p{Script=Han})/gu, ' $1 ')
  .match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

function inventory(dir) {
  const files = new Map();
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith('.md')) continue;
    const s = statSync(join(dir, file.name), { bigint: true });
    files.set(file.name, [s.size, s.mtimeNs, s.ctimeNs, s.ino].join(':'));
  }
  return files;
}

function connect(file) {
  const db = new DatabaseSync(file, { timeout: 5000 });
  db.exec('PRAGMA journal_mode=WAL');
  db.exec('PRAGMA synchronous=FULL');
  db.exec([
    'CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY, stamp TEXT, generation INTEGER)',
    'CREATE TABLE IF NOT EXISTS source (id INTEGER PRIMARY KEY, name TEXT UNIQUE, stat TEXT, digest TEXT)',
    'CREATE VIRTUAL TABLE IF NOT EXISTS ft USING fts5(body, tokenize="unicode61")',
    'CREATE TABLE IF NOT EXISTS result_cache (key TEXT PRIMARY KEY, ids TEXT NOT NULL)'
  ].join(';'));
  return { db, memory: new Map(), generation: -1 };
}

function refresh(db, dir, files, stamp, meta, trace) {
  const old = new Map(db.prepare('SELECT * FROM source').all().map(s => [s.name, s]));
  const remove = db.prepare('DELETE FROM ft WHERE rowid=?');
  const save = db.prepare('INSERT INTO source(name,stat,digest) VALUES(?,?,?) ' +
    'ON CONFLICT(name) DO UPDATE SET stat=excluded.stat,digest=excluded.digest RETURNING id');
  const put = db.prepare('INSERT INTO ft(rowid,body) VALUES(?,?)');

  for (const [name, row] of old) {
    if (files.has(name)) continue;
    remove.run(row.id);
    db.prepare('DELETE FROM source WHERE id=?').run(row.id);
    trace.deleted++;
  }
  for (const [name, stat] of files) {
    const row = old.get(name);
    if (row?.stat === stat) continue;
    const body = readFileSync(join(dir, name), 'utf8');
    trace.read++;
    const digest = hash(body);
    const { id } = save.get(name, stat, digest);
    if (row?.digest === digest) continue;
    if (row) remove.run(id);
    put.run(id, words(body));
    trace.indexed++;
  }
  if (hash(JSON.stringify([...inventory(dir)])) !== stamp) throw Error('Source changed, retry');
  const changed = trace.indexed + trace.deleted > 0;
  if (changed) db.exec('DELETE FROM result_cache');
  const generation = (meta?.generation ?? 0) + Number(changed);
  db.prepare('INSERT OR REPLACE INTO meta VALUES(1,?,?)').run(stamp, generation);
  return generation;
}

function lookup(state, dir, phrase) {
  const { db, memory } = state;
  const key = hash(phrase);
  const files = inventory(dir);
  const stamp = hash(JSON.stringify([...files]));
  const trace = { files: files.size, read: 0, indexed: 0, deleted: 0, fts: 0 };
  // One transaction keeps source revisions, postings and cached row IDs consistent.
  db.exec('BEGIN IMMEDIATE');
  try {
    const meta = db.prepare('SELECT * FROM meta WHERE id=1').get();
    const generation = meta?.stamp === stamp ? meta.generation
      : refresh(db, dir, files, stamp, meta, trace);
    if (state.generation !== generation) memory.clear();
    let hits = memory.get(key);
    if (hits) {
      trace.cache = 'memory';
    } else {
      const cached = db.prepare('SELECT ids FROM result_cache WHERE key=?').get(key);
      if (cached) {
        trace.cache = 'disk';
        hits = db.prepare('SELECT s.name FROM json_each(?) j JOIN source s ON s.id=j.value ORDER BY j.key')
          .all(cached.ids).map(row => row.name);
      } else {
        trace.cache = 'miss';
        trace.fts++;
        const rows = db.prepare('SELECT s.id,s.name FROM ft JOIN source s ON s.id=ft.rowid ' +
          'WHERE ft MATCH ? ORDER BY s.name').all('"' + phrase + '"');
        hits = rows.map(row => row.name);
        db.prepare('INSERT INTO result_cache VALUES(?,?)').run(key, JSON.stringify(rows.map(r => r.id)));
      }
    }
    db.exec('COMMIT');
    state.generation = generation;
    memory.set(key, hits);
    return { hits: [...hits], trace };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function open(root, cacheDir) {
  const base = resolve(root);
  const cache = resolve(cacheDir);
  mkdirSync(cache, { recursive: true });
  const shards = new Map();
  return {
    search(section, query) {
      if (!/^[\p{L}\p{N}_-]+$/u.test(section)) throw Error('Invalid section');
      const phrase = words(query);
      if (!phrase) throw Error('Empty phrase');
      const dir = join(base, section);
      if (!shards.has(dir)) shards.set(dir, connect(join(cache, hash('v1:' + dir) + '.sqlite')));
      return lookup(shards.get(dir), dir, phrase);
    },
    close() {
      for (const { db } of shards.values()) db.close();
      shards.clear();
    }
  };
}

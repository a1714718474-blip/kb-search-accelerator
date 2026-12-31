import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const now = process.hrtime.bigint;
const ms = (end, start) => Number(end - start) / 1e6;
const script = fileURLToPath(import.meta.url);
const count = 300;

async function worker(root, mode) {
  const entry = now();
  const results = [];
  const cache = join(root, 'cache');
  const phrase = mode === 'build' ? '星图 137' : '观测 137';
  for (let i = 0; i < (mode === 'reuse' ? 7 : 1); i++) {
    const start = now();
    const engine = (await import('./index.mjs')).open(root, cache);
    const ready = now();
    try {
      const n = mode === 'reuse' && i === 0 ? 7 : 1;
      for (let j = 0; j < n; j++) {
        const t = now();
        const { hits, trace } = engine.search('sky', phrase);
        const elapsed = ms(now(), t);
        assert.deepEqual(hits, ['137.md']);
        assert.equal(trace.cache, i || mode === 'process' ? 'disk' : j ? 'memory' : 'miss');
        assert.equal(trace.fts, Number(trace.cache === 'miss'));
        assert.equal(trace.read, mode === 'build' ? count : 0);
        results.push({ phase: i ? 'reopen' : j ? 'memory' : mode,
          init: j ? 0 : ms(ready, start), search: elapsed, hits: hits.length, ...trace });
      }
    } finally {
      engine.close();
    }
  }
  console.log(JSON.stringify({ entry: String(entry), pid: process.pid, results }));
}

function demo() {
  const root = mkdtempSync(join(process.cwd(), '.kb-demo-'));
  try {
    for (const [section, label] of [['sky', '星图'], ['sea', '海图']]) {
      mkdirSync(join(root, section));
      for (let i = 0; i < count; i++) {
        writeFileSync(join(root, section, i + '.md'), '# ' + label + ' ' + i + '\n观测 ' + i + '\n');
      }
    }
    const rows = [];
    const pids = new Set();
    for (const mode of ['build', 'reuse', ...Array(6).fill('process')]) {
      const start = now();
      const result = spawnSync(process.execPath, ['--no-warnings', script, root, mode],
        { encoding: 'utf8', windowsHide: true });
      const end = now();
      if (result.error) throw result.error;
      assert.equal(result.status, 0, result.stderr);
      const { entry, pid, results } = JSON.parse(result.stdout);
      pids.add(pid);
      for (const r of results) {
        const single = mode !== 'reuse';
        const fmt = value => value.toFixed(4);
        rows.push({ phase: r.phase, pid, startup: single ? fmt(ms(BigInt(entry), start)) : '-',
          init: r.init ? fmt(r.init) : '-', search: fmt(r.search),
          total: single ? fmt(ms(end, start)) : '-', hits: r.hits, files: r.files,
          read: r.read, indexed: r.indexed, fts: r.fts, cache: r.cache });
      }
    }
    assert.equal(pids.size, 8);
    console.log('Query: 观测 137  →  sky/137.md   |   Times in ms');
    console.table(rows);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv[2]) await worker(process.argv[2], process.argv[3]);
else demo();

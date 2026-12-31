import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { open } from './index.mjs';

test('partition isolation, revision tracking and cache consistency', () => {
  const root = mkdtempSync(join(process.cwd(), '.kb-test-'));
  const a = open(root, join(root, 'index'));
  const b = open(root, join(root, 'index'));
  try {
    for (const section of ['sky', 'sea']) mkdirSync(join(root, section));
    const file = join(root, 'sky', 'a.md');
    const other = join(root, 'sky', 'b.md');
    writeFileSync(file, '北极星 Polaris');
    writeFileSync(other, '北极星');
    writeFileSync(join(root, 'sea', 'c.md'), '北极星');
    const r = a.search('sky', '北极');
    assert.deepEqual(r.hits, ['a.md', 'b.md']);
    assert.equal(r.trace.indexed, 2);
    r.hits.pop();
    assert.deepEqual(a.search('sky', '北极').hits, ['a.md', 'b.md']);
    assert.equal(b.search('sky', '北极').trace.cache, 'disk');
    assert.equal(a.search('sky', '星 POLARIS').hits.length, 1);
    assert.deepEqual(a.search('sea', '北极').hits, ['c.md']);
    assert.deepEqual(a.search('sky', '月亮').hits, []);
    assert.equal(b.search('sky', '月亮').trace.cache, 'disk');

    utimesSync(file, 1000000000, 1000000000);
    const touch = a.search('sky', '北极').trace;
    assert.equal(touch.read, 1);
    assert.equal(touch.indexed, 0);
    assert.equal(touch.cache, 'memory');

    writeFileSync(file, '月亮');
    const revised = b.search('sky', '月亮');
    assert.equal(revised.trace.indexed, 1);
    assert.equal(revised.trace.fts, 1);
    assert.deepEqual(revised.hits, ['a.md']);
    assert.deepEqual(a.search('sky', '月亮').hits, ['a.md']);
    assert.deepEqual(a.search('sky', '北极').hits, ['b.md']);
    assert.equal(a.search('sea', '北极').trace.cache, 'memory');

    renameSync(file, join(root, 'sky', 'c.md'));
    assert.deepEqual(b.search('sky', '月亮').hits, ['c.md']);
    rmSync(other);
    const deleted = a.search('sky', '北极');
    assert.equal(deleted.trace.deleted, 1);
    assert.deepEqual(deleted.hits, []);
    assert.throws(() => a.search('../', '月亮'), /Invalid section/);
    assert.throws(() => a.search('sky', '***'), /Empty phrase/);
  } finally {
    a.close();
    b.close();
    rmSync(root, { recursive: true, force: true });
  }
});

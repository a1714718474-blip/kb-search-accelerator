# KB Search Accelerator

**English** · [简体中文](README.zh-CN.md) · [MIT License](LICENSE)

Search local Markdown files with **Node.js and SQLite FTS5**. Pick a folder, search for a phrase, and get matching filenames. The index updates when files change, and repeated searches can reuse cached results even after Node exits.

No npm packages, background service, or network connection required after cloning.

## Quick start

Use **Node.js 24** with built-in SQLite and FTS5. The demo was tested on Node.js 24.24.0.

```sh
git clone https://github.com/a1714718474-blip/kb-search-accelerator.git
cd kb-search-accelerator
node demo.mjs
```

The demo creates two temporary folders with 300 synthetic Markdown files each. It searches only the astronomy folder. You should see this match followed by a timing table.

```text
Query: 观测 137  →  sky/137.md
```

The phrase means “observation 137”. Look for six `process` rows with different process IDs. Each should report `cache = disk`, `read = 0`, and `fts = 0`. The demo checks the results and removes its temporary files on exit.

Run `node --test test.mjs` to check updates, renames, deletions, empty results, and isolation between folders.

## Search your own notes

Create `notes/sky/guide.md` with the text **A field guide to the North Star**. Save this example as `search.mjs` next to [index.mjs](index.mjs) and run `node search.mjs` from the repository root.

```js
import { open } from './index.mjs';

const engine = open('./notes', './local-index');
try {
  const { hits, trace } = engine.search('sky', 'north star');
  console.log(hits);  // ['guide.md']
  console.log(trace); // file counts, index updates and cache status
} finally {
  engine.close();
}
```

Run it again without editing the file. The first run builds the index and reports `miss`. The second reports `disk`. Call the same search twice before `close()` to see a `memory` hit.

- `open(root, cacheDir)` keeps the source files and generated SQLite files in separate locations.
- `search(section, phrase)` reads only the direct `.md` children of one section under `root`. Section names can contain letters, numbers, underscores, and hyphens.
- Results are filenames sorted by name. Matching uses adjacent tokens in order. English text is matched by word, Han characters individually. Case is normalized and punctuation separates tokens.

## Benchmarks

One serial run on Windows x64 with Node.js 24.24.0 and 300 files in the selected folder. Times are in milliseconds. Repeated runs show arithmetic means. Storage, system load, and folder size affect the results.

### Cold index and first query

| Phase | Runs | Startup | Init | Search | End to end | Files read | FTS5 calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Build an empty index and search for `星图 137` | 1 | 69.38 | 5.11 | 44.12 | 127.93 | 300 | 1 |
| Existing index, first search for `观测 137` | 1 | — | 3.82 | 11.43 | — | 0 | 1 |

The first run starts with an empty index. The OS file cache stays intact. Changing the phrase for the second run isolates a result-cache miss on an existing index.

### Repeated searches for the same phrase

| Phase | Cache hits | Startup | Init | Search | End to end | Files read | FTS5 calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Same instance · memory | 6/6 | — | — | 4.02 | — | 0 | 0 |
| New instance in the same process · disk | 6/6 | — | 0.14 | 4.28 | — | 0 | 0 |
| New Node.js process · disk | 6/6 | 46.71 | 3.83 | 7.37 | 65.02 | 0 | 0 |

**Why does a 7.37 ms search take 65.02 ms from the command line?** Starting Node alone took 46.71 ms on average. Reuse a running process for a batch of queries.

- **Startup** includes launching Node and loading static imports. **Init** covers the dynamic import and `open()`.
- **Search** covers the full `search()` call, including opening the partition on first use, checking metadata, and updating the index when needed.
- **End to end** includes verification, closing the index, printing results, and exiting. Dashes mark timings that are shared or inapplicable.
- **Files read** counts Markdown bodies. Every search still checks file metadata. A `disk` hit uses the SQLite result table, whose pages may be cached by the OS.

### Earlier small-folder measurements

A separate implementation of the same approach used two source files, an existing index, and one match per query. These historical measurements are separate from the reproducible demo above.

| Scenario | Runs | Mean search (ms) | Mean end to end (ms) |
| --- | ---: | ---: | ---: |
| First query, cache miss | 1 | 7.2299 | — |
| Same instance, memory hit | 5 | 0.2200 | — |
| New instance, disk hit | 6 | 1.0184 | — |
| New process, disk hit | 6 | 4.1125 | 66.3613 |

The last group had a median search time of 2.6911 ms and one 10.9279 ms sample. Use your own workload to estimate performance.

## How it works

1. **Partition by folder.** Each section has its own SQLite file. If searches stay slow with `fts = 0`, check how many files the selected folder contains. Smaller sections reduce metadata checks.
2. **Update incrementally.** Compare filenames, sizes, timestamps, and file identifiers. Read and hash only new or changed files. A timestamp change alone preserves cached results when the content matches.
3. **Invalidate stale results.** Additions, edits, renames, and deletions update FTS5, clear that section's disk cache, and advance its generation in one transaction. Other instances discard stale memory entries on their next search.
4. **Check memory, then SQLite.** A per-instance Map stores filenames. The disk cache maps a normalized phrase digest to ordered row IDs. Both can store empty results. Only a miss in both layers runs the full-text query.
5. **Keep tokenization consistent.** Indexing and querying use the same normalization and [FTS5 unicode61 tokenizer](https://www.sqlite.org/fts5.html#unicode61_tokenizer). Change the index version prefix if you change tokenization rules.

### Operating limits

Use trusted local folders. The implementation uses [Node.js SQLite](https://nodejs.org/api/sqlite.html), WAL, and synchronous transactions. Searches within a partition serialize. The result caches have no size limit, so many distinct queries can increase memory and disk usage. Retry if files change during indexing.

**Keep generated indexes private.** The full-text table contains searchable document content. Protect SQLite and WAL files as you would the original notes.

## License

Released under the [MIT License](LICENSE). If this helped you speed up local search, a GitHub star helps others find the project.

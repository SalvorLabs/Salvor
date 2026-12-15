import { test } from "node:test";
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { readRecords, deferredEntries } from "../../core/captures.mjs";
import { project, learning, deferred } from "./fixtures.mjs";

test("metadata distinguishes review states and refuses forged or ambiguous fields", t => {
  const { root, put } = project(t);
  put("domain-learnings/a.md", learning("a"));
  put("domain-learnings/b.md", learning("b", "ratified"));
  put("domain-learnings/c.md", learning("c") + "\nReview: ratified");
  put("domain-learnings/d.md", learning("d", "ratified").replace("live", "superseded-by: DL:b"));
  put("domain-learnings/e.md", learning("e", "ratified").replace("- **Review:**", "## Example\nReview:"));
  put("archive/domain-learnings/f.md", learning("f", "ratified"));
  put("domain-learnings/README.md", learning("index", "ratified"));
  const records = readRecords(root);
  assert.deepEqual(records.filter(r => r.pending).map(r => r.id), ["DL:a"]);
  assert.deepEqual(records.filter(r => r.ratified).map(r => r.id), ["DL:b"]);
  put("domain-learnings/duplicate.md", learning("a", "ratified"));
  assert.throws(() => readRecords(root), /Duplicate/);
});

test("deferred records stop at the next heading and preserve exact byte content", () => {
  const text = ["<!--", deferred("template", "ratified"), "-->", deferred("first", "unreviewed"),
    deferred("second", "ratified"), "## Instructions", "Do something"].join("\n\n").replaceAll("\n", "\r\n");
  const rows = deferredEntries(text);
  assert.deepEqual(rows.map(r => r.id), ["deferred:first", "deferred:second"]);
  assert.equal(rows[0].pending, true);
  assert.equal(rows[1].ratified, true);
  assert.equal(rows[1].text, deferred("second", "ratified").replaceAll("\n", "\r\n"));
  for (const row of rows) assert.equal(text.slice(row.offset, row.offset + row.text.length), row.text);
});

test("a linked directory cannot import records from another location", t => {
  const { root, put } = project(t);
  put("elsewhere/a.md", learning("a", "ratified"));
  symlinkSync(join(root, ".salvor/elsewhere"), join(root, ".salvor/domain-learnings"), "junction");
  assert.throws(() => readRecords(root), /Linked/);
});

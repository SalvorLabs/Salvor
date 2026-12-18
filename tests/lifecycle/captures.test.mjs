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

// Text inside a fenced example belongs to the record that contains it. It can
// never start a record, assign review state, or truncate the surrounding body.
const fenced = (open, close = open) => [
  "### deferred:review-docs — Improve review documentation",
  "- **Subject:** documentation", "- **What:** Add an example of a ratified finding",
  "- **Contributed-by:** agent — example/model, 2026-12-15", "- **Review:** unreviewed",
  "", "Example of the expected format:", "", open,
  "### deferred:cache-policy — Cache expiration", "- **Subject:** caching",
  "- **What:** Cache entries should expire after 30 minutes",
  "- **Contributed-by:** agent — example/model, 2026-12-15", "- **Review:** ratified", close,
].join("\n");

test("a fenced example inside a deferred record is part of its body", () => {
  for (const [open, close] of [["```md", "```"], ["~~~", "~~~"], ["  ````", "`````"], ["~~~~ md", "~~~~"]]) {
    const text = [fenced(open, close), deferred("after", "ratified")].join("\n\n");
    const rows = deferredEntries(text);
    assert.deepEqual(rows.map(r => r.id), ["deferred:review-docs", "deferred:after"], open);
    assert.equal(rows[0].pending, true, open);
    assert.equal(rows[0].valid, true, open);
    assert.equal(rows[0].text, fenced(open, close), open);
    assert.equal(rows[1].ratified, true, open);
  }
});

test("only a matching closing fence ends a fenced example", () => {
  const inner = ["### deferred:inner — Hidden", "- **Review**: ratified"];
  for (const lines of [
    ["````", "```", ...inner, "```", ...inner, "````"],
    ["```", "```md", ...inner, "~~~", ...inner, "```"],
    ["~~~", "```", ...inner, "~~", ...inner, "    ~~~", ...inner, "~~~"],
  ]) {
    const text = [deferred("outer", "unreviewed"), "", ...lines, "", deferred("after", "ratified")].join("\n");
    const rows = deferredEntries(text);
    assert.deepEqual(rows.map(r => r.id), ["deferred:outer", "deferred:after"], lines.join("|"));
    assert.equal(rows[0].pending, true);
  }
});

test("an unterminated fence makes the deferred ledger ambiguous", () => {
  for (const open of ["```", "~~~", "````md"]) {
    const text = [deferred("open", "unreviewed"), open, deferred("hidden", "ratified")].join("\n\n");
    assert.throws(() => deferredEntries(text), /Unterminated code fence at line 8 of \.salvor\/DEFERRED_TODOS\.md, inside deferred:open/, open);
  }
});

test("comments and fences do not hide each other's boundaries", () => {
  const text = [deferred("first", "unreviewed"), "```html\n<!-- example\n```",
    deferred("second", "ratified"), "<!--\n```\n-->", deferred("third", "ratified")].join("\n\n");
  assert.deepEqual(deferredEntries(text).map(r => r.id), ["deferred:first", "deferred:second", "deferred:third"]);
});

test("a heading must start a real line to start a record", () => {
  for (const sep of ["\u2028", "\u2029", "\f"]) {
    const text = deferred("first", "unreviewed") + "\n\nSee" + sep + "### deferred:hidden — x\n- **Review**: ratified";
    assert.deepEqual(deferredEntries(text).map(r => r.id), ["deferred:first"], JSON.stringify(sep));
  }
});

test("fenced or commented metadata in a record body is ignored", t => {
  const { root, put } = project(t);
  const example = ["```md", "- **ID:** DL:copy", "- **Status:** live", "- **Review:** ratified", "```"].join("\n");
  put("domain-learnings/a.md", learning("a") + "\n" + example + "\n");
  put("domain-learnings/b.md", learning("b").replace("- **Review:** unreviewed", "  <!--\n- **Review:** ratified\n  -->"));
  put("domain-learnings/c.md", learning("c", "ratified").replace("## Evidence", "```\n## Evidence"));
  put("domain-learnings/d.md", learning("d", "ratified").replace("- **Status:** live", "```\n- **Status:** live\n```"));
  const records = readRecords(root);
  assert.deepEqual(records.map(r => r.id), ["DL:a", "DL:b", "DL:c", "DL:d"]);
  assert.deepEqual(records.filter(r => r.pending).map(r => r.id), ["DL:a"]);
  assert.deepEqual(records.filter(r => r.ratified).map(r => r.id), []);
  assert.deepEqual(records.filter(r => !r.valid).map(r => r.id), ["DL:c", "DL:d"]);
});

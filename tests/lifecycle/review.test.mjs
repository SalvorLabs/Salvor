import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { pending, inspect, applyReview } from "../../core/review.mjs";
import { readRecords, digest } from "../../core/captures.mjs";
import { commitChanges } from "../../core/changes.mjs";
import { project, learning, deferred } from "./fixtures.mjs";

const decision = (root, id, action = "ratify") => ({
  ...inspect(root, id), reviewer: "Local reviewer", confirmed: true, action,
});

test("ratify exactly one live submission and preserve its evidence and contributor", async t => {
  const { root, put } = project(t);
  const file = put("domain-learnings/a.md", learning("a"));
  const index = put("domain-learnings/README.md", "| today | DL:a | summary (unreviewed) |\n| today | DL:ab | (unreviewed) |\n");
  put("domain-learnings/ab.md", learning("ab"));
  const input = decision(root, "DL:a");
  const event = await applyReview(root, input);
  const result = readFileSync(file, "utf8");
  assert.equal(event.type, "review.ratified");
  assert.equal(event.digest, digest(learning("a")));
  assert.equal(event.resultingDigest, digest(result));
  assert.equal(event.from, "unreviewed");
  assert.equal(event.to, "ratified");
  assert.match(result, /Contributed-by:\*\* agent — example\/model/);
  assert.match(result, /Ratified-by:\*\* Local reviewer, \d{4}-\d\d-\d\d/);
  assert.match(result, /Verified with two readers/);
  assert.equal(readRecords(root).find(r => r.id === "DL:a").ratified, true);
  assert.match(readFileSync(index, "utf8"), /DL:a \| summary \(ratified\).*?\n.*?DL:ab \| \(unreviewed\)/);
  assert.deepEqual(pending(root).map(r => r.id), ["DL:ab"]);
  await assert.rejects(applyReview(root, input), /No pending/);
});

test("reject with a reason, retain content, leave only the archived pointer", async t => {
  const { root, put } = project(t);
  const file = put("domain-learnings/a.md", learning("a"));
  const input = decision(root, "DL:a", "reject");
  await assert.rejects(applyReview(root, input), /reason/);
  const event = await applyReview(root, { ...input, reason: "Out of scope" });
  assert.equal(event.type, "review.rejected");
  const archived = readFileSync(join(root, event.resultingPath), "utf8");
  assert.match(archived, /Rejected-by/);
  assert.match(archived, /Out of scope/);
  assert.match(archived, /Verified with two readers/);
  const stub = readFileSync(file, "utf8");
  assert.match(stub, /Archived-to/);
  assert.doesNotMatch(stub, /Separate writes/);
  assert.deepEqual(pending(root), []);
});

test("defer preserves a proposal and archive parks the exact original", async t => {
  const { root, put } = project(t);
  const content = learning("choice", "proposed").replace("DL:", "DEC:");
  const file = put("decisions/choice.md", content);
  const input = decision(root, "DEC:choice", "defer");
  const event = await applyReview(root, input);
  assert.equal(event.type, "review.deferred");
  assert.equal(event.from, event.to);
  assert.equal(readFileSync(file, "utf8"), content);
  const parked = await applyReview(root, { ...input, action: "archive" });
  assert.equal(parked.type, "review.archived");
  assert.equal(readFileSync(join(root, parked.resultingPath), "utf8"), content);
  assert.equal(pending(root).length, 0);
});

test("deferred review edits only the selected entry and preserves line endings", async t => {
  const { root, put } = project(t);
  const text = [deferred("one", "unreviewed"), deferred("two", "unreviewed"), "## Notes\nEnd"].join("\n\n").replaceAll("\n", "\r\n");
  const file = put("DEFERRED_TODOS.md", text);
  const one = decision(root, "deferred:one");
  await applyReview(root, one);
  assert.ok(readFileSync(file, "utf8").endsWith(text.slice(text.indexOf("### deferred:two"))));
  await applyReview(root, { ...decision(root, "deferred:two", "reject"), reason: "Duplicate" });
  assert.match(readFileSync(file, "utf8"), /Ratified-by/);
  const archive = readFileSync(join(root, ".salvor/archive/DEFERRED_TODOS.md"), "utf8");
  assert.match(archive, /deferred:two/);
  assert.doesNotMatch(archive, /deferred:one/);
});

test("refuse changed content, unknown actions, missing confirmation and invalid reviewer fields", async t => {
  const { root, put } = project(t);
  const file = put("domain-learnings/a.md", learning("a"));
  const input = decision(root, "DL:a");
  for (const patch of [{ reviewer: "x\nReview: ratified" }, { confirmed: false }, { action: "other" }, { path: "elsewhere" }]) {
    await assert.rejects(applyReview(root, { ...input, ...patch }));
  }
  writeFileSync(file, learning("a") + "More evidence");
  await assert.rejects(applyReview(root, input), /Stale/);
  assert.equal(readFileSync(file, "utf8"), learning("a") + "More evidence");
});

test("a previously occupied archive target is never overwritten", async t => {
  const { root, put } = project(t);
  const file = put("domain-learnings/a.md", learning("a"));
  const target = put("archive/domain-learnings/a.md", "original");
  await assert.rejects(applyReview(root, decision(root, "DL:a", "archive")), /already contains/);
  assert.equal(readFileSync(target, "utf8"), "original");
  assert.equal(readFileSync(file, "utf8"), learning("a"));
});

test("conflicting writes roll back and release the local review lock", t => {
  const { root, put } = project(t);
  const file = put("domain-learnings/a.md", "before");
  const change = { path: ".salvor/domain-learnings/a.md", before: "before", after: "after" };
  assert.throws(() => commitChanges(root, [change, change], () => {}), /Concurrent/);
  assert.equal(readFileSync(file, "utf8"), "before");
  assert.equal(existsSync(join(root, ".salvor/.review.lock")), false);
});

test("CLI lists and inspects but refuses a piped decision", t => {
  const { root, put } = project(t);
  const file = put("domain-learnings/a.md", learning("a"));
  const cli = fileURLToPath(new URL("../../core/review.mjs", import.meta.url));
  const run = verb => spawnSync(process.execPath, [cli, verb, root, "DL:a"], { input: "Reviewer\nratify\nDL:a\n", encoding: "utf8" });
  assert.equal(JSON.parse(run("list").stdout)[0].id, "DL:a");
  assert.equal(JSON.parse(run("inspect").stdout).digest, digest(learning("a")));
  assert.match(run("review").stderr, /interactive local terminal/);
  assert.equal(readFileSync(file, "utf8"), learning("a"));
});

test("all protocol surfaces require one human decision and define the same lifecycle transitions", () => {
  for (const file of ["SETUP_PROMPT.md", "RULES.md", "example-project/RULES.md"]) {
    const doc = readFileSync(new URL("../../" + file, import.meta.url), "utf8");
    assert.match(doc, /Refuse a changed digest, duplicate ID/);
    assert.match(doc, /Never let an agent, tool exposed to a model or remote API ratify/);
    for (const event of ["capture.created", "review.ratified", "review.rejected", "review.deferred", "review.archived"]) {
      assert.ok(doc.includes("`" + event + "`"));
    }
  }
});

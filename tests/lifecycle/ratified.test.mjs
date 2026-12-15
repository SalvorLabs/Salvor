import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { listRatified, fetchRatified, inferenceContext } from "../../core/ratified.mjs";
import { project, learning, deferred } from "./fixtures.mjs";

test("rank eligible records before applying the context limit and cite the live source", t => {
  const { root, put } = project(t);
  put("domain-learnings/ignored.md", learning("ignored", "unreviewed", "storage example hidden"));
  const reviewed = learning("approved", "ratified", "Storage uses snapshots")
    .replace("**Review:** ratified", "**Review:** ratified\n- **Ratified-by:** Reviewer, 2026-11-03");
  put("domain-learnings/approved.md", reviewed);
  put("decisions/b.md", learning("b", "ratified", "Preserve originals").replace("DL:", "DEC:"));
  put("domain-learnings/old.md", learning("old", "ratified").replace("live", "superseded-by: DL:approved"));
  put("domain-learnings/legacy.md", learning("legacy").replace(/- \*\*Contributed-by:.*\n- \*\*Review:.*/, ""));
  const [hit] = inferenceContext(root, "storage", 1);
  assert.equal(hit.id, "DL:approved");
  assert.equal(hit.reviewer, "Reviewer, 2026-11-03");
  assert.equal(hit.path, ".salvor/domain-learnings/approved.md");
  assert.equal(hit.text, reviewed);
  assert.match(hit.contributor, /example\/model/);
  assert.equal(fetchRatified(root, "DEC:b").reviewer, null);
  assert.equal(fetchRatified(root, "DL:ignored"), null);
  assert.deepEqual(listRatified(root).map(r => r.id), ["DEC:b", "DL:approved"]);
  assert.deepEqual(listRatified(root, "hidden"), []);
  assert.deepEqual(inferenceContext(root, "  "), []);
  assert.deepEqual(inferenceContext(root, "unrelated"), []);
  assert.throws(() => inferenceContext(root, "storage", -1));
});

test("re-read after a change of review state, including a direct fetch", t => {
  const { root, put } = project(t);
  const save = state => put("domain-learnings/a.md", learning("a", state));
  for (const state of ["unreviewed", "ratified", "rejected", "archived", "proposed", "unknown"]) {
    save(state);
    assert.equal(Boolean(fetchRatified(root, "DL:a")), state === "ratified");
    assert.equal(inferenceContext(root, "storage").length, state === "ratified" ? 1 : 0);
  }
});

test("CLI scopes each deferred entry independently and leaves the ledger unchanged", t => {
  const { root, put } = project(t);
  const text = deferred("one", "ratified") + "\n\n" + deferred("hidden", "unreviewed");
  const file = put("DEFERRED_TODOS.md", text);
  const cli = fileURLToPath(new URL("../../core/ratified.mjs", import.meta.url));
  for (const [verb, ...args] of [["list"], ["fetch", "deferred:one"], ["search", "storage"], ["context", "storage"]]) {
    const result = execFileSync(process.execPath, [cli, verb, root, ...args], { encoding: "utf8" });
    assert.match(result, /deferred:one/);
    assert.doesNotMatch(result, /hidden/);
  }
  assert.equal(readFileSync(file, "utf8"), text);
});

test("installer, live rules and example teach the same eligibility and citation requirements", () => {
  for (const file of ["SETUP_PROMPT.md", "RULES.md", "example-project/RULES.md"]) {
    const doc = readFileSync(new URL("../../" + file, import.meta.url), "utf8");
    assert.match(doc, /live captures with `Review: ratified`/);
    assert.match(doc, /cite its ID and path/);
    assert.match(doc, /submit changed claims for fresh human review/);
  }
});

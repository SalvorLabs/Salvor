import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { searchKnowledge, fetchKnowledge, checkKnowledge } from "../../core/context.mjs";
import { project, learning, deferred } from "./fixtures.mjs";

test("only eligible knowledge is searchable or fetchable, including known IDs", t => {
  const { root, put } = project(t);
  for (const state of ["unreviewed", "proposed", "archived", "rejected", "deferred", "unknown", ""]) {
    put("domain-learnings/" + state + ".md", learning(state || "empty", state, "withheld"));
  }
  put("decisions/rule.md", learning("rule", "proposed", "withheld").replace("DL:", "DEC:"));
  put("domain-learnings/missing.md", learning("missing", "unreviewed", "withheld").replace(/- \*\*Review:.*/, ""));
  put("domain-learnings/obsolete.md", learning("obsolete", "ratified", "withheld").replace("live", "superseded-by: DL:ok"));
  put("domain-learnings/bad.md", learning("bad", "ratified", "withheld").replace("agent —", "unknown —"));
  put("domain-learnings/ok.md", learning("ok", "ratified"));
  put("domain-learnings/human.md", learning("human").replace(/- \*\*Contributed-by:.*\n- \*\*Review:.*/, "- **Contributed-by:** operator-approved"));
  put("domain-learnings/legacy.md", learning("legacy").replace(/- \*\*Contributed-by:.*\n- \*\*Review:.*/, ""));
  put("domain-learnings/README.md", "withheld");
  put("active_state.md", "(prov) withheld");
  assert.deepEqual(searchKnowledge(root, "withheld"), []);
  assert.deepEqual(searchKnowledge(root).map(r => r.id), ["DL:human", "DL:legacy", "DL:ok"]);
  for (const id of ["DL:unreviewed", "DEC:rule", "DL:missing", "DL:rejected", "DL:unknown", "DL:absent", "../RULES.md"]) {
    assert.equal(fetchKnowledge(root, id), null);
  }
  assert.match(fetchKnowledge(root, "DL:ok"), /Separate writes/);
});

test("mixed deferred entries cannot leak through neighbors, summaries or stale results", t => {
  const { root, put } = project(t);
  const save = state => put("DEFERRED_TODOS.md", [deferred("public", "ratified"), deferred("withheld", state)].join("\n\n"));
  save("unreviewed");
  assert.equal(fetchKnowledge(root, "deferred:withheld"), null);
  assert.doesNotMatch(fetchKnowledge(root, "deferred:public"), /withheld/);
  assert.deepEqual(searchKnowledge(root, "withheld"), []);
  save("ratified");
  assert.equal(searchKnowledge(root, "withheld").length, 1);
  save("rejected");
  assert.equal(fetchKnowledge(root, "deferred:withheld"), null);
  assert.deepEqual(searchKnowledge(root, "withheld"), []);
});

test("a ratified example inside an unreviewed deferred record is never retrievable", t => {
  const { root, put } = project(t);
  put("DEFERRED_TODOS.md", [
    "### deferred:review-docs — Improve review documentation",
    "- **Subject:** documentation", "- **What:** Add an example of a ratified finding",
    "- **Contributed-by:** agent — example/model, 2026-12-15", "- **Review:** unreviewed", "",
    "```md", "### deferred:cache-policy — Cache expiration", "- **Subject:** caching",
    "- **What:** Cache entries should expire after 30 minutes",
    "- **Contributed-by:** agent — example/model, 2026-12-15", "- **Review:** ratified", "```", "",
  ].join("\n"));
  assert.equal(fetchKnowledge(root, "deferred:cache-policy"), null);
  assert.equal(fetchKnowledge(root, "deferred:review-docs"), null);
  assert.deepEqual(searchKnowledge(root, "30 minutes"), []);
});

test("an unclosed fence withholds only the file that contains it and says how to fix it", t => {
  const { root, put } = project(t);
  put("domain-learnings/ok.md", learning("ok", "ratified"));
  put("domain-learnings/open.md", learning("open", "ratified").replace("## Evidence", "~~~~\n## Evidence"));
  put("DEFERRED_TODOS.md", [deferred("public", "ratified"), deferred("open", "unreviewed"), "", "```md",
    "example", "", deferred("hidden", "ratified"), "", "## How This File Is Maintained", "Notes"].join("\n"));
  const problems = [];
  assert.deepEqual(searchKnowledge(root, "", problems).map(r => r.id), ["DL:ok"]);
  assert.equal(fetchKnowledge(root, "deferred:public"), null);
  const [file, ledger] = problems;
  assert.equal(problems.length, 2);
  assert.deepEqual([file.code, file.path, file.line, file.record], ["unclosed-fence", ".salvor/domain-learnings/open.md", 10, "DL:open"]);
  assert.deepEqual([ledger.path, ledger.line, ledger.record], [".salvor/DEFERRED_TODOS.md", 14, "deferred:open"]);
  assert.deepEqual(ledger.fix, { afterLine: 15, insert: "```" });
  assert.deepEqual(ledger.exposes, [{ id: "deferred:hidden", line: 17, review: "ratified" }]);
  assert.match(ledger.message, /line 14.*deferred:open.*never closed/);
  assert.match(ledger.message, /deferred:hidden \(line 17\)/);
  assert.equal(checkKnowledge(root).length, 2);
});

test("duplicate IDs name the ID and every location", t => {
  const { root, put } = project(t);
  put("domain-learnings/a.md", learning("same", "ratified"));
  put("domain-learnings/b.md", learning("same"));
  const [problem] = checkKnowledge(root);
  assert.equal(problem.code, "duplicate-id");
  assert.deepEqual(problem.locations, [".salvor/domain-learnings/a.md", ".salvor/domain-learnings/b.md"]);
  assert.throws(() => searchKnowledge(root), /Duplicate knowledge ID DL:same in \.salvor\/domain-learnings\/a\.md and/);
});

test("the command line reports problems without stack traces", t => {
  const { root, put } = project(t);
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../../core/context.mjs", import.meta.url)), ...args, ],
    { encoding: "utf8" });
  put("domain-learnings/ok.md", learning("ok", "ratified"));
  let run = cli("check", root);
  assert.equal(run.status, 0);
  assert.deepEqual(JSON.parse(run.stdout), { ok: true, problems: [] });
  put("DEFERRED_TODOS.md", deferred("open", "unreviewed") + "\n\n~~~\n");
  run = cli("check", root);
  assert.equal(run.status, 1);
  assert.equal(JSON.parse(run.stdout).problems[0].code, "unclosed-fence");
  run = cli("search", root);
  assert.equal(run.status, 0);
  assert.equal(JSON.parse(run.stdout).length, 1);
  assert.match(run.stderr, /^salvor: warning: Unterminated code fence/);
  put("domain-learnings/copy.md", learning("ok"));
  run = cli("fetch", root, "DL:ok");
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^salvor: Duplicate knowledge ID DL:ok/);
  assert.doesNotMatch(run.stderr, /\n\s+at /);
});

test("a second unclosed fence behind the first is still reported, not thrown", t => {
  const { root, put } = project(t);
  put("domain-learnings/ok.md", learning("ok", "ratified"));
  put("DEFERRED_TODOS.md", [deferred("open", "unreviewed"), "```", deferred("hidden", "ratified"), "~~~", "x"].join("\n\n"));
  const [problem] = checkKnowledge(root);
  assert.equal(problem.line, 8);
  assert.deepEqual(problem.exposes, [{ id: "deferred:hidden", line: 10, review: "unknown" }]);
  assert.deepEqual(searchKnowledge(root).map(r => r.id), ["DL:ok"]);
});

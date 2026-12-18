import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { searchKnowledge, fetchKnowledge, checkKnowledge } from "../../core/context.mjs";
import { closeFence } from "../../core/captures.mjs";

const script = fileURLToPath(new URL("../../core/context.mjs", import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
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
  assert.deepEqual(file.fix, { afterLine: 12, insert: "~~~~" });
  assert.equal(file.file, join(realpathSync(root), ".salvor", "domain-learnings", "open.md"));
  assert.deepEqual([ledger.path, ledger.line, ledger.record], [".salvor/DEFERRED_TODOS.md", 14, "deferred:open"]);
  // The fence closes after the swallowed entry, so the example stays an example.
  assert.deepEqual(ledger.fix, { afterLine: 22, insert: "```" });
  assert.deepEqual(ledger.keeps, [{ id: "deferred:hidden", line: 17, review: "ratified", operational: true }]);
  assert.deepEqual(ledger.exposes, []);
  const path = join(realpathSync(root), ".salvor", "DEFERRED_TODOS.md");
  assert.ok(ledger.message.startsWith(`Unterminated code fence at line 14 of ${path}, inside deferred:open.\n` +
    "Until it is fixed, 3 deferred findings are unavailable for processing: deferred:public, deferred:open, deferred:hidden."));
  assert.deepEqual(ledger.withheld, ["deferred:public", "deferred:open", "deferred:hidden"]);
  assert.equal(file.scope, "Until it is fixed, domain learning DL:open is unavailable for processing.");
  const check = `node "${script}" check "${realpathSync(root)}"`;
  assert.deepEqual(ledger.steps, [`Open ${path}.`,
    "Add a new line containing only ``` after line 22, so it becomes line 23.",
    "Save the file. No restart is needed. Salvor reads the file again on every check.",
    `Confirm the fix by running:\n${check}\nIt prints "The knowledge check is clean." when the fix worked.`]);
  assert.ok(ledger.message.endsWith("To fix it yourself:\n1. " + ledger.steps.join("\n2. ").replace(/\n2\. (?=Save)/, "\n3. ").replace(/\n2\. (?=Confirm)/, "\n4. ")));
  assert.ok(ledger.message.includes(`Proposed: close the fence after line 22 of ${path}.`));
  assert.match(ledger.message, /This keeps deferred:hidden \(line 17, ratified\) inside the example\. If it is a real entry, close the fence before line 17 instead\./);
  assert.ok(ledger.message.includes(`To fix it automatically and re-run the knowledge check, run:\nnode "${script}" fix "${realpathSync(root)}" ".salvor/DEFERRED_TODOS.md" 14 22\n\nTo fix it yourself:`));
  assert.equal(checkKnowledge(root).length, 2);
});

test("duplicate IDs name the ID and every location", t => {
  const { root, put } = project(t);
  put("domain-learnings/a.md", learning("same", "ratified"));
  put("domain-learnings/b.md", learning("same"));
  const [problem] = checkKnowledge(root);
  assert.equal(problem.code, "duplicate-id");
  assert.deepEqual(problem.locations, [".salvor/domain-learnings/a.md", ".salvor/domain-learnings/b.md"]);
  const dir = join(realpathSync(root), ".salvor", "domain-learnings");
  assert.deepEqual(problem.files, [join(dir, "a.md"), join(dir, "b.md")]);
  assert.throws(() => searchKnowledge(root), new RegExp("^Error: Duplicate knowledge ID DL:same in " +
    join(dir, "a.md").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " and "));
});

test("the command line reports problems without stack traces", t => {
  const { root, put } = project(t);
  put("domain-learnings/ok.md", learning("ok", "ratified"));
  let run = cli("check", root);
  assert.equal(run.status, 0);
  assert.equal(run.stdout, "The knowledge check is clean.\n");
  run = cli("check", root, "--json");
  assert.deepEqual(JSON.parse(run.stdout), { ok: true, problems: [] });
  put("DEFERRED_TODOS.md", deferred("open", "unreviewed") + "\n\n~~~\n");
  run = cli("check", root);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /^The knowledge check found 1 problem\.\n\nUnterminated code fence at line 8 of /);
  run = cli("check", root, "--json");
  assert.equal(JSON.parse(run.stdout).problems[0].code, "unclosed-fence");
  run = cli("search", root);
  assert.equal(run.status, 0);
  assert.equal(JSON.parse(run.stdout).length, 1);
  assert.match(run.stderr, /^salvor: warning: Unterminated code fence/);
  run = cli("fix", root, ".salvor/DEFERRED_TODOS.md", "8", "8");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Closed the code fence after line 8 of .*DEFERRED_TODOS\.md\.\nThe knowledge check is clean\. Clear to proceed\.\n$/);
  assert.match(readFileSync(join(root, ".salvor", "DEFERRED_TODOS.md"), "utf8"), /~~~\n~~~\n$/);
  run = cli("fix", root, ".salvor/DEFERRED_TODOS.md", "8", "8");
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^salvor: The file changed since the check, so nothing was edited\. Run the check again\.\n$/);
  run = cli("fix", root, "../outside.md", "1", "1");
  assert.equal(run.status, 2);
  put("domain-learnings/copy.md", learning("ok"));
  run = cli("fetch", root, "DL:ok");
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^salvor: Duplicate knowledge ID DL:ok/);
  assert.doesNotMatch(run.stderr, /\n\s+at /);
});

test("a proposal that would expose entries warns about each one", t => {
  const { root, put } = project(t);
  put("DEFERRED_TODOS.md", [deferred("open", "unreviewed"), "```", deferred("example", "ratified"),
    deferred("real", "ratified"), deferred("draft", "unreviewed")].join("\n\n"));
  const [problem] = checkKnowledge(root);
  assert.equal(problem.fix.afterLine, 15);
  assert.deepEqual(problem.keeps.map(h => h.id), ["deferred:example"]);
  assert.deepEqual(problem.exposes, [
    { id: "deferred:real", line: 17, review: "ratified", operational: true },
    { id: "deferred:draft", line: 24, review: "unreviewed", operational: false },
  ]);
  assert.match(problem.message, /Warning: This would expose deferred:real \(line 17, ratified\) as operational knowledge\. If this entry is part of the example, close the fence after the example instead\./);
  assert.match(problem.message, /Warning: This would expose deferred:draft \(line 24, unreviewed\) as a separate record\./);
});

test("the fix closes one fence at a time and the next check reports what remains", t => {
  const { root, put } = project(t);
  put("DEFERRED_TODOS.md", [deferred("open", "unreviewed"), "```", deferred("a", "ratified"),
    deferred("b", "ratified"), "~~~", "x"].join("\n\n"));
  const [problem] = checkKnowledge(root);
  assert.equal(problem.line, 8);
  assert.deepEqual(problem.exposes, [{ id: "deferred:b", line: 17, review: "ratified", operational: false }]);
  closeFence(root, problem.path, problem.line, problem.fix.afterLine);
  const [next] = checkKnowledge(root);
  assert.deepEqual([next.line, next.record, next.insert ?? next.fix.insert], [25, "deferred:b", "~~~"]);
});

test("a path with shell-special characters gets no command", t => {
  const root = mkdtempSync(join(tmpdir(), "salvor-$HOME-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".salvor"));
  writeFileSync(join(root, ".salvor", "DEFERRED_TODOS.md"), deferred("open", "unreviewed") + "\n\n```\n");
  const [problem] = checkKnowledge(root);
  assert.equal(problem.command, null);
  assert.equal(problem.checkCommand, null);
  assert.match(problem.message, /no automatic fix is offered\.\n\nTo fix it yourself:\n1\. Open [\s\S]*\n4\. Ask Salvor to run the knowledge check again to confirm the fix\.$/);
});

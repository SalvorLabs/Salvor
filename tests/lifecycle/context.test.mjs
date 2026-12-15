import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKnowledge, fetchKnowledge } from "../../core/context.mjs";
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

// Operational read boundary for structured records, separate from human review.
import { pathToFileURL } from "node:url";
import { inspectKnowledge, readRecords } from "./captures.mjs";

function eligible(row) {
  if (!row.live) return false;
  if (row.agent) return row.ratified;
  const f = row.fields;
  if (f.review || f["ratified-by"]) return false;
  if (f["contributed-by"] === "operator-approved") return true;
  // Older, human-gated records predate provenance. Never treat a broken
  // agent header, an ambiguous stub or a proposal as a legacy approval.
  return !f["contributed-by"] && Boolean(f.subject && (f.claim || f.what)) &&
    !/[-_]AGENT[-_]|provisional|\(prov\)|proposed by agent|unreviewed/i.test(row.path + "\n" + row.text);
}

function operational(root, problems) {
  return readRecords(root, problems).filter(eligible);
}

// Read-only. Reports unclosed fences and duplicate IDs with a proposed fix;
// it never changes a file.
export function checkKnowledge(root) {
  return inspectKnowledge(root).problems;
}

export function searchKnowledge(root, query = "", problems = []) {
  const needle = query.trim().toLowerCase();
  return operational(root, problems).filter(r => r.text.toLowerCase().includes(needle))
    .map(r => ({ id: r.id, path: r.path, claim: r.fields.claim ?? r.fields.what, review: r.fields.review ?? "operator-approved" }));
}

export function fetchKnowledge(root, id, problems = []) {
  // A denied ID is indistinguishable from an unknown ID.
  return operational(root, problems).find(r => r.id === id)?.text ?? null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , command, root, value] = process.argv;
  try {
    if (!root || !["search", "fetch", "check"].includes(command) || (command === "fetch" && !value)) {
      throw new Error("Usage: node core/context.mjs search PROJECT [QUERY] | fetch PROJECT ID | check PROJECT");
    }
    if (command === "check") {
      const problems = checkKnowledge(root);
      console.log(JSON.stringify({ ok: !problems.length, problems }));
      if (problems.length) process.exitCode = 1;
    } else {
      const problems = [];
      const result = command === "search" ? searchKnowledge(root, value, problems) : fetchKnowledge(root, value, problems);
      for (const problem of problems) console.error("salvor: warning: " + problem.message);
      console.log(JSON.stringify(result));
      if (result === null) process.exitCode = 1;
    }
  } catch (error) {
    console.error("salvor: " + error.message);
    process.exitCode = 2;
  }
}

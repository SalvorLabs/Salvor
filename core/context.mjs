// Operational read boundary for structured records, separate from human review.
import { pathToFileURL } from "node:url";
import { readRecords } from "./captures.mjs";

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

function operational(root) {
  return readRecords(root).filter(eligible);
}

export function searchKnowledge(root, query = "") {
  const needle = query.trim().toLowerCase();
  return operational(root).filter(r => r.text.toLowerCase().includes(needle))
    .map(r => ({ id: r.id, path: r.path, claim: r.fields.claim ?? r.fields.what, review: r.fields.review ?? "operator-approved" }));
}

export function fetchKnowledge(root, id) {
  // A denied ID is indistinguishable from an unknown ID.
  return operational(root).find(r => r.id === id)?.text ?? null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , command, root, value] = process.argv;
  if (!root || !["search", "fetch"].includes(command) || (command === "fetch" && !value)) {
    throw new Error("Usage: node core/context.mjs search PROJECT [QUERY] | fetch PROJECT ID");
  }
  const result = command === "search" ? searchKnowledge(root, value) : fetchKnowledge(root, value);
  console.log(JSON.stringify(result));
  if (result === null) process.exitCode = 1;
}

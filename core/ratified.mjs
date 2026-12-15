import { pathToFileURL } from "node:url";
import { readRecords } from "./captures.mjs";

function source(row) {
  return {
    id: row.id, path: row.path, review: row.fields.review,
    contributor: row.fields["contributed-by"], reviewer: row.fields["ratified-by"] ?? null,
    subject: row.fields.subject ?? "", claim: row.fields.claim ?? row.fields.what ?? "",
  };
}

// Read afresh for each operation. Never use an earlier search hit as permission
// to fetch a body or let a high-scoring pending entry displace an approved one.
function current(root) {
  return readRecords(root).filter(row => row.ratified).map(row => ({ ...source(row), text: row.text }));
}

function matches(root, query) {
  const tokens = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  if (query.trim() && !tokens.size) return [];
  return current(root).map(doc => {
    const subject = doc.subject.toLowerCase();
    const claim = doc.claim.toLowerCase();
    const text = doc.text.toLowerCase();
    let score = 0;
    for (const term of tokens) {
      if (subject.includes(term)) score += 4;
      if (claim.includes(term)) score += 2;
      if (text.includes(term)) score++;
    }
    return { doc, score };
  }).filter(x => !tokens.size || x.score > 0)
    .sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id))
    .map(x => x.doc);
}

export function listRatified(root, query = "") {
  return matches(root, query).map(({ text, ...summary }) => summary);
}

export function fetchRatified(root, id) {
  return current(root).find(doc => doc.id === id) ?? null;
}

export function inferenceContext(root, query, limit = 5) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Expected a positive result limit");
  if (!query?.trim()) return [];
  return matches(root, query).slice(0, limit);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , command, root, value] = process.argv;
  if (!root || !["list", "search", "fetch", "context"].includes(command) || (command !== "list" && !value)) {
    throw new Error("Usage: node core/ratified.mjs list PROJECT | search PROJECT QUERY | fetch PROJECT ID | context PROJECT QUERY");
  }
  const result = command === "fetch" ? fetchRatified(root, value)
    : command === "context" ? inferenceContext(root, value) : listRatified(root, value);
  console.log(JSON.stringify(result, null, 2));
  if (result === null) process.exitCode = 1;
}

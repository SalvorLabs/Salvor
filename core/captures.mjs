// Markdown is the source of truth. Read each entry separately, including in a
// multi-entry file. Consumers must never put the entire review queue in context.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

export const digest = text => "sha256:" + createHash("sha256").update(text).digest("hex");
export const ledger = ".salvor/DEFERRED_TODOS.md";
const folders = { decisions: ["DEC"], "domain-learnings": ["DL", "LF"], postmortems: ["PM"] };

// Paths are computed from the project root and directory listing, never an ID.
// Reject links, including links in intermediate directories and archive targets.
export function projectPath(root, relative) {
  let path = realpathSync(root);
  if (!relative.startsWith(".salvor/")) throw new Error("Expected a project knowledge path");
  for (const part of relative.split("/")) {
    if (!part || part === "." || part === ".." || part.includes("\\")) throw new Error("Invalid path");
    path = join(path, part);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Linked knowledge path");
  }
  return path;
}

export function readText(root, relative) {
  const path = projectPath(root, relative);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error("Expected a regular file");
  return readFileSync(path, "utf8");
}

// Only the opening metadata block can assign review state. A quoted example
// or field inside the body must never ratify an artifact.
function record(path, text, offset = 0, entryId) {
  const fields = Object.create(null);
  let valid = true;
  let reviewLine;
  let inHeader = true;
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (i === 0 && /^#/.test(line)) continue;
    if (!line.trim()) {
      if (Object.keys(fields).length) inHeader = false;
      continue;
    }
    const match = /^\s*(?:[-*]\s+)?(?:\*\*)?([a-z][a-z -]*?)(?:\*\*)?\s*:(?:\*\*)?\s*(.*?)\s*$/i.exec(line);
    if (!match) {
      if (/^\s*[-* ]*(?:review|contributed-by|status|ratified-by|rejected-by)\b/i.test(line)) valid = false;
      if (!/^\s/.test(line)) inHeader = false;
      continue;
    }
    const key = match[1].trim().toLowerCase();
    if (!["id", "review", "status", "contributed-by", "ratified-by", "rejected-by", "archived-to",
          "what", "subject", "claim", "evidence"].includes(key)) continue;
    if (!inHeader || key in fields || !match[2]) valid = false;
    if (key === "review") reviewLine = i;
    fields[key] = match[2];
  }
  const id = entryId ?? fields.id;
  if (!id || !/^(DL|DEC|LF|PM|deferred):[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return null;
  if (entryId ? fields.id && fields.id !== id : !folders[path.split("/")[1]].includes(id.split(":")[0])) valid = false;
  const contributor = fields["contributed-by"];
  const agent = /^agent\s+(?:—|-|:)\s*\S/i.test(contributor ?? "");
  const review = fields.review;
  const live = valid && (fields.status === "live" || (entryId && !fields.status)) &&
    !fields["archived-to"] && !fields["rejected-by"];
  const pending = Boolean(live && agent && !fields["ratified-by"] &&
    (id.startsWith("DEC:") ? review === "proposed" : review === "unreviewed") && !id.startsWith("PM:"));
  const ratified = Boolean(live && agent && review === "ratified" && !id.startsWith("PM:"));
  return { id, path, text, fields, offset, reviewLine, pending, ratified, valid, live: Boolean(live), agent };
}

export function deferredEntries(text) {
  // Preserve offsets in the original file, including CRLFs and commented templates.
  const masked = text.replace(/<!--[\s\S]*?(?:-->|$)/g, s => s.replace(/[^\r\n]/g, " "));
  const headings = [...masked.matchAll(/^#{1,3}[ \t]+.*$/gm)];
  return headings.flatMap((heading, i) => {
    const id = /^###[ \t]+(deferred:[a-z0-9-]+)(?:\s|$)/.exec(heading[0])?.[1];
    if (!id) return [];
    const block = text.slice(heading.index, headings[i + 1]?.index).trimEnd();
    return record(ledger, block, heading.index, id) ?? [];
  });
}

export function readRecords(root) {
  const entries = [];
  for (const folder of Object.keys(folders)) {
    const dir = projectPath(root, ".salvor/" + folder);
    if (!lstatSync(dir, { throwIfNoEntry: false })) continue;
    for (const name of readdirSync(dir).sort()) {
      if (!/\.md$/i.test(name) || /^readme\.md$/i.test(name)) continue;
      const path = ".salvor/" + folder + "/" + name;
      const row = record(path, readText(root, path));
      if (row) entries.push(row);
    }
  }
  entries.push(...deferredEntries(readText(root, ledger) ?? ""));
  const ids = new Set();
  for (const entry of entries) {
    if (ids.has(entry.id)) throw new Error("Duplicate knowledge ID. Reconcile before use.");
    ids.add(entry.id);
  }
  return entries;
}

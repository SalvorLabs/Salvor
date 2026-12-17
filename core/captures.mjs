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

// Split lines as CommonMark does: only CR, LF and CRLF end a line.
function lines(text) {
  const rows = [];
  const pattern = /([^\r\n]*)(\r\n|\r|\n|$)/y;
  for (let start = 0; ;) {
    pattern.lastIndex = start;
    const [all, line, end] = pattern.exec(text);
    rows.push({ start, line });
    if (!end) return rows;
    start += all.length;
  }
}

// Report what a reader sees on each line. HTML comments become spaces, so
// offsets stay exact. Fenced code is marked and never read as structure.
// Openers are accepted at any indentation, but closers only where CommonMark
// accepts them. When the two disagree, more text is hidden, not less.
export function scanMarkdown(text) {
  let fence = null;
  let opened;
  let comment = false;
  const rows = lines(text).map(({ start, line }, index) => {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = null;
      return { start, line, visible: "", fenced: true };
    }
    const open = !comment && /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      fence = open[1];
      opened = index + 1;
      return { start, line, visible: "", fenced: true };
    }
    let visible = "";
    for (let rest = line; rest;) {
      const at = rest.indexOf(comment ? "-->" : "<!--");
      if (at < 0) {
        visible += comment ? " ".repeat(rest.length) : rest;
        break;
      }
      const end = at + (comment ? 3 : 4);
      visible += comment ? " ".repeat(end) : rest.slice(0, at) + " ".repeat(4);
      rest = rest.slice(end);
      comment = !comment;
    }
    return { start, line, visible, fenced: false };
  });
  return { rows, unterminated: Boolean(fence), fence, openLine: fence ? opened : undefined };
}

const recordHeading = /^###[ \t]+(deferred:[a-z0-9-]+)(?:\s|$)/;

// Describe an unclosed fence so a person can fix it. The fix is a proposal
// only: closing a fence early can turn example text into a live record, so
// callers must show it and list what it would expose before anyone applies it.
function unclosedFence(path, text, scanned, record) {
  const { rows, openLine, fence } = scanned;
  const hidden = rows.slice(openLine).flatMap((row, i) => {
    const id = path === ledger && recordHeading.exec(row.line)?.[1];
    return id ? [{ id, line: openLine + 1 + i }] : [];
  });
  let afterLine = (hidden[0]?.line ?? rows.length + 1) - 1;
  while (afterLine > openLine && !rows[afterLine - 1].line.trim()) afterLine--;
  const fixed = [...rows.slice(0, afterLine).map(r => r.line), fence, ...rows.slice(afterLine).map(r => r.line)].join("\n");
  let exposed;
  try {
    exposed = path === ledger ? deferredEntries(fixed) : [];
  } catch {
    exposed = null; // Another unclosed fence follows. Report the first one.
  }
  const exposes = hidden.map(({ id, line }) =>
    ({ id, line, review: exposed ? exposed.find(e => e.id === id)?.fields.review ?? "none" : "unknown" }));
  const where = path + " line " + openLine + (record ? " in " + record : "");
  const message = "Unterminated code fence at " + where + ": the fence is never closed. " +
    (path === ledger ? "Every deferred entry is withheld" : "This record is withheld") + " until it is fixed. " +
    (hidden.length ? "Entries inside the open fence: " + hidden.map(h => h.id + " (line " + h.line + ")").join(", ") + ". " : "") +
    "Add a closing " + fence + " line where the example ends. Proposed: after line " + afterLine + ".";
  return { code: "unclosed-fence", path, line: openLine, record, message, fix: { afterLine, insert: fence }, exposes };
}

const lineOf = (text, offset) => lines(text.slice(0, offset)).length;

// Only the opening metadata block can assign review state. A quoted example
// or field inside the body must never ratify an artifact.
function record(path, text, offset = 0, entryId) {
  const fields = Object.create(null);
  const scanned = scanMarkdown(text);
  let valid = !scanned.unterminated;
  let reviewLine;
  let inHeader = true;
  for (const [i, { visible: line, fenced }] of scanned.rows.entries()) {
    if (fenced) {
      inHeader = false;
      continue;
    }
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
  // Headings in comments or fenced examples belong to the surrounding record.
  const scanned = scanMarkdown(text);
  const headings = scanned.rows.filter(row => !row.fenced && /^#{1,3}[ \t]/.test(row.visible));
  if (scanned.unterminated) {
    const owner = headings.filter(h => h.start < scanned.rows[scanned.openLine - 1].start).at(-1);
    throw new Error(unclosedFence(ledger, text, scanned, owner && recordHeading.exec(owner.visible)?.[1]).message);
  }
  return headings.flatMap((heading, i) => {
    const id = recordHeading.exec(heading.visible)?.[1];
    if (!id) return [];
    const block = text.slice(heading.start, headings[i + 1]?.start).trimEnd();
    return record(ledger, block, heading.start, id) ?? [];
  });
}

// Read every record and report problems instead of throwing. An unclosed
// fence withholds only the file that contains it; other records stay usable.
export function inspectKnowledge(root) {
  const entries = [];
  const problems = [];
  for (const folder of Object.keys(folders)) {
    const dir = projectPath(root, ".salvor/" + folder);
    if (!lstatSync(dir, { throwIfNoEntry: false })) continue;
    for (const name of readdirSync(dir).sort()) {
      if (!/\.md$/i.test(name) || /^readme\.md$/i.test(name)) continue;
      const path = ".salvor/" + folder + "/" + name;
      const text = readText(root, path);
      const row = record(path, text);
      const scanned = scanMarkdown(text);
      if (scanned.unterminated) problems.push(unclosedFence(path, text, scanned, row?.id));
      if (row) entries.push(row);
    }
  }
  const text = readText(root, ledger) ?? "";
  try {
    for (const row of deferredEntries(text)) entries.push({ ...row, line: lineOf(text, row.offset) });
  } catch (error) {
    if (!/^Unterminated code fence/.test(error.message)) throw error;
    const scanned = scanMarkdown(text);
    const owner = scanned.rows.slice(0, scanned.openLine - 1)
      .filter(r => !r.fenced && recordHeading.test(r.visible)).at(-1);
    problems.push(unclosedFence(ledger, text, scanned, owner && recordHeading.exec(owner.visible)[1]));
  }
  const seen = new Map();
  for (const entry of entries) seen.set(entry.id, [...(seen.get(entry.id) ?? []), entry]);
  for (const [id, copies] of seen) {
    if (copies.length < 2) continue;
    const locations = copies.map(e => e.path + (e.line ? " line " + e.line : ""));
    problems.push({ code: "duplicate-id", id, locations,
      message: "Duplicate knowledge ID " + id + " in " + locations.join(" and ") +
        ". Keep one copy, or give one a new slug, then reconcile (RULES §10.2). Reads stop until it is fixed." });
  }
  return { entries, problems };
}

// A duplicate ID still stops the read. Other problems are reported, and the
// affected records are already withheld.
export function readRecords(root, problems = []) {
  const knowledge = inspectKnowledge(root);
  problems.push(...knowledge.problems);
  const duplicate = knowledge.problems.find(p => p.code === "duplicate-id");
  if (duplicate) throw new Error(duplicate.message);
  return knowledge.entries;
}

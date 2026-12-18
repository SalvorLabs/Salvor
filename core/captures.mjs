// Markdown is the source of truth. Read each entry separately, including in a
// multi-entry file. Consumers must never put the entire review queue in context.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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

const anyHeading = /^#{1,3}[ \t]/;
const kinds = { DL: "domain learning", LF: "learned failure", DEC: "decision", PM: "postmortem", deferred: "deferred finding" };
// Characters that a double-quoted argument does not protect in every shell.
const shellSpecial = /["$`%!\r\n]/;

// Describe an unclosed fence so a person can fix it, with the full path and
// a command that closes it and re-runs the check. By default the fence closes
// after the first entry it swallowed, which treats that entry as part of the
// example and exposes nothing. Any entry the proposal would expose is named,
// with its review state, before anyone applies it.
function unclosedFence(path, text, scanned, owner, root) {
  const { rows, openLine, fence } = scanned;
  const raw = rows.map(row => row.line);
  const isLedger = path === ledger;
  const hidden = isLedger ? raw.slice(openLine).flatMap((line, i) => {
    const id = recordHeading.exec(line)?.[1];
    return id ? [{ id, line: openLine + 1 + i }] : [];
  }) : [];
  const nextHeading = after => {
    const index = raw.findIndex((line, i) => i + 1 > after && anyHeading.test(line));
    return index < 0 ? raw.length + 1 : index + 1;
  };
  let afterLine = (isLedger ? nextHeading(hidden[0]?.line ?? openLine) : raw.length + 1) - 1;
  while (afterLine > openLine && !raw[afterLine - 1].trim()) afterLine--;
  const describe = ({ id, line }) => {
    const row = record(ledger, raw.slice(line - 1, nextHeading(line) - 1).join("\n"), 0, id);
    return { id, line, review: row?.fields.review ?? "none", operational: Boolean(row && eligible(row)) };
  };
  const keeps = hidden.filter(h => h.line <= afterLine).map(describe);
  const exposes = hidden.filter(h => h.line > afterLine).map(describe);
  const file = root ? join(root, ...path.split("/")) : path;
  const args = root && [fileURLToPath(new URL("./context.mjs", import.meta.url)), root, path];
  // A trailing backslash would escape the closing quote on Windows.
  const safe = args && !args.some(arg => shellSpecial.test(arg) || arg.endsWith("\\"));
  const command = safe ? `node "${args[0]}" fix "${args[1]}" "${args[2]}" ${openLine} ${afterLine}` : null;
  const checkCommand = safe ? `node "${args[0]}" check "${args[1]}"` : null;
  // Everything the fence makes unavailable, so the operator can judge the gap.
  const withheld = isLedger
    ? [...rows.slice(0, openLine - 1).flatMap(r => r.fenced ? [] : recordHeading.exec(r.visible)?.[1] ?? []),
       ...hidden.map(h => h.id)]
    : owner ? [owner] : [];
  const kind = id => kinds[id.split(":")[0]];
  const scope = isLedger
    ? withheld.length
      ? `Until it is fixed, ${withheld.length} deferred finding${withheld.length === 1 ? " is" : "s are"} unavailable ` +
        `for processing: ${withheld.join(", ")}.`
      : `Until it is fixed, deferred findings in ${file} are unavailable for processing.`
    : owner ? `Until it is fixed, ${kind(owner)} ${owner} is unavailable for processing.`
      : `Until it is fixed, the record in ${file} is unavailable for processing.`;
  const steps = [
    `Open ${file}.`,
    `Add a new line containing only ${fence} after line ${afterLine}, so it becomes line ${afterLine + 1}.`,
    "Save the file. No restart is needed. Salvor reads the file again on every check.",
    checkCommand
      ? `Confirm the fix by running:\n${checkCommand}\nIt prints "The knowledge check is clean." when the fix worked.`
      : "Ask Salvor to run the knowledge check again to confirm the fix.",
  ];
  const label = h => `${h.id} (line ${h.line}, ${h.review})`;
  const message = [
    `Unterminated code fence at line ${openLine} of ${file}${owner ? `, inside ${owner}` : ""}.\n${scope}`,
    `Proposed: close the fence after line ${afterLine} of ${file}.`,
    ...keeps.map(h => `This keeps ${label(h)} inside the example. ` +
      `If it is a real entry, close the fence before line ${h.line} instead.`),
    ...exposes.map(h => `Warning: This would expose ${label(h)} ` +
      `${h.operational ? "as operational knowledge" : "as a separate record"}. ` +
      "If this entry is part of the example, close the fence after the example instead."),
    command ? `To fix it automatically and re-run the knowledge check, run:\n${command}`
      : root ? "The path contains shell-special characters, so no automatic fix is offered." : null,
    "To fix it yourself:\n" + steps.map((step, i) => `${i + 1}. ${step}`).join("\n"),
  ].filter(Boolean).join("\n\n");
  return { code: "unclosed-fence", path, file, line: openLine, record: owner, scope, withheld, message,
    fix: { afterLine, insert: fence }, keeps, exposes, command, steps, checkCommand };
}

// Apply a proposed fix: insert the closing fence after afterLine. Refuses if
// the file no longer has an unclosed fence opened at openLine, so a stale
// command never edits a file that changed after the check.
export function closeFence(root, path, openLine, afterLine) {
  if (path !== ledger && !/^\.salvor\/(?:decisions|domain-learnings|postmortems)\/[^/]+\.md$/i.test(path)) {
    throw new Error("Expected a knowledge file under .salvor/");
  }
  const text = readText(root, path);
  if (text === null) throw new Error("No such file: " + join(realpathSync(root), ...path.split("/")));
  const scanned = scanMarkdown(text);
  if (!scanned.unterminated || scanned.openLine !== openLine || !Number.isInteger(afterLine) ||
      afterLine < openLine || afterLine > scanned.rows.length) {
    throw new Error("The file changed since the check, so nothing was edited. Run the check again.");
  }
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";
  const next = scanned.rows[afterLine];
  const updated = next ? text.slice(0, next.start) + scanned.fence + eol + text.slice(next.start)
    : text + eol + scanned.fence + eol;
  writeFileSync(projectPath(root, path), updated);
  return join(realpathSync(root), ...path.split("/"));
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

// Operational eligibility. Search, fetch and the fix preview share this rule.
export function eligible(row) {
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
  const base = realpathSync(root);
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
      if (scanned.unterminated) problems.push(unclosedFence(path, text, scanned, row?.id, base));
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
    problems.push(unclosedFence(ledger, text, scanned, owner && recordHeading.exec(owner.visible)[1], base));
  }
  const seen = new Map();
  for (const entry of entries) seen.set(entry.id, [...(seen.get(entry.id) ?? []), entry]);
  for (const [id, copies] of seen) {
    if (copies.length < 2) continue;
    const locations = copies.map(e => e.path + (e.line ? " line " + e.line : ""));
    const files = copies.map(e => (e.line ? `line ${e.line} of ` : "") + join(base, ...e.path.split("/")));
    problems.push({ code: "duplicate-id", id, locations, files,
      message: "Duplicate knowledge ID " + id + " in " + files.join(" and ") +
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

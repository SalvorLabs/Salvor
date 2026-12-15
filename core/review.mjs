// Local operator workflow. Never expose review writes as model tools.
import { existsSync, realpathSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { digest, ledger, readRecords, readText } from "./captures.mjs";
import { commitChanges } from "./changes.mjs";

export function pending(root) {
  return readRecords(root).filter(row => row.pending);
}

export function inspect(root, id) {
  const row = pending(root).find(entry => entry.id === id);
  if (!row) throw new Error("No pending capture with that ID");
  return { ...row, digest: digest(row.text) };
}

function identify(value, label) {
  if (typeof value !== "string" || !value.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new Error("Expected a single line for " + label);
  }
  return value.trim();
}

function updateIndex(root, row, next, changes) {
  const path = row.path.replace(/[^/]+$/, "README.md");
  const before = readText(root, path);
  if (!before) return;
  const after = before.split("\n").map(line => {
    if (!line.startsWith("|") || !line.split("|").some(cell => cell.trim() === row.id)) return line;
    if (next !== "ratified") return "| " + row.id + " | archived |";
    return line.replace(/\((?:unreviewed|proposed)\)/g, "(ratified)");
  }).join("\n");
  if (before !== after) changes.push({ path, before, after });
}

function decision(root, row, action, reviewer, reason, at) {
  const from = row.fields.review;
  const to = { ratify: "ratified", reject: "rejected", defer: from, archive: "archived" }[action];
  const event = {
    type: "review." + (action === "defer" ? "deferred" : to), at, id: row.id,
    actor: { type: "human", id: reviewer }, from, to, path: row.path, digest: row.digest,
    ...(reason ? { reason } : {}),
  };
  const changes = [];
  if (action === "defer") return { changes, event };

  const before = readText(root, row.path);
  const entry = row.path === ledger;
  if (before.slice(row.offset, row.offset + row.text.length) !== row.text || (!entry && before !== row.text)) {
    throw new Error("Capture changed during review");
  }
  const nl = row.text.includes("\r\n") ? "\r\n" : "\n";
  let result = row.text;
  if (action !== "archive") {
    const lines = row.text.split(nl);
    const by = action === "ratify" ? "Ratified-by" : "Rejected-by";
    lines.splice(row.reviewLine, 1, "- **Review:** " + to, "- **" + by + ":** " + reviewer + ", " + at.slice(0, 10),
      ...(action === "reject" ? ["- **Rejection reason:** " + reason] : []));
    result = lines.join(nl);
    if (action === "ratify") {
      // Only replace known scaffold markers, never edit a user's hypothesis or evidence.
      result = result.replace(/^# Decision \(PROPOSED by agent\): /, "# Decision (ratified): ")
        .replace(/^> \*\*Review: (?:unreviewed|proposed)\*\* — (?:hypothesis, not invariant \(RULES §10\.5\)\. Cite this provenance when acting on it;|an agent-filed proposal\. It is NOT governing rationale until a human ratifies it)\r?\n> (?:it never relaxes a rule and never overrides ratified knowledge\.|\(RULES §10\.5\)\. Treat the invariant below as a hypothesis\.)$/m, "> **Review: ratified** — limited to the reviewed claim and evidence.")
        .replace(/^Provisional — awaiting operator ratification via the Brain Audit \(RULES §10\.3 \/ §10\.5\)\.$/m, "Ratified by human review.");
    }
  }

  let replacement = result;
  if (action !== "ratify") {
    const path = row.path.replace(".salvor/", ".salvor/archive/");
    const prior = readText(root, path);
    if (prior !== null && (!entry || prior.split(/\r?\n/).some(l => l.split(/\s+/)[1] === row.id))) {
      throw new Error("Archive destination already contains this capture");
    }
    const after = entry ? (prior ?? "# Archived deferred findings") + nl + nl + result + nl : result;
    changes.push({ path, before: prior, after });
    event.resultingPath = path;
    replacement = [entry ? "### " + row.id + " — Archived" : "- **ID:** " + row.id,
      "- **Status:** archived", "- **Review:** archived", "- **Archived-to:** " + path].join(nl) + (entry ? "" : nl);
  }
  if (!entry) updateIndex(root, row, to, changes);
  event.resultingDigest = digest(result);
  const after = before.slice(0, row.offset) + replacement + before.slice(row.offset + row.text.length);
  changes.push({ path: row.path, before, after });
  return { changes, event };
}

// Only a trusted distribution can supply an extension. Never load code from
// the project being reviewed. A failed preparation must abort the whole edit.
const extension = new URL("./lifecycle-extension.mjs", import.meta.url);
export async function applyReview(root, input) {
  if (input.confirmed !== true) throw new Error("Explicit human confirmation required");
  if (!["ratify", "reject", "defer", "archive"].includes(input.action)) throw new Error("Unknown review action");
  const reviewer = identify(input.reviewer, "reviewer");
  const reason = input.action === "reject" ? identify(input.reason, "rejection reason") : undefined;
  const row = inspect(root, input.id);
  if (row.digest !== input.digest || row.path !== input.path) throw new Error("Stale review. Inspect the current capture.");
  const { event, changes } = decision(root, row, input.action, reviewer, reason, new Date().toISOString());
  const extra = existsSync(extension) ? (await import(extension)).prepare(root, event) : [];
  commitChanges(root, [...extra, ...changes], () => {
    const now = inspect(root, input.id);
    if (now.digest !== row.digest || now.path !== row.path) throw new Error("Capture changed during review");
  });
  return event;
}

async function main([verb, project, id]) {
  if (!project || !["list", "inspect", "review"].includes(verb) || (verb !== "list" && !id)) {
    throw new Error("Usage: node core/review.mjs list PROJECT | inspect PROJECT ID | review PROJECT ID");
  }
  const root = realpathSync(project);
  if (verb === "list") {
    console.log(JSON.stringify(pending(root).map(r => ({ id: r.id, state: r.fields.review, contributor: r.fields["contributed-by"] })), null, 2));
    return;
  }
  const row = inspect(root, id);
  if (verb === "inspect") {
    console.log(JSON.stringify({ project: root, path: row.path, digest: row.digest, text: row.text }, null, 2));
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("Review requires an interactive local terminal");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log(JSON.stringify({ root, path: row.path, id, digest: row.digest }));
    console.log(row.text.replace(/[\p{Cc}\p{Cf}]/gu, c => c === "\n" ? c : JSON.stringify(c).slice(1, -1).replace(c, "�")));
    const reviewer = identify(await rl.question("Reviewer name (attribution only): "), "reviewer");
    const action = (await rl.question("Type ratify, reject, defer, archive or cancel: ")).trim();
    if (action === "cancel") return;
    const reason = action === "reject" ? await rl.question("Reason: ") : undefined;
    const confirmed = await rl.question("Confirm " + action + " as " + reviewer + " by typing the displayed ID: ");
    if (confirmed !== id) throw new Error("Review cancelled");
    const result = await applyReview(root, { ...row, action, reviewer, reason, confirmed: true });
    console.log(result.type, id, "Inspect the working tree before committing.");
  } finally {
    rl.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}

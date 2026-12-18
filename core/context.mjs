// Operational read boundary for structured records, separate from human review.
import { pathToFileURL } from "node:url";
import { closeFence, eligible, inspectKnowledge, readRecords } from "./captures.mjs";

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

function report(problems) {
  if (!problems.length) return "The knowledge check is clean.";
  const count = problems.length === 1 ? "1 problem" : problems.length + " problems";
  return `The knowledge check found ${count}.\n\n` + problems.map(p => p.message).join("\n\n---\n\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , command, root, value] = process.argv;
  try {
    const usage = "Usage: node core/context.mjs search PROJECT [QUERY] | fetch PROJECT ID | check PROJECT [--json]" +
      " | fix PROJECT FILE OPEN_LINE AFTER_LINE";
    if (!root || !["search", "fetch", "check", "fix"].includes(command) || (command === "fetch" && !value) ||
        (command === "fix" && process.argv.length !== 7)) {
      throw new Error(usage);
    }
    if (command === "fix") {
      // Close the fence, then re-run the health check so the result is confirmed.
      const [openLine, afterLine] = process.argv.slice(5).map(Number);
      const file = closeFence(root, value, openLine, afterLine);
      console.log(`Closed the code fence after line ${afterLine} of ${file}.`);
      const problems = checkKnowledge(root);
      if (problems.length) {
        console.log(report(problems));
        process.exitCode = 1;
      } else {
        console.log("The knowledge check is clean. Clear to proceed.");
      }
    } else if (command === "check") {
      // Text for people by default; agents may ask for JSON.
      const problems = checkKnowledge(root);
      console.log(value === "--json" ? JSON.stringify({ ok: !problems.length, problems }) : report(problems));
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

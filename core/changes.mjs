import { mkdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { projectPath, readText } from "./captures.mjs";

function replace(root, change, reverse = false) {
  const { path } = change;
  const before = reverse ? change.after : change.before;
  const after = reverse ? change.before : change.after;
  const file = projectPath(root, path);
  if (readText(root, path) !== before) throw new Error("Concurrent change to " + path);
  if (after === null) return unlinkSync(file);
  mkdirSync(dirname(file), { recursive: true });
  if (before === null) {
    writeFileSync(file, after, { flag: "wx", mode: 0o600 });
    return;
  }
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, after, { flag: "wx", mode: statSync(file).mode & 0o777 });
    if (readText(root, path) !== before) throw new Error("Concurrent change to " + path);
    renameSync(tmp, file);
  } finally {
    try { unlinkSync(tmp); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

// Serialize cooperating reviewers. Individual replacements are atomic. Restore
// earlier files on failure only if they still match what this process wrote.
export function commitChanges(root, changes, validate) {
  const lock = projectPath(root, ".salvor/.review.lock");
  const done = [];
  writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  try {
    validate();
    for (const change of changes) {
      if (readText(root, change.path) !== change.before) throw new Error("Concurrent change to " + change.path);
    }
    for (const change of changes) {
      replace(root, change);
      done.push(change);
    }
  } catch (error) {
    const failures = [];
    for (const change of done.reverse()) {
      try { replace(root, change, true); } catch (e) { failures.push(e); }
    }
    if (failures.length) throw new AggregateError([error, ...failures], "Incomplete recovery. Inspect the working tree.");
    throw error;
  } finally {
    unlinkSync(lock);
  }
}

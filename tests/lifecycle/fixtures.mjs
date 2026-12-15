import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function project(t) {
  const root = mkdtempSync(join(tmpdir(), "salvor-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, text) => {
    const file = join(root, ".salvor", path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  return { root, put };
}

export function learning(id, review = "unreviewed", claim = "Separate writes from reads") {
  return [
    "# Example", "", "- **ID:** DL:" + id, "- **Status:** live",
    "- **Subject:** storage", "- **Claim:** " + claim,
    "- **Contributed-by:** agent — example/model, 2026-10-21", "- **Review:** " + review,
    "", "## Evidence", "Verified with two readers.", "",
  ].join("\n");
}

export function deferred(id, review) {
  return [
    "### deferred:" + id + " — Follow up",
    "- **What**: Measure " + id, "- **Subject**: storage", "- **Evidence**: two measurements",
    "- **Contributed-by**: agent — example/model, 2026-10-21", "- **Review**: " + review,
  ].join("\n");
}

# 2026-12-17 — LF — Trust decisions must parse Markdown as a reader sees it

- **ID:** LF:markdown-record-boundaries
- **Subject:** core, review-boundary, markdown-parsing, security, captures
- **Claim:** Code that derives record boundaries or review state from Markdown must ignore fenced code and comments, and any disagreement with the rendered view must hide text, never create a record.
- **Evidence date:** 2026-12-17
- **Contributed-by:** operator-approved
- **Status:** live

## Hypothesis

Splitting `DEFERRED_TODOS.md` on heading lines with a raw-text regex, after
masking HTML comments, is enough to give each deferred entry its own review
state.

## Evidence

A reviewer on PR #41 placed a fenced Markdown example inside an unreviewed
deferred entry. The example contained its own `### deferred:` heading and a
`Review: ratified` field. The reader split it into a second record, which
search and fetch returned as ratified knowledge. Nobody had submitted or
reviewed that record. The same parser feeds PRs #42 and #43, where an embedded
heading could also truncate the content shown for review or moved into the
archive.

Related views of the same text disagreed in three places:

- Headings inside backtick or tilde fences started records.
- JavaScript's multiline `^` treats U+2028 and U+2029 as line starts, but
  CommonMark does not, so a heading could hide mid-line.
- Metadata inside an indented HTML comment could fill a missing header field.

## Verdict

**Falsified.** A regex over raw text is not a record parser. The fix scans the
document once, line by line, tracking comments and fences together. Fenced and
commented lines never start a record or set metadata. Fence openers are
accepted at any indentation but closers only where CommonMark accepts them, so
a mismatch merges text into the surrounding record instead of splitting it. An
unterminated fence stops the ledger read, and makes a single-file record
invalid.

Apply the same rule to any feature that turns Markdown into trust or
eligibility decisions, including new capture classes, archive moves, review
queues, indexes and external readers:

1. Reuse `scanMarkdown` in `core/captures.mjs` rather than matching structure
   with a new regex.
2. Fail closed. Over-hiding may withhold a record, but it must never promote
   one.
3. Test embedded examples that carry review metadata, in backtick and tilde
   fences, nested fence lengths, closers with info strings, unterminated
   fences, comments and Unicode line separators.

The invariant is that content inside an unreviewed contribution never
qualifies as ratified knowledge on its own.

## Cross-links

- Fix: commit `0d17af7` on `bug/p0-unratified-knowledge` (PR #41)
- Regression tests: `tests/lifecycle/captures.test.mjs`, `tests/lifecycle/context.test.mjs`
- Registry entry: `.salvor/DOMAIN_REF.md` → `LF:markdown-record-boundaries`
- Consumer rule: `core/CLAUDE.md`, L1 `## LEARNED FAILURES` line
- Policy: `docs/REVIEW_BOUNDARY.md`, RULES §10.5

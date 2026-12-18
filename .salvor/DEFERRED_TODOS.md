# Deferred TODOs

Out-of-scope findings intentionally not addressed when they surfaced: real, but not worth derailing their originating task. Severity reflects impact if left for roughly six months, not whether something is broken today. See `RULES.md` §7.

<!-- Template for new entries (self-allocating slug ID — never a sequential number; RULES §10.1):

### deferred:<kebab-slug> — <short title>
- **Subject**: <tags: system / vendor / component the finding is about>
- **Where**: <file / location>
- **What**: <the issue>
- **Severity**: <Low | Medium | High>
- **Suggested fix**: <actionable suggestion>
- **Why deferred**: <why it was safe to skip now>
-->

### deferred:one-file-per-deferred-entry — Store each deferred finding in its own file
- **Subject**: core, review-boundary, captures, deferred-ledger
- **Where**: `.salvor/DEFERRED_TODOS.md`, `core/captures.mjs`, RULES §7 and §10.7
- **What**: The deferred ledger is the only file that holds many records. One unclosed code fence or other structural mistake withholds every deferred finding until someone fixes it. Decisions and domain learnings already use one file per record, which limits the same mistake to one record.
- **Severity**: Medium
- **Suggested fix**: Move each entry to `.salvor/deferred/<slug>.md` with the same ID and header, keep `DEFERRED_TODOS.md` as an index of IDs, and migrate existing ledgers with an itemized, operator-approved upgrade step.
- **Why deferred**: It changes the protocol layout, the installer, the example project and every existing ledger. The §10.7 knowledge check covers the immediate risk.
- **Contributed-by**: operator-approved

## How This File Is Maintained

1. When an entry is fixed, delete it and reference the stable slug ID in the fixing commit (`closes deferred:<slug>`).
2. When a new out-of-scope risk appears, prompt per `RULES.md` §7 and add it only after approval.
3. When impact becomes urgent, promote it to a real ticket and link back.

# Review an agent capture

Ask Salvor to list pending IDs for human review, inspect one artifact
and verify its evidence. Decide on one ID at a time. The existing Brain
Audit question still accepts yes, no or archive. To defer, leave that
item unanswered and in the queue.

## Optional local terminal workflow

Run from a trusted Salvor checkout with Node 22 or later. Supply the target
project explicitly. The one-shot setup prompt works without this helper.

```sh
node core/review.mjs list /path/to/project
node core/review.mjs inspect /path/to/project DL:example
node core/review.mjs review /path/to/project DL:example
```

Check the displayed checkout, ID, path and entire record. Enter your name,
choose an action and type the same ID to confirm. The name provides local
attribution. Review writes require an interactive human terminal. Never
offer them to a model or a remote caller.

| Action | Effect |
| --- | --- |
| `ratify` | Add `Ratified-by` and mark the reviewed claim ratified. |
| `reject` | Require a reason, preserve the original with reviewer attribution in the archive and leave an ID pointer. |
| `defer` | Leave the submission untouched and available for later review. |
| `archive` | Park the unchanged submission outside the queue. |
| `cancel` | Stop without changing the project. |

A changed record or ambiguous ID requires a fresh inspection. An accepted
decision covers only the evidence shown. Inspect the resulting diff, including
indexes and links, and commit it yourself. Review changes never authorize
an unrelated edit or a wider claim.

## Local integrity

The command checks the current record digest and refuses conflicting edits.
It serializes cooperating reviews, replaces files individually and attempts
rollback on failure. A process crash can interrupt a multi-file change.
If `.salvor/.review.lock` remains, verify that no reviewer is active, inspect
the affected files and restore or finish that single review before removing
the stale lock. Never discard unrelated edits.

The optional distribution extension next to the trusted helper can prepare
additional file changes from an in-memory review transition. Its preparation
must succeed before any review edits are applied. No code is loaded from the
project supplied on the command line.

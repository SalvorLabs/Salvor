# Protect operational context

A pending agent contribution belongs in human review. Filter before ranking
or producing titles, snippets, counts, recommendations or direct ID results.
Returning a caveat alongside a claim still exposes it to the model.

| Source | Eligible for ordinary use |
| --- | --- |
| Live agent capture with explicit human ratification | Yes, within its reviewed scope |
| Unreviewed, proposed or deferred review | No |
| Rejected, archived, superseded or ambiguous capture | No |
| Existing approved human entry or valid legacy human record | Yes |

The optional reader runs from a trusted Salvor checkout with Node 22 or
later. Pass the target project root explicitly.

```sh
node core/context.mjs search ./example-project "copies"
node core/context.mjs fetch ./example-project DEC:store-returns-copies
node core/context.mjs check ./example-project
```

Search and fetch read structured artifacts and individual deferred entries
on every call. A denied fetch returns the same result as an unknown ID.
There is no raw-path fallback. The reader excludes indexes and arbitrary
free text. A duplicate ID stops the read until it is reconciled.
Headings and fields inside HTML comments or fenced code blocks belong to
the surrounding entry. They never start a record or set its review state.

An unclosed fence withholds only the file that contains it: the whole
deferred ledger, or one artifact. Other records stay available, and search
and fetch print a warning that names the file, line and record. The `check`
command reports these problems and duplicate IDs as JSON with a proposed
fix. It never changes a file. Agents run it at session start and after each
capture, and ask before applying a fix (RULES §10.7). Never apply the fix
automatically. Closing a fence too early can turn example text into a live
record.

The one-shot installer still works without Node. For a project with the same
beta stamp, explicitly request a repair of the §10.5 instructions. Review
previously generated L1, summaries and indexes before letting agents use
them again. Quarantine old provisional excerpts and rebuild only from eligible
records with operator approval. Keep the original captures for review.

These rules govern use of knowledge. Agents with unrestricted file access
can still open Markdown directly. Use the filtered reader for operational
access, keep the review workflow separate and restrict raw file access
where enforced isolation is necessary. External readers must enforce
the same policy before constructing their own context.

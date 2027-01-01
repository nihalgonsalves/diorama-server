---
name: review-changes
description:
  Review a finished change to diorama-server for bugs, simplifications, security, comments, and
  docs. Use after implementing a change, before committing it or opening a pull request.
---

# Review changes

Find the comparison base first: uncommitted work against `HEAD`, or a branch against its merge base
with `main`. Give every reviewer the same base.

Run each review in a subagent if you can. If you don't have a skill named here, do that review
yourself from its description.

1. **Simplification**, with `simplify`: reuse of existing code, needless complexity, and wasted
   work. Finish this first, because it edits the change.
2. **Bugs**, with `code-review`: incorrect behaviour that the change adds, and broken AGENTS.md
   rules.
3. **Security**, with `security-audit` in diff review mode. Do this only if the change affects an
   entry point, a trust boundary, sign-in, access, or content isolation. Check the promises in
   [the security model](../../../apps/server/content/docs/explanation/self-hosting/security.mdx)
   that the change can affect, and say which ones you checked.
4. **Comments**, against the comment rules in [AGENTS.md](../../../AGENTS.md): prefer a clearer name
   to a comment, and delete before you reword. A smaller model is enough.
5. **Docs**, with `review-docs`. Do this only if the change touches the docs, or changes something
   that they describe.

Fix the findings you confirm, then rerun only the tests that the fixes affect. Report what you
fixed, what you left and why, and any review you skipped.

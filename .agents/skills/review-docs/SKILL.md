---
name: review-docs
description:
  Review whether readers can use, understand, and trust the documentation for diorama-server. Use
  when asked to review docs, or after changes to docs, READMEs, the page guide, or the behaviour
  they describe.
---

# Review docs

Report findings without editing. Start with the requested pages or the change under review. For a
code change, find the affected instructions, examples, and promises even if no prose changed. Read
each relevant page in full and follow the links a reader would need.

## Start with the reader

What brought them here? What can they reasonably know already? What should they be able to do,
decide, look up, or explain when they leave? Read just the title and headings first. Could someone
arriving from search find the right answer?

A person using a diorama may have no programming experience or contact with the operator. Someone
evaluating a deployment has different questions from someone recovering one. For a README, start
with what a newcomer to that project or directory needs.

When reviewing the whole documentation set, pick a few common or consequential tasks for each
audience. Start at the README or docs home and follow each task through to a result the reader can
verify. Flag missing guidance even if every existing page is accurate. Distinguish an answer that's
hard to find from one that's missing.

## Try the page

Use the [Diátaxis](https://diataxis.fr/) questions that fit each part of the page, including pages
outside the four docs directories.

- **Tutorials.** Follow the example with only the stated prerequisites. Does the reader achieve
  something useful, see progress, and know what they've learned?
- **How-to guides.** Walk through the task. Are decisions and warnings early enough? Can the reader
  recognise success and recover from likely failures? If choosing between options, can they tell
  which fits and when none does?
- **Reference.** Look up a plausible question. Is the answer easy to find, precise, and complete?
  Check defaults, units, exceptions, and examples where relevant.
- **Explanation.** Can the reader predict what happens in a new situation? Look for missing reasons,
  unclear distinctions, and examples that suggest the wrong conclusion.

For apps/server/src/mcp/page-guide.md, try a representative task as an agent. Can it combine the
instructions and examples into a working page with the intended access to data? People also read
this guide as Writing pages.

Consider adding an example, moving a warning, or splitting a page before polishing sentences. Keep
detail that helps readers understand consequences. Move or cut distractions.

## Check what the visuals teach

Read the page without its illustrations. Can readers still find the controls, follow the steps, and
understand the consequences? Screen readers skip the interface inside `<Example>` but can read its
caption. For pages with custom components, check **View as Markdown** too. It omits examples and
screenshots.

Check that readers can copy what they need to paste elsewhere, such as prompts, commands, and
addresses. Flag ones that are only quoted in a sentence or list.

Where readers might struggle to recognise a control or result, consider showing it. Prefer
[examples using real components](../../../CONTRIBUTING.md#examples-in-the-docs). Suggest a
screenshot when the surrounding context matters and the components alone can't show it. Check that
existing visuals match the instructions and that alt text conveys the point of each screenshot.

## Verify the claims

Check behaviour, names, limits, defaults, and examples against the implementation. For external
behaviour, use primary sources. If code and docs disagree, either could be wrong.

- Read conditional content as both a team and a personal org where applicable. Check the sidebar,
  search, and links for the intended audience.
- Check deployment advice against the relevant organisation modes and platforms.
- Check promises against the
  [security model](../../../apps/server/content/docs/explanation/self-hosting/security.mdx).

## Report by impact

Lead with what could harm or block readers. Give the location, affected reader, consequence, and
smallest useful fix. Cite code for factual errors. For a gap, show where the reader gets stuck. For
generated text, identify the source to change.

Separate errors from suggestions. Say what you couldn't verify, including steps you only read
through. If the page works well, say so without inventing findings.

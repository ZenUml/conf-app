# CSAT claim and score follow-up

The comparison uses the earlier draft head `ad3de78c16526bfa3f1dab41433bc063346c5f06` and candidate `28bf844b41e8ab618e5d78cf763e207ba06db68f`.

In headless Storybook at 1440 × 800 with Mixpanel blocked, submit 5/5 with a comment and hold the POST open. The earlier ZenUML build stayed in the form after the deadline. The candidate showed Thanks in ZenUML and Diagramly. In the thread fixture, the opening message is outside the returned history. The earlier build attached 2/5 to the first visible user reply. Neither candidate variant attached a score to that reply.

| Fixture | Before on ZenUML | After on ZenUML | After on Diagramly |
|---|---|---|---|
| 5/5 with a pending POST | [Form remains](before-lite-slow-post.png) | [Thanks](after-lite-slow-post.png) | [Thanks](after-diagramly-slow-post.png) |
| Opening message outside the history | [Later reply with score](before-lite-long-thread.png) | [Later reply](after-lite-long-thread.png) | [Later reply](after-diagramly-long-thread.png) |

The focused regression assertions failed in five places on the previous code and all 72 tests passed on the candidate with a single Vitest worker. [Original failures](targeted-red.log) · [Candidate result](targeted-green.log) · [Browser output](storybook.log)

To reproduce, copy the candidate story fixtures into the baseline checkout and serve baseline Lite on port 6087, candidate Lite on port 6088, and candidate Diagramly on port 6089. Run `node storybook.mjs <screenshot-output-directory>` from the product checkout.

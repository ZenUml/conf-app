# Feedback visibility in the editor

[PR 1638](https://github.com/ZenUml/conf-app/pull/1638) compares c763b48b6 to 1a5753382. The tested code is a971b88cd. The last commit only updates IMPACT-MAP.md.

## Matched Storybook captures

Use Chromium at 1440×900 and 1728×1117. From a checkout with the E2E dependencies installed, start Storybook on port 6006 and use Node to run [review.cjs](review.cjs) and [error.cjs](error.cjs) from the repository root. Both scripts use only local fixtures and install the real editor Feedback host. For each BEFORE capture the probe removes the added CSS rule at runtime, matching the base behavior without changing content, focus, viewport or control positions. AFTER restores the candidate selector. These are cropped screenshots of the affected corner. [Browser observations](storybook.json) cover both sizes.

- DocumentChanges, Four Tabs and One Tab. Open Review, hit-test Publish all or Publish at the left, center and right edge, then exit with Back, Escape, Close and confirmed discard. Before the fix the right edge hit Feedback. All three points now hit the intended action. No publish click is sent.
- SwaggerEditor, Saved Document. Replace Orders API with Shipping API and repeat the single-document review. Code Panel covers a new document.
- DocumentChanges, No Changes. Select Sequence and enter malformed syntax. SwaggerEditor uses the built-in error state for a duplicate YAML mapping in this fixture. Check all three right-side actions and keyboard focus, minimize, restore, review and correction. The Sequence fixture also exercises AI Chat.

## Diagramly Forge Tunnel

[Sanitized UI observations](tunnel.json) at 1440×900. Both saved-document editors used the Vite entry with the new stylesheet. Enter invalid Sequence code or OpenAPI YAML with a missing colon. All right-side error actions received their intended hits. Feedback was hidden and unfocusable until minimization, AI Chat or correction. Close chat and restore the error to check the inverse. Open review and discard the test input. Both original sources, preferences and page versions matched, with no new draft. The probe did not publish.

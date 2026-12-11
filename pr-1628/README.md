# CSAT follow-up Storybook evidence

Compared baseline `6178526fb023026511502878e590a681d875427d` with candidate `d48271a678811b2fc43518110f00bb13902e686f` in headless Chromium at 1440 × 800. All names and addresses in the UI are fixtures. The context installed the repository's Mixpanel interception before opening any page.

For the baseline, open the Rate story, select 2 of 5, leave the comment blank, and click Send. The banner shows Thanks. On the candidate, the Initial Ask story repeats the same actions and shows the email prompt.

For the candidate, run Storybook with `PRODUCT_TYPE=lite` or `PRODUCT_TYPE=diagramly`. Open the stories under Page banner → CsatBanner. Initial Ask selects 2 and sends it. Email Saved enters `name@example.com` and presses Enter. Return Ask mounts a claimed fixture. Invalid Email enters an invalid address. Save Error simulates a rejected server response. Thanks selects 5 and sends without a comment.

All ten new screenshots show a single 45 px banner with no horizontal overflow. The existing Thanks banner remains 46 px. Confirmations and errors were observed in the rendered stories. These captures use fixture transport. Live Forge and PR staging validation are tracked in the pull request.

Run the included capture script from the candidate checkout. With Lite Storybook on port 6066, Diagramly on 6067 and the baseline Lite Storybook on 6068, run `CSAT_CAPTURE_BASELINE=1 node /path/to/capture.mjs /path/to/output`.

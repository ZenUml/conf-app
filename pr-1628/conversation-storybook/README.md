# CSAT conversations in Storybook

Candidate `f85d7ae9ecfcefea2f8fb9d043016011816dc79d`. Headless Chromium captured the Lite and Diagramly fixtures at 1440 × 800 with Mixpanel intercepted. Each new collapsed state is 45 px. The one-message fixture is 186 px and the three-message fixture is 275 px, with no horizontal overflow.

The opener selects score 2 with no comment. The optional email story follows the inline link. Invalid email and save failure leave the email form visible. The return stories seed a team reply, and the expanded stories open the thread. Sent submits a fixture reply. The high-score control selects 5 with no comment and shows the existing Thanks banner. Story transports are fixtures. Confluence and D1 are verified separately.

Run `PRODUCT_TYPE=lite pnpm exec storybook dev -p 6066` and `PRODUCT_TYPE=diagramly pnpm exec storybook dev -p 6067`. Then run the included capture script from the candidate checkout with the desired output directory.

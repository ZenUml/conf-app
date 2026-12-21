# Lite welcome Clarity evidence

Baseline `e26de0011a17647a1bab7e7383e7cff0f5027660`. Candidate `c5764b949213698a0c5120502574cf1d7ae81c06`.

The same modal entry regression failed on the baseline because visible exposure requested replay zero times. It passed on the candidate and requests replay once. The dialog is already mounted when the visibility callback runs. Hidden, nonintersecting and invalid modal contexts did not request replay.

## Isolated browser capture

Headless Chrome, 950 × 460, local Lite Vite build, synthetic Forge context. The test mounted the real modal entry and ran the real Clarity SDK. It intercepted the opt-out and geography lookups and held the geography response until the dialog was visible. Collection uploads were intercepted in Chrome. The Clarity service and Mixpanel did not receive the test traffic.

The first capture contained one collection POST. Its decoded layout showed the welcome heading as a space and the diagram preview image node with an empty source. No cookies were set. The simulated opt-out stopped before the geography request. The simulated staging context sent neither lookup.

- [Visible local dialog](local-modal.png)
- [Screenshot of decoded SDK tokens](local-masking-payload.png)
- [Capture summary and timings](local-masking-summary.json)
- [Storybook dialog at 648 × 460](storybook.png)

The local timing sampled the interval from invoking the modal entry until the dialog intersected the viewport. Twelve Chrome contexts per version alternated ordering, using the same build and fixture except for removing the new replay call on the baseline. Median 16.45 ms before and 16.65 ms after. The recorder had no collection request before the test released the pending geography response.

## Real staging

[CI staging deployment of the candidate](https://github.com/ZenUml/conf-app/actions/runs/50797965515). The existing recording policy rejects Forge STAGING and DEVELOPMENT before opt-out, geography, and SDK load. Real staging therefore cannot supply a Clarity player recording or collect payload with the unchanged gate.

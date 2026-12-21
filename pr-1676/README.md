# Replay metadata comparison

Baseline `e26de0011`. Candidate `78753d519`.

[Before](metadata-before.png) and [after](metadata-after.png) show selected fields from intercepted Clarity POSTs produced by the real SDK in isolated headless Chrome with a synthetic production editor context. The route fixture provided the document context and prevented external transmission. The same checks passed for fullscreen and the insert hint. The screenshot is a view of captured POST data.

The browser suite failed six checks on main and passed all seven on the candidate. It also verified that two same-origin recordings retain their own attribution and that an unrecorded banner does not carry another iframe's recording ID.

#!/usr/bin/env python3
"""Assert the exact delayed-math fixture in the persisted attachment probe."""
import json
import pathlib
import subprocess
import sys

trace, actual, blank, labelled = map(pathlib.Path, sys.argv[1:])
data = json.loads(trace.read_text())
first, second = (r["items"][0] for r in data["records"])
assert first == second, (first, second)
assert first["attachment"]["version"] == 1 and first["state"] == "ready", first
assert first["attachment"]["mediaType"] == "image/png", first
assert data["firstPngSha"] == data["secondPngSha"], "Attachment bytes changed on second view"
entered = [x for x in data["signals"] if x["what"] == "backup-entered" and x["phase"] == "first"]
assert len(entered) == 1 and "MATH LABEL" in entered[0]["text"], entered
release = next(x for x in data["signals"] if x["what"] == "math-request-release")
assert entered[0]["ms"] >= release["ms"], (release, entered)
# The two controls have identical frame/border geometry. Their only visible
# difference is the interior 96x13 label region, at (67, 33), as confirmed by
# subtracting the downloaded blank PNG from the downloaded labelled baseline.
def crop(img):
    return subprocess.check_output(["magick", str(img), "-crop", "96x13+67+33", "+repage", "-alpha", "off", "-depth", "8", "rgb:-"])
a, b, g = (crop(x) for x in (actual, blank, labelled))
def delta(x, y):
    return sum(abs(u - v) for u, v in zip(x, y))
assert len(a) == len(b) == len(g) and delta(a, g) < delta(a, b), "Downloaded PNG does not match the labels"
print({"firstAndSecond": first, "sha256": data["firstPngSha"], "labelRegion": {"distanceToLabelled": delta(a, g), "distanceToBlank": delta(a, b)}})

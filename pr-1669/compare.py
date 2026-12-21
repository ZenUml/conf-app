"""Verify that the original format is pixel-identical outside the activity squares."""
import sys

from PIL import Image, ImageChops, ImageDraw

with Image.open(sys.argv[1]) as before, Image.open(sys.argv[2]) as after:
    assert before.size == after.size == (1404, 330)
    diff = ImageChops.difference(before, after)
    assert diff.getbbox(), "the stale stage markers should change"
    mask = ImageDraw.Draw(diff)
    for row in range(5):
        baseline = 68 + row * 52
        for column in (1, 2, 3):
            x = 1196 + column * 32
            mask.rectangle((x, baseline - 22, x + 24, baseline + 2), fill=0)
    assert diff.getbbox() is None, diff.getbbox()
    print("Layout and remaining indicators are pixel-identical.")

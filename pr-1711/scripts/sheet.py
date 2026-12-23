# sheet.py out.png w item... : one row per item "case--surface", 4.13.1 left, 4.15.3 right
import sys
from PIL import Image, ImageDraw
out, w = sys.argv[1], int(sys.argv[2]); rows = []
for it in sys.argv[3:]:
    ims = []
    for v in ('4.13.1', '4.15.3'):
        i = Image.open(f'/tmp/core4153/shots/{it}--{v}.png').convert('RGBA'); bg = Image.new('RGBA', i.size, 'white'); bg.alpha_composite(i); i = bg.convert('RGB')
        ims.append(i)
    k = min(1, w / max(i.width for i in ims)); ims = [i.resize((int(i.width * k), int(i.height * k)), Image.LANCZOS) for i in ims]
    h = max(i.height for i in ims) + 22; r = Image.new('RGB', (2 * w + 12, h), '#ddd'); d = ImageDraw.Draw(r)
    for n, (i, v) in enumerate(zip(ims, ('4.13.1', '4.15.3'))): r.paste(i, (n * (w + 12), 22)); d.text((n * (w + 12) + 4, 5), f'{it}  |  Core {v}', fill='black')
    rows.append(r)
s = Image.new('RGB', (2 * w + 12, sum(r.height + 6 for r in rows)), '#888'); y = 0
for r in rows: s.paste(r, (0, y)); y += r.height + 6
s.save(out); print(s.size)

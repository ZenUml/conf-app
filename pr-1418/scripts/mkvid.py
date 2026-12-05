# mkvid.py <frames_dir> <out_basename> <title> <slow windows "a-b,c-d"> [fast_speed] [slow_speed]
# Captioned clip from real screenshots: each frame keeps its real gap / speed.
import sys, os, glob, subprocess
from PIL import Image, ImageDraw, ImageFont
src, out, title, wins = sys.argv[1:5]
fast = float(sys.argv[5]) if len(sys.argv) > 5 else 12
slow = float(sys.argv[6]) if len(sys.argv) > 6 else 2
wins = [tuple(map(float, w.split('-'))) for w in wins.split(',') if w]
frames = sorted(glob.glob(os.path.join(src, 'f*.png')))
# real time per frame: spread frames evenly inside each mtime second
mt = [os.stat(f).st_mtime for f in frames]
t0 = mt[0]; total = mt[-1] - t0
n = len(frames)
ts = [total * i / (n - 1) for i in range(n)]
tmp = os.path.join(src, 'cap'); os.makedirs(tmp, exist_ok=True)
font = ImageFont.truetype('/System/Library/Fonts/SFNS.ttf', 22)
lines = []
for i, f in enumerate(frames):
    t = ts[i]
    sp = slow if any(a <= t <= b for a, b in wins) else fast
    im = Image.open(f).convert('RGB')
    w, h = im.size
    bar = 40
    canvas = Image.new('RGB', (w, h + bar), (23, 43, 77))
    canvas.paste(im, (0, bar))
    d = ImageDraw.Draw(canvas)
    d.text((16, 8), title, font=font, fill=(255, 255, 255))
    lab = f'real time {t:5.1f}s   playback {sp:g}x'
    d.text((w - 16 - d.textlength(lab, font=font), 8), lab, font=font, fill=(255, 255, 255))
    p = os.path.join(tmp, os.path.basename(f))
    canvas.save(p)
    gap = (ts[i + 1] - t) if i + 1 < n else 1.0
    lines.append(f"file '{p}'\nduration {gap / sp:.4f}\n")
lines.append(f"file '{p}'\n")
lst = os.path.join(src, 'list.txt'); open(lst, 'w').write(''.join(lines))
mp4 = out + '.mp4'; gif = out + '.gif'
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-vf', 'fps=10,scale=1280:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4], check=True)
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', mp4, '-vf', 'fps=6,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer', gif], check=True)
dur = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4], capture_output=True, text=True).stdout.strip()
print(f'{mp4} {dur}s, gif {os.path.getsize(gif)//1024} KB, mp4 {os.path.getsize(mp4)//1024} KB, frames {n}, real {total:.0f}s')

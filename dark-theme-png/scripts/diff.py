import sys,os
from PIL import Image,ImageChops
a,b=sys.argv[1:3]
for f in sorted(os.listdir(a)):
    if not f.endswith('.png') or f.split('--')[1][:4] in('page','dial'): continue
    x,y=[Image.open(d+'/'+f).convert('RGBA') for d in(a,b)]
    same=x.size==y.size and x.tobytes()==y.tobytes()
    n=0 if same else sum(1 for p in ImageChops.difference(x,y).convert('RGBA').get_flattened_data() if p!=(0,0,0,0)) if x.size==y.size else -1
    print(('same   ' if same else 'DIFFERS'),f,'' if same else n)

import json,sys,os
from PIL import Image
from collections import Counter
d=sys.argv[1]
def lum(c):
    f=lambda v:(v/255/12.92 if v/255<=.03928 else ((v/255+.055)/1.055)**2.4)
    return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])
def cr(a,b):
    x,y=sorted((lum(a),lum(b)),reverse=True); return (x+.05)/(y+.05)
P=json.load(open(d+'/probes.json')); out=[]
for p in P:
    for f in sorted(os.listdir(d)):
        if not f.startswith(p['theme']+'--'): continue
        kind=f.split('--')[1][:-4]
        if kind.startswith('dialog') or kind=='feedback': continue
        im=Image.open(d+'/'+f).convert('RGBA'); c=p['crop']
        # backup is the uncropped capture node; downloads are cropped
        crop=kind not in('backup','page'); k=im.width/(c['width'] if crop else 0 or c['width'])
        ox,oy=(0,0)
        if not crop:
            k=1; ox,oy=c['x'],c['y']
        trans=kind.endswith('transparent')
        row={'theme':p['theme'],'kind':kind,'size':im.size,'corner':im.getpixel((int((ox+c['width']-20)*k),int((oy+c['height']-12)*k)))}
        for n,e in p['els'].items():
            if not e: continue
            x0,y0=(e['x']+ox)*k,(e['y']+oy)*k; x1,y1=x0+e['w']*k,y0+e['h']*k
            if n in('selfMsg','refText'): continue
            if n=='arrowLine': xm=x0+(x1-x0)*.3; box=(xm,y1-5*k,xm+6*k,y1+4*k)
            elif n=='lifeline':
                q=p['els']['participant']; xm=(q['x']+q['w']/2+ox)*k; box=None
                g=p['els']['group']; gx=(g['x']+ox)*k; box=(gx-3*k,(g['y']+oy+75)*k,gx+3*k,(g['y']+oy+105)*k); n='groupLine'
            elif n=='group': continue
            elif n=='fragment': box=(x0-3*k,y0+(y1-y0)*.75,x0+3*k,y0+(y1-y0)*.9)
            else: box=(x0,y0,x1,y1)
            r=im.crop(tuple(int(round(v)) for v in box)).convert('RGBA')
            if r.width<1 or r.height<1: continue
            base=Image.new('RGBA',r.size,(255,255,255,255)); base.alpha_composite(r)
            px=Counter(base.convert('RGB').getdata()); bg=px.most_common(1)[0][0]
            mode='css' if n in('title','message','returnMsg','comment','participant','fragHeader','guard') else 'px'
            import re
            col=tuple(int(float(v)) for v in re.findall(r'[\d.]+',e['color'])[:3])
            row[n]=round(cr(col,bg),2) if mode=='css' else round(max(cr(q,bg) for q in px),2); row[n+'_bg']=bg
        out.append(row)
json.dump(out,open(d+'/contrast.json','w'),indent=1)
K=['title','message','returnMsg','comment','guard','fragHeader','participant','arrowLine','groupLine','fragment']
print('theme|kind|canvas|'+'|'.join(K))
for r in out: print('|'.join([r['theme'][6:],r['kind'],str(r['corner'])]+[str(r.get(k,'-')) for k in K]))

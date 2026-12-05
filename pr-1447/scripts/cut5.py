import subprocess, sys, glob, os, json
D=os.path.dirname(os.path.abspath(__file__)); OUT=os.path.join(D,'final-gate'); os.makedirs(OUT,exist_ok=True)
FONT='/System/Library/Fonts/Supplemental/Arial.ttf'
def esc(t): return t.replace("\\","\\\\").replace(":","\\:").replace("'","\u2019").replace("%","\\%")
def make(name, src, segs):
    parts=[]; fl=[]; caps=[]
    for i,(a,b,cap) in enumerate(segs):
        f=os.path.join(OUT,f'cap-{name}-{i}.png'); caps.append({'text':cap+f' &nbsp;·&nbsp; real time, recording {a}s–{b}s','file':f})
    json.dump(caps,open(os.path.join(OUT,'caps.json'),'w'))
    subprocess.run(['node',os.path.join(D,'caps.mjs'),os.path.join(OUT,'caps.json')],check=True,cwd='/Users/pengxiao/orca/workspaces/conf-app/mudskipper')
    inputs=['-i',src]
    for c in caps: inputs+=['-i',c['file']]
    for i,(a,b,cap) in enumerate(segs):
        fl.append(f"[0:v]trim={a}:{b},setpts=PTS-STARTPTS[t{i}];[t{i}][{i+1}:v]overlay=0:H-56[v{i}]")
        parts.append(f"[v{i}]")
    fc=";".join(fl)+";"+"".join(parts)+f"concat=n={len(segs)}:v=1:a=0[out]"
    mp4=os.path.join(OUT,name+'.mp4')
    subprocess.run(['ffmpeg','-y','-loglevel','error',*inputs,'-filter_complex',fc,'-map','[out]','-c:v','libx264','-pix_fmt','yuv420p','-crf','28',mp4],check=True)
    gif=os.path.join(OUT,name+'.gif')
    subprocess.run(['ffmpeg','-y','-loglevel','error','-i',mp4,'-vf','setpts=PTS/2,fps=6,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse','-loop','0',gif],check=True)
    print(name, os.path.getsize(mp4)//1024,'KB mp4', os.path.getsize(gif)//1024,'KB gif')
def src(d): return glob.glob(os.path.join(D,d,'*.webm'))[0]
which=sys.argv[1:]


import subprocess as sp
def dur(f): return float(sp.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',f]).decode().strip())
C={
 'notitle':('Publish with no title (AI title unavailable)','Publish enabled; publishes with an auto title','Publish disabled; "Add a diagram title to publish"'),
 'graph-notitle':('Graph editor, empty graph, no title: Publish','closes and publishes an untitled graph','stays open; title field in error'),
 'olddraft':('Reopen a diagram with a 31-day-old unsaved draft in this browser','conflict banner offers the old draft','no banner; the expired draft is removed'),
 'p3':('Typing while this browser cannot store drafts','toast "This browser isn\'t keeping a copy..."','no toast'),
}
for k,(what,b,a) in C.items():
    for side,txt,site in (('before',b,'Lite staging, main 38d7d51e5'),('after',a,'PR slot lite-dev, #1447 ce8740a59')):
        f=src(f'gate/{side}-{k}/out'); d=dur(f)
        make(f'gate-{side}-{k}', f, [(max(0,8),d-0.5,f'{side.upper()} ({site}, flag OFF). {what}: {txt}')])

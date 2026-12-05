import subprocess, sys, glob, os, json
D=os.path.dirname(os.path.abspath(__file__)); OUT=os.path.join(D,'final'); os.makedirs(OUT,exist_ok=True)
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

J={
 'full-code': lambda: make('stg-full-code-fail-close-sync-edit', src('full-code/out'), [
  (0,78,'Full staging, real flag ON. Code editor: Publish with forced 404 - silent retries - closes - icon + tooltip'),
  (398,424,'5-minute wait cut. Forcing OFF: author view - Syncing... - icon gone (synced)'),
  (478,515,'Failed edit of the existing diagram (PUT + POST 404): closes - last synced version + edit tooltip')]),
 'full-other': lambda: make('stg-full-other-account', src('full-code/out/other'), [
  (0,14,'Full staging. Other account (support@, separate browser) before the author synced: nothing visible'),
  (342,364,'Other account after the author synced: diagram found by draftKey, no icon')]),
 'full-graph': lambda: make('stg-full-graph-fail-close-sync', src('full-graph/out'), [
  (0,84,'Full staging, real flag ON. Graph (draw.io) editor, no title: forced 404 - closes - icon + tooltip'),
  (403,430,'5-minute wait cut. Forcing OFF: Syncing... - icon gone')]),
 'dia-code': lambda: make('stg-dia-code-fail-close-sync-edit', src('dia-code/out'), [
  (0,80,'Diagramly staging, real flag ON. Code editor: forced 404 - closes - icon + tooltip'),
  (400,424,'5-minute wait cut. Forcing OFF: Syncing... - icon gone'),
  (448,483,'Failed edit (PUT + POST 404): closes - last synced version + edit tooltip')]),
 'dia-other': lambda: make('stg-dia-other-account', src('dia-code/out/other'), [
  (0,14,'Diagramly staging. Other account (support@) before the author synced: nothing visible'),
  (342,363,'Other account after the author synced: diagram, no icon')]),
 'dia-graph': lambda: make('stg-dia-graph-fail-close-sync', src('dia-graph/out'), [
  (0,82,'Diagramly staging, real flag ON. Graph editor, no title: forced 404 - closes - icon + tooltip'),
  (401,430,'5-minute wait cut. Forcing OFF: Syncing... - icon gone')]),

 'full-conflict': lambda: make('stg-full-conflict', src('full-conflict/out'), [
  (44,95,'Full staging. Someone else publishes v2 while the author edits; the author\'s write fails - Conflict tooltip - reopened editor shows the conflict banner')]),
 'dia-conflict': lambda: make('stg-dia-conflict', src('dia-conflict/out'), [
  (45,96,'Diagramly staging. Newer version published meanwhile; author\'s write fails - Conflict tooltip - conflict banner in the editor')]),
 'full-e1': lambda: make('stg-full-e1', src('full-e1/out'), [
  (15,82,'Full staging. E1: create 404 and the probe proves no create permission - Publish commits and closes - Failed tooltip names the cause')]),
 'dia-e1': lambda: make('stg-dia-e1', src('dia-e1/out'), [
  (15,83,'Diagramly staging. E1 - commits and closes - Failed tooltip names the cause')]),
}
for k in which: J[k]()

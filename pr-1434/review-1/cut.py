import subprocess, sys, glob, os, json
D=os.path.dirname(os.path.abspath(__file__)); OUT=os.path.join(D,'out')
FONT='/System/Library/Fonts/Supplemental/Arial.ttf'
def esc(t): return t.replace("\\","\\\\").replace(":","\\:").replace("'","\u2019").replace("%","\\%")
def make(name, src, segs):
    parts=[]; fl=[]; caps=[]
    for i,(a,b,cap) in enumerate(segs):
        f=os.path.join(OUT,f'cap-{name}-{i}.png'); caps.append({'text':cap+f' &nbsp;·&nbsp; real time, recording {a}s–{b}s','file':f})
    json.dump(caps,open(os.path.join(OUT,'caps.json'),'w'))
    subprocess.run(['node',os.path.join(D,'caps.mjs'),os.path.join(OUT,'caps.json')],check=True,cwd='/Users/pengxiao/orca/workspaces/conf-app/oscar')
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
import sys
if len(sys.argv) > 1 and sys.argv[1] == 'v3':
    make('v3-e1-commits-failed', src('v2-e1c'), [(20,80,'Flag ON. E1: create 404 and the probe proves no create permission - Publish commits and closes - Failed tooltip on the first view')])
    make('v3-refused', src('v2-refused'), [(20,30,'Flag ON. Create answers 400 (permanent): no retries, editor stays open, neutral line, nothing committed')])
    make('v3-flag-off-release2', src('v2-r2'), [(20,40,'Flag OFF (release 2): create + probe 404 - silent retries ~15 s - editor stays open, neutral line')])
    make('v3-conflict', src('v2-conflict'), [(40,88,'Someone else publishes a newer version while the author edits; the author\'s write fails - Conflict tooltip - editor offers the copy with the conflict banner')])
    make('v3-flag-off-existing-copy-syncs', src('v3-flowoff'), [(0,80,'Flag ON: Publish fails, macro committed with a local copy; then the flag is switched OFF in this browser'), (385,415,'5-minute wait cut. Flag OFF: the existing copy still syncs (Syncing... then gone)')])
    sys.exit(0)
if len(sys.argv) > 1 and sys.argv[1] == 'edit-sync':
    make('r3-edit-sync', src('flow2c'), [
     (36,76,'Failed edit of a Bound diagram (PUT + POST 404): closes - edit tooltip - Fullscreen shows the icon too'),
     (395,434,'5-minute wait cut. Override OFF: the view PUTs the edit at the base version - reload - new version, no icon')])
    make('r3-bind', src('flow2b-bind'), [
     (0,50,'Flagged macro found by draftKey; opened from the page editor and published - config gains customContentId (Bound)')])
    sys.exit(0)
make('r3-code-create-fail-sync', src('flow-code'), [
 (0,78,'Code editor: Publish with forced 404 (create + probe) - silent retries ~15 s - closes - icon on macro'),
 (385,425,'5-minute wait cut. Override OFF: author view - Syncing... - icon gone (synced)')])
make('r3-code-failed-edit', src('flow-code'), [
 (425,472,'Failed edit of an existing diagram (PUT + POST 404): closes - last synced version + icon')])
make('r3-graph-create-fail-sync', src('flow-graph'), [
 (0,82,'Graph (draw.io) editor, no title: Publish with forced 404 - closes - icon on macro'),
 (385,430,'5-minute wait cut. Override OFF: Syncing... - icon gone')])
make('r3-other-account-author-side', src('ld-other'), [
 (0,78,'lite-dev (PR slot). Author: forced failure - closes - icon'),
 (385,428,'5-minute wait cut. Author: Syncing... - synced')])
make('r3-other-account', src('ld-other/other'), [
 (0,14,'Other account (separate browser), before sync: nothing visible'),
 (345,363,'Other account after the author synced: diagram found by draftKey, no icon')])
make('r3-transient-no-icon', src('w-transient'), [
 (0,51,'Transient: first 2 creates 404, 3rd succeeds within the retries - closes, no icon')])
make('r3-e1-permission', src('w-e1'), [
 (0,72,'E1 at Publish: probe proves no create permission - editor stays open, cause named. Then transient shape - commits'),
 (385,400,'5-minute wait cut. Background attempt proves E1 - Failed tooltip names cause + who can fix')])

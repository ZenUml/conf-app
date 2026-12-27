from r2lib import *
import sys
TAG=sys.argv[1]
exec(open('r5.py').read().split('for name,x in')[0])
# 1 production shape: tiny two-page graph, drag released on and off the graph
load('<mxfile>'+page(1)+page(2)+'</mxfile>'); export(TAG+'-tiny-rest')
for i,(dx,dy) in enumerate([(-40,-10),(-220,-120),(300,200)]):
    drag(640,420,dx,dy); A('screenshot',f'{E}/{TAG}-tiny-screen-{i}.png'); export(f'{TAG}-tiny-drag{i}')
# 2 large graph: zoom to the ceiling, drag past every edge
load(xml(3000,1500)); export(TAG+'-big-rest')
for _ in range(8):
    r,d=ref('Zoom in')
    if d: break
    A('click','@'+r)
for i,d in enumerate([(-500,-250),(900,900),(900,900),(-900,-600),(-900,-600)]):
    drag(640,450,*d); export(f'{TAG}-big-drag{i}') if i in (2,4) else None
    A('screenshot',f'{E}/{TAG}-big-screen-{i}.png'); print(' big',i,state())
# 3 page link: a drag that starts on it must not follow it, a click must
link='<UserObject label="GO TO PAGE 2" link="data:page/id,p2" id="l"><mxCell style="rounded=1;fillColor=#fff2cc;" vertex="1" parent="1"><mxGeometry x="100" y="100" width="300" height="100" as="geometry"/></mxCell></UserObject>'
load('<mxfile><diagram id="p1" name="P1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'+link+'</root></mxGraphModel></diagram>'+page(2)+'</mxfile>')
def shown(): return js('''document.querySelector('.graph-viewer-canvas').textContent''')
def center(): return json.loads(json.loads(js('''(()=>{const e=[...document.querySelectorAll('.graph-viewer-canvas div')].filter(e=>e.textContent==='GO TO PAGE 2').pop().getBoundingClientRect();return JSON.stringify([e.x+e.width/2|0,e.y+e.height/2|0])})()''')))
x,y=center(); drag(x,y,-80,-30); print('after drag on link:',shown())
x,y=center(); A('mouse','move',str(x),str(y)); A('mouse','down'); A('mouse','up'); time.sleep(1); print('after click on link:',shown())

"""Run on the host after TLS issuance, while the receiver is in synthetic mode."""
from datetime import datetime, timezone, timedelta
import json
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
import urllib.request

host=sys.argv[1]
if not re.fullmatch(r'[a-z0-9-]+(?:\.[a-z0-9-]+)+', host) or host+' {' not in Path('caddy/Caddyfile').read_text().splitlines():
    sys.exit('Unexpected host')
if Path('data/window').read_text().strip()!='synthetic':
    sys.exit('Requires synthetic mode')
config=dict(line.split('=',1) for line in Path('receiver.env').read_text().splitlines())
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

client=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
now=datetime.now(timezone.utc)-timedelta(minutes=16)
version=str(secrets.randbelow(10**12)+1)
ids=[]
for kind, seconds in [('created',0),('rendered',1),('visible',61),('interacted',301)]:
    ids.append(secrets.token_hex(32))
    event=dict(schema_version=1,event_name='diagram_'+kind,event_id=ids[-1],
        tenant_key='0'*64,user_key='0'*64,diagram_key='0'*64,diagram_version=version,
        diagram_format='mermaid',surface='agent_link' if kind=='created' else 'viewer',
        occurred_at=(now+timedelta(seconds=seconds)).isoformat(timespec='milliseconds').replace('+00:00','Z'),
        visible_ms=1000 if kind=='visible' else 0,interaction='click' if kind=='interacted' else '')
    req=urllib.request.Request('https://'+host+'/v1/events',data=json.dumps(event).encode(),
        headers={'Content-Type':'application/json','Authorization':'Bearer '+config['TOKEN']})
    for _ in range(2):
        with client.open(req,timeout=5) as response:
            if response.status!=204:
                sys.exit('Receiver did not acknowledge')
query="SELECT count(),uniqExact(properties['event_id']) FROM openpanel.events WHERE project_id={p:String} AND properties['event_id'] IN ("+','.join(map(repr,ids))+")"
for attempt in range(30):
    counts=subprocess.check_output(['docker','compose','exec','-T','op-ch','clickhouse-client',
        '--readonly=1','--param_p='+config['PROJECT_ID'],'--query',query],text=True).strip()
    if counts=='4\t4':
        print('8 submissions, 4 distinct events, 4 rows, version',version)
        break
    time.sleep(3)
else:
    sys.exit('Unexpected OpenPanel row count: '+counts)

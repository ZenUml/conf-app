"""Generate an isolated installation outside Git. Requires Python 3 and PyYAML."""
import hashlib
import os
from pathlib import Path
import re
import secrets
import shutil
from string import Template
import subprocess
import sys
import uuid
import yaml

REV = 'cd24bb838301df1a9087e2e132b344e5b8a99963'
source, target, host = sys.argv[1:]
if not re.fullmatch(r'[a-z0-9-]+(?:\.[a-z0-9-]+)+', host):
    sys.exit('Expected hostname or IPv4 address')
src = Path(source).resolve() / 'self-hosting'
if subprocess.check_output(['git','rev-parse','HEAD'],cwd=src,text=True).strip()!=REV:
    sys.exit('Unexpected upstream revision')
base = Path(target).resolve()
if any((d/'.git').exists() for d in [base,*base.parents]):
    sys.exit('Never generate credentials in a checkout')
os.umask(0o077)
base.mkdir(mode=0o700)
os.chdir(base)
for path in ['caddy','data']:
    Path(path).mkdir()
shutil.copytree(src/'clickhouse','clickhouse')
shutil.copyfile(Path(__file__).resolve().with_name('adapter.mjs'),'adapter.mjs')
Path('adapter.mjs').chmod(0o644)
Path('data/window').write_text('synthetic\n')
for path in ['data/window','data']:
    if os.geteuid()==0:
        os.chown(path,1000,1000)
password=secrets.token_hex(24)
url=f'postgresql://postgres:{password}@op-db:5432/postgres?schema=public'
values=dict(DATABASE_URL=url,DATABASE_URL_DIRECT=url,REDIS_URL='redis://op-kv:6379',
    CLICKHOUSE_URL='http://op-ch:8123/openpanel',DASHBOARD_URL='http://localhost:3000',
    API_URL='http://localhost:3000/api',COOKIE_SECRET=secrets.token_hex(32),
    AUTH_SECRET=secrets.token_hex(32),ADMIN_USERNAME='admin',ADMIN_PASSWORD=secrets.token_hex(32),
    ENCRYPTION_KEY=secrets.token_hex(32),KAFKA_EVENTS_TOPIC_PARTITIONS='1',EMAIL_SENDER='',RESEND_API_KEY='')
env=Template((src/'.env.template').read_text()).substitute(values)
Path('.env').write_text('\n'.join(line for line in env.splitlines() if '=""' not in line)+'\n')
compose=yaml.safe_load((src/'docker-compose.template.yml').read_text().replace('$OP_WORKER_REPLICAS','1'))
services=compose['services']
services['op-api']['healthcheck']['start_period']='300s'
compose.pop('version',None)
for service in ['op-api','op-dashboard','op-worker']:
    services[service]['image']=services[service]['image'].split(':')[0]+':2.3.0'
services['op-db']['environment']=['POSTGRES_USER=postgres','POSTGRES_PASSWORD='+password]
services['receiver']=dict(image='node:24-alpine',restart='unless-stopped',user='1000:1000',
    read_only=True,cap_drop=['ALL'],security_opt=['no-new-privileges:true'],
    command=['node','/adapter.mjs'],env_file=['receiver.env'],
    volumes=['./adapter.mjs:/adapter.mjs:ro','./data:/data'])
assert [k for k,v in services.items() if 'ports' in v]==['op-proxy']
Path('docker-compose.yml').write_text(yaml.safe_dump(compose))
Path('caddy/Caddyfile').write_text(f'''{{
    default_sni {host}
}}
{host} {{
    tls {{
        issuer acme {{
            dir https://acme-v02.api.letsencrypt.org/directory
            profile shortlived
        }}
    }}
    request_body {{
        max_size 4KB
    }}
    handle /v1/events {{
        reverse_proxy receiver:8080
    }}
    respond 404
}}
''')
org,project,client=[str(uuid.uuid4()) for _ in range(3)]
secret='sec_'+secrets.token_hex(10)
salt=secrets.token_hex(16)
digest=hashlib.scrypt(secret.encode(),salt=salt.encode(),n=16384,r=8,p=1,dklen=32).hex()
Path('receiver.env').write_text(f'''CLIENT_ID={client}
CLIENT_SECRET={secret}
PROJECT_ID={project}
TOKEN={secrets.token_hex(32)}
''')
Path('seed.sql').write_text(f'''BEGIN;
INSERT INTO organizations(id,name) VALUES ('{org}','Analytics pilot');
INSERT INTO projects(id,name,"organizationId") VALUES ('{project}','Agent Link','{org}');
INSERT INTO clients(id,name,secret,"projectId","organizationId",type)
VALUES ('{client}','Server only','{salt}.{digest}','{project}','{org}','write');
COMMIT;
''')

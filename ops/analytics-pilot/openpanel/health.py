"""Run on the host. Only aggregate statistics leave the ledger."""
import json
import sqlite3
import time
from pathlib import Path
import shutil
import subprocess

base = Path('/opt/op-v2')
db = sqlite3.connect(f'file:{base}/data/ledger.db?mode=ro',uri=True)
db.execute('PRAGMA query_only=ON')
window = (base/'data/window').read_text().strip()
start = int(window) if window.isdigit() else 0
end = start + 1209600000 if start else 2**62
rows = db.execute('''SELECT retries,ack_ms-first_ms FROM receipts
                     WHERE first_ms>=? AND first_ms<?''',(start,end)).fetchall()
ack = sorted(ms for _,ms in rows if ms is not None)
containers = subprocess.check_output(['docker','compose','ps','-aq'],cwd=base,text=True).split()
status = subprocess.check_output(['docker','inspect','--format',
    '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}} {{.RestartCount}}',
    *containers],text=True).splitlines() if containers else []
print(json.dumps(dict(at_ms=int(time.time()*1000),mode=window,distinct=len(rows),
    duplicates=sum(n for n,_ in rows),pending=len(rows)-len(ack),
    ack_p95_ms=ack[(95*len(ack)-1)//100] if ack else None,
    disk_free_bytes=shutil.disk_usage(base).free,services=status)))

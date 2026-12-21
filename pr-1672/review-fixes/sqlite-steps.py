import json
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

base = Path(__file__).resolve().parent
db = sqlite3.connect(':memory:')
old = sys.argv[1] == 'before'
old_file = lambda path: subprocess.check_output(['git', 'show', '7e1ab78ba:' + path], text=True)
queries = re.findall(r'env\.DB\.prepare\(`([\s\S]*?)`\)', old_file('functions/api/macro-dashboard.ts') if old else Path('functions/api/macro-dashboard.ts').read_text())
db.executescript(Path('functions/migrations/0013_add_analytics_platform.sql').read_text() if old else '')
if old:
    db.executescript(old_file('functions/migrations/0049_macro_dashboard_coverage.sql'))
    db.executescript("""
    WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<1000000)
    INSERT INTO AnalyticsEventFact(eventId,event,action,sourceType,eventTime,eventDate,cloudId,addonKey,eventSource,r2Key)
    SELECT 'view-'||i,'macro_viewed','macro_viewed','forge','2026-12-20T13:00:00.000Z','2026-12-20','site','lite','forge_dashboard','' FROM ids;
    INSERT INTO AnalyticsEventFact(eventId,event,action,sourceType,eventTime,eventDate,cloudId,addonKey,eventSource,r2Key)
    VALUES ('one','macro_viewed','macro_viewed','forge','2026-12-20T13:00:00.000Z','2026-12-20','site','asyncapi','forge_dashboard','');
    """)
    table = 'MacroDashboardCompleteInterval'
else:
    for migration in sorted(Path('functions/migrations').glob('00[45][09]_macro_dashboard*.sql')):
        db.executescript(migration.read_text())
    db.executescript("""
    WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<1000000)
    INSERT INTO MacroDashboardEvent(eventId,event,occurredAt,cloudId,product)
    SELECT 'view-'||i,'macro_viewed','2026-12-20T13:00:00.000Z','site','lite' FROM ids;
    INSERT INTO MacroDashboardEvent(eventId,event,occurredAt,cloudId,product)
    VALUES ('one','macro_viewed','2026-12-20T13:00:00.000Z','site','asyncapi');
    """)
    table = 'MacroDashboardCoverageInterval'

db.executescript(f"""
WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<100000)
INSERT INTO {table}(product,cloudId,completeFrom,completeUntil)
SELECT 'lite','site-'||i,'2026-12-22T00:00:00.000Z','2026-12-23T00:00:00.000Z' FROM ids;
""")
start, same, end = '2026-12-20T00:00:00.000Z', '2026-12-20T13:00:00.000Z', '2026-12-21T00:00:00.000Z'
event = lambda product, moment, rowid, window_end=end: (
    ('2026-12-20', '2026-12-21', '2026-12-20', rowid, start, window_end, product, 101)
    if old else (product, moment, rowid, product, moment, window_end, 101)
)
coverage = ('lite',end,start,start,0,101) if old else ('lite','2026-12-13T00:00:00.000Z',0,start,'lite','2026-12-13T00:00:00.000Z',end,start,101)
for name, query, args in [
    ('sparse product / one result', queries[0], event('asyncapi', start, 0)),
    ('sparse product / empty page', queries[0], event('asyncapi', start, 0, '2026-12-20T12:00:00.000Z')),
    ('deep page after row 900,000', queries[0], event('lite', same, 900000)),
    ('coverage / 100,000 future intervals', queries[1], coverage),
]:
    steps = [0]
    def tick():
        steps[0] += 1
        return 0
    db.set_progress_handler(tick, 1)
    rows = db.execute(query, args).fetchall()
    db.set_progress_handler(None, 0)
    print(json.dumps(dict(case=name,rows=len(rows),vm_steps=steps[0],plan=[r[-1] for r in db.execute('EXPLAIN QUERY PLAN '+query,args)])))

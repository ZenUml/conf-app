# /// script
# requires-python = ">=3.11"
# dependencies = ["chdb==4.6.0"]
# ///
import datetime as dt
import json
from pathlib import Path
from chdb.session import Session

db = Session()
db.query("CREATE DATABASE openpanel")
db.query("CREATE TABLE openpanel.events (name String, properties Map(String,String), project_id String, inserted_at DateTime64(3)) ENGINE=Memory")
start = 1800000000000

def event(kind, delay, version='1', tenant='a', user='b', diagram='c', eid=None):
    instant = dt.datetime.fromtimestamp((start+delay)/1000, dt.timezone.utc).isoformat(timespec='milliseconds')
    props = dict(receiver_ms=str(start+delay+250),event_id=eid or str(delay), schema_version='1', tenant_key=tenant, user_key=user,
                 diagram_key=diagram, diagram_version=version, occurred_at=instant)
    db.query(f"INSERT INTO openpanel.events VALUES ('diagram_{kind}',{props},'pilot',fromUnixTimestamp64Milli({start+delay+250}))")

event('created',0)
event('created',0)
event('visible',-1)
event('rendered',1)
event('visible',2,user='wrong')
event('visible',3,diagram='wrong')
event('visible',4,tenant='wrong')
event('visible',5,version='2')
event('visible',60001)
event('interacted',900000)
event('updated',100,'2')
event('visible',60100,'2')
event('updated',200,'')
event('visible',300,'')
event('updated',999999,'3')
event('updated',400,'4')
event('rendered',500,'4')

def query(name):
    sql = Path(name+'.sql').read_text()
    for key, value in [('project:String',"'pilot'"),('start_ms:Int64',str(start-100)),('end_ms:Int64',str(start+1000000)),('synthetic:UInt8','0')]:
        sql = sql.replace('{'+key+'}',value)
    return [json.loads(row) for row in str(db.query(sql,'JSONEachRow')).splitlines()]

rows=query('report')
assert len(rows)==6, rows
assert [int(r['visible_writes']) for r in rows]==[0,1,1,1,1,1], rows
assert [int(r['eligible_writes']) for r in rows]==[1,1,1,2,2,2], rows
assert [int(r['interacted_writes']) for r in rows]==[0,0,1,0,0,0], rows
assert int(rows[-1]['unknown_version'])==int(rows[-1]['incomplete'])==1
counts=query('reconcile')
assert int(counts[0]['duplicate_rows'])==1 and counts[0]['lag_ms']==[250]*3, counts
print('ClickHouse OK',rows)
assert len(query('ids'))==16

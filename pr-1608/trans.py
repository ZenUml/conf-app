import json,sys
d=json.load(open(sys.argv[1]))
for r in d:
  for k,pf in enumerate(r['perFrame']):
    prev=None
    print(f"load {r['load']} frame {k+1} iframe {pf['iframeWidth']}")
    for x in pf['rows']:
      key=(x.get('stage'),x.get('spill'),tuple(x['btns']),x['pos'],tuple(x['past']),x['edit'])
      if key!=prev:
        print(f"  {x['t']:>5}ms W={x['W']} stage={x.get('stage')} spill={x.get('spill')} edit={x['edit']} hit={x['editHit']} btns={x['btns']} pos={x['pos']} past={x['past']} title={x.get('title')}")
        prev=key

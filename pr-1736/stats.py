import json,sys,statistics as S,collections,math
d=collections.defaultdict(list);bad=0
for f in sys.argv[1:]:
  for l in open(f):
    r=json.loads(l)
    if not r['ok']: bad+=1;continue
    d[r.get('g',''),r['t'],r['net'],r['v']].append(r['drawn'])
p95=lambda v:sorted(v)[math.ceil(.95*len(v))-1]
print('bad',bad)
for k in sorted({k[:3] for k in d}):
  b,a=d[k+('before',)],d[k+('after',)]
  print(*k,'n',len(b),len(a),'median',round(S.median(b)),'->',round(S.median(a)),f'({S.median(a)-S.median(b):+.0f})','p95',p95(b),'->',p95(a),'max',max(b),'->',max(a))

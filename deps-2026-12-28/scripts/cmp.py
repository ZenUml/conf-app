import json,sys
def L(f):
  d=json.load(open(f)); r={}
  for a in d['advisories'].values():
    r[(a['github_advisory_id'],a['module_name'],a['vulnerable_versions'])]=(a['severity'],sorted({f['version'] for f in a['findings']}))
  return r,d['metadata']['vulnerabilities']
a,ma=L(sys.argv[1]); b,mb=L(sys.argv[2])
print(len(a),ma); print(len(b),mb)
for k in sorted(a,key=lambda k:k[1]):
  if k not in b: print('CLEARED',a[k],k)
  elif a[k]!=b[k]: print('CHANGED',a[k],b[k],k)
for k in b:
  if k not in a: print('NEW',b[k],k)

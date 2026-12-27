import os,re,sys
B='<work>/logs/'; H=re.compile(r'-[A-Za-z0-9_-]{8}(?=\.(?:js|css|mjs|wasm|svg|png))')
def T(d):
  r={}
  for p,_,fs in os.walk(d):
    for f in fs:
      x=os.path.join(p,f); s=open(x,'rb').read().decode('latin1'); s=H.sub('-H',s)
      r.setdefault(H.sub('-H',os.path.relpath(x,d)),[]).append(s)
  return {k:sorted(v) for k,v in r.items()}
for k in('dist-full','dist-mcp'):
  a,b=T(B+sys.argv[1]+'/'+k),T(B+sys.argv[2]+'/'+k)
  d=[f for f in sorted(a.keys()|b.keys()) if a.get(f)!=b.get(f)]
  print(k,len(a),'names; changed after removing hashes:',len(d))
  for f in d[:15]:
    x,y=''.join(a.get(f,[])),''.join(b.get(f,[])); i=next((i for i,(p,q) in enumerate(zip(x,y)) if p!=q),0)
    print('  ',f,len(x),len(y),'|',repr(x[max(0,i-30):i+60]),'|',repr(y[max(0,i-30):i+60]))

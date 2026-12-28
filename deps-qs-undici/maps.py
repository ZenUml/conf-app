import json,glob,re,sys
for d in sys.argv[1:]:
    maps=glob.glob(d+'/**/*.map',recursive=True); hit={}; n=0
    for m in maps:
        try: s=json.load(open(m)).get('sources',[])
        except Exception: continue
        n+=len(s)
        for x in s:
            g=re.search(r'node_modules/(?:\.pnpm/)?((?:qs|undici|express|body-parser|superagent|formidable|url|cheerio)@[\d.]+)|node_modules/(qs|undici|superagent|formidable|cheerio)/',x)
            if g: hit.setdefault(g.group(1) or g.group(2),set()).add(m[len(d)+1:])
    print(d.split('/')[-1],'maps',len(maps),'sources',n,{k:(len(v),sorted(v)[:4]) for k,v in sorted(hit.items())})

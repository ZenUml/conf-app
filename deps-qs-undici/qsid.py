import json,glob,os,difflib
m=json.load(open('<repo>/node_modules/swagger-editor/dist/swagger-editor-es-bundle.js.map'))
src={s.split('/qs/')[1]:m['sourcesContent'][i] for i,s in enumerate(m['sources']) if '/swagger-client/node_modules/qs/' in s}
for v in sorted(os.listdir('<tmp>/qsv')):
    same=[k for k,c in src.items() if open(f'<tmp>/qsv/{v}/package/{k}').read().strip()==c.strip()]
    print(v,len(same),'of',len(src))

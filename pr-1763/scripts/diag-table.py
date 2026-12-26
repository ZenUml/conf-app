import json,sys
S=dict(mermaid_module_file="file",mermaid_module_timing="timing",mermaid_module_entry_count="n",mermaid_module_latest_timing="latest",mermaid_module_protocol="proto",mermaid_module_decoded_bytes="dec",mermaid_module_transfer_bytes="tx",mermaid_module_http_status="st",failure_reason="reason")
for n in("h1","h2","h1fix","h2fix"):
  for b in("ff161","chromium"):
    d=json.load(open(f"raw2/diag-{n}-{b}.json")); print("##",n,b,"INCOMPLETE" if d.get("incomplete") else "")
    seen={}
    for r in d["rows"]:
      for f in r["frames"]:
        o=f["out"][0]; p=o["sent"][0][1] if not o["ok"] else (o["probe"] or {})
        t=json.dumps(o.get("sent")); assert not any(x in t for x in("http://","https://","/vendor","A --> B")),t
        s=" ".join(f"{S[k]}={v}" for k,v in p.items() if k in S)
        seen.setdefault((r["q"]["cond"],"SENT" if not o["ok"] else "drawn/probe",s,str(o["raw"])),0); seen[(r["q"]["cond"],"SENT" if not o["ok"] else "drawn/probe",s,str(o["raw"]))]+=1
    for k,v in seen.items(): print(" ",f"x{v}",*k,sep=" | ")

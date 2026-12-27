cd $1; L=<work>/logs/$2; mkdir -p $L
(PRODUCT_TYPE=full pnpm exec vite build --mode production --outDir $L/dist-full --emptyOutDir >$L/full.log 2>&1; echo "$2 full $?") &
(pnpm exec vite build -c vite.mcp-app.config.mjs --outDir $L/dist-mcp --emptyOutDir >$L/mcp.log 2>&1; echo "$2 mcp $?") &
wait
printf "import * as m from '%s/functions/agent-link/parseDsl';\nfor(const [k,c] of [['mermaid','flowchart LR\\\\n A-->B'],['mermaid','block-beta\\\\n a b\\\\n a-->b'],['mermaid','classDiagram\\\\n A --> B'],['mermaid','flowchart LR\\\\n A--'],['openapi','openapi: 3.0.0\\\\ninfo: {title: a, version: \"1\"}\\\\npaths: {}']]) console.log(k,JSON.stringify(c),JSON.stringify(await m.parseDsl(k,c)).slice(0,170));" $1 > $L/pd.ts
$1/node_modules/.bin/esbuild $L/pd.ts --bundle --platform=node --format=esm --alias:@=$1/src --outfile=$L/pd.mjs --log-level=error --banner:js="import {createRequire} from 'node:module';const require=createRequire(import.meta.url);" 2>&1 | tail -5
node $L/pd.mjs > $L/pd.txt 2>&1

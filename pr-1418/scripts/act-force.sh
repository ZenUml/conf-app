#!/bin/bash
# act-force.sh <failWrites|inf>: install the bare-404 override in the host page
D=/private/tmp/claude-501/-Users-pengxiao-orca-workspaces-conf-app-viperfish/371b7312-6b18-4d5a-9602-10ba0a7da90a/scratchpad
A(){ timeout 30 agent-browser --session cr404 --restore=stg "$@" 2>&1 | grep -v "restore:"; }
A frame main >/dev/null
PAGE=$(A get url | sed -E 's#.*/(edit-v2|pages)/([0-9]+).*#\2#')
A eval "$(cat $D/force.js)"
FW=${1:-inf}; [ "$FW" = inf ] && FW=Infinity
A eval "Object.assign(window.__forceBare404,{pageId:'$PAGE',hits:[],passed:[],writes:0,failWrites:$FW}); 'page '+'$PAGE'+' failWrites '+$FW"

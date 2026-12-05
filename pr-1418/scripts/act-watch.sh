#!/bin/bash
# install a toast logger in the editor iframe
A(){ timeout 30 agent-browser --session cr404 --restore=stg "$@" 2>&1 | grep -v "restore:"; }
IF='[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]'
A frame "$IF" >/dev/null
A eval "(()=>{window.__tl=[];const t0=performance.now();new MutationObserver(()=>{const n=document.querySelectorAll('[data-testid=toast]').length;const last=window.__tl[window.__tl.length-1];if(!last||last.n!==n)window.__tl.push({n,t:Math.round((performance.now()-t0)/1000),txt:[...document.querySelectorAll('[data-testid=toast]')].map(x=>x.textContent)})}).observe(document.body,{childList:true,subtree:true});return 'watching'})()"
A eval "(()=>{const x=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Close'||b.getAttribute('aria-label')==='Dismiss');return 'popup close '+(x?(x.click(),'yes'):'none')})()"
A frame main >/dev/null

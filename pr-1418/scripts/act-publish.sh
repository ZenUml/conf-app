#!/bin/bash
A(){ timeout 30 agent-browser --session cr404 --restore=stg "$@" 2>&1 | grep -v "restore:"; }
IF='[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]'
A frame "$IF" >/dev/null
A eval "(()=>{const b=document.querySelector('button[aria-label=Publish]');const d=b.disabled;b.click();return 'publish click, disabled='+d+' label='+b.textContent.trim()})()"
A frame main >/dev/null

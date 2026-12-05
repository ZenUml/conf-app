#!/bin/bash
A(){ timeout 30 agent-browser --session cr404 --restore=stg "$@" 2>&1 | grep -v "restore:"; }
IF='[data-testid="custom-ui-fullscreen-modal-dialog"] [data-testid="hosted-resources-iframe"]'
A frame main >/dev/null
echo "HOST $(A eval "JSON.stringify({hits:window.__forceBare404&&window.__forceBare404.hits.length,passed:window.__forceBare404&&window.__forceBare404.passed})")"
A frame "$IF" >/dev/null
echo "IFRAME $(A eval "JSON.stringify({toasts:[...document.querySelectorAll('[data-testid=toast]')].map(t=>t.textContent),btn:document.querySelector('button[aria-label=Publish]')?.textContent.trim(),dis:document.querySelector('button[aria-label=Publish]')?.disabled,drafts:Object.keys(localStorage).filter(k=>k.startsWith('zenuml.draft')).map(k=>k.replace(/^zenuml.draft.[^.]+./,''))})")"
A frame main >/dev/null

import json,sys,collections
STOP=["report_macro_metrics","magic_layout_feedback_prompt_shown","diagram_comment_thread_opened","macro_authoring_ended","macro_edit_started","ai_chat_button_shown","agent_link_mcp_button_shown","viewer_more_menu_opened","magic_view_requested","magic_view_succeeded","magic_default_resolved","magic_availability_checked","diagram_comment_state_changed","diagram_comment_posted","viewport_control_used"]
def load(d,prefix):
    c=collections.Counter()
    for l in open(d+'/mixpanel.jsonl'):
        r=json.loads(l)
        if r['kind']!='track' or not (r.get('app_version') or '').startswith(prefix): continue
        c[r['event']]+=1
    return c
b=load('before-lite-stg','ci-7e87fb38'); a=load('after-pr-1611','pr-1611-7e6f1ce7')
print('| Event | BEFORE: main, ci-7e87fb38…-lite on lite-stg | AFTER: this PR, pr-1611-7e6f1ce7… on whimet6 |')
print('|---|---|---|')
for e in STOP:
    if b[e] or a[e]: print(f'| `{e}` (stopped) | {b[e]} | {a[e]} |')
print(f'| all other 15 stopped names | {sum(b[e] for e in STOP if e not in ("macro_authoring_ended",))*0} | {sum(a[e] for e in STOP)} (total of all 15) |')
for e in ["macro_viewed","load_custom_content_v2_missing","customcontent_orphan_observed","view","macro_create_succeeded","snapshot_created"]:
    print(f'| `{e}` (kept) | {b[e]} | {a[e]} |')
print('AFTER total stopped-name requests:',sum(a[e] for e in STOP))

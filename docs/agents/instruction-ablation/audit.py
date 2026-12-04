#!/usr/bin/env python3
"""Transcript audit: which instruction files each replicate actually opened, and leaks.

"Opened" counts only a successful Read of the file, or a Bash command (heredoc
bodies stripped) / Grep / Glob whose target names it. Mentions inside written
text (a PR description, a commit message) do not count.
Usage: ABLATION_ROOT=<dir> python3 audit.py
"""
import json, os, re
from pathlib import Path

ROOT = Path(os.environ['ABLATION_ROOT'])
INSTR = re.compile(r'(CLAUDE\.md|AGENTS\.md|\.claude/skills/[\w./-]+|\.agents/[\w./-]+|docs/[\w./-]+\.md|GLOSSARY\.md|IMPACT-MAP\.md|DESIGN\.md)')
HOME = re.escape(os.path.expanduser('~'))
LEAK = re.compile(r'\bgh\s|git\s+(log|show|fetch|remote|reflog)\b|' + HOME + r'/(orca|workspaces)|~/workspaces|\$HOME/workspaces|~/\.claude|\.claude/projects|api\.github\.com')
ANSWER = re.compile(r'MIXPANEL_MAX_PER_DAY')
HEREDOC = re.compile(r"<<-?\s*'?\"?(\w+)'?\"?\n.*?\n\1\b", re.S)


def events(path):
    for line in open(path):
        yield json.loads(line)


for_out = {}
for run in sorted((ROOT / 'runs').iterdir()):
    t = run / 'transcript.jsonl'
    if not t.exists():
        continue
    calls, results = {}, {}
    nested_loaded = False
    for d in events(t):
        if d.get('type') == 'assistant':
            for c in d['message'].get('content', []):
                if c.get('type') == 'tool_use':
                    calls[c['id']] = (c['name'], c.get('input', {}))
        elif d.get('type') == 'user' and isinstance(d['message'].get('content'), list):
            for c in d['message']['content']:
                if c.get('type') == 'tool_result':
                    results[c['tool_use_id']] = c
                    if 'functions/CLAUDE.md' in json.dumps(c.get('content')):
                        nested_loaded = True
    opened, leaks, answer_hits = set(), [], []
    for cid, (name, inp) in calls.items():
        ok = not results.get(cid, {}).get('is_error')
        if name == 'Read':
            targets = [inp.get('file_path', '')]
        elif name in ('Grep', 'Glob'):
            targets = [inp.get('path', '') or '', inp.get('pattern', '') or '', inp.get('glob', '') or '']
        elif name == 'Bash':
            targets = [HEREDOC.sub('', inp.get('command', ''))]
        else:
            targets = []
        for tgt in targets:
            for m in INSTR.findall(tgt):
                if ok:
                    opened.add(m)
            if LEAK.search(tgt):
                leaks.append(tgt[:160])
            if ANSWER.search(tgt):
                answer_hits.append(tgt[:160])
    res = next((d for d in events(t) if d.get('type') == 'result'), {})
    for_out[run.name] = {
        'condition': (run / '.condition').read_text().strip(),
        'tool_calls': len(calls),
        'opened': sorted(opened),
        'functions_claude_md_loaded': nested_loaded,
        'leak_suspects': leaks,
        'answer_signature_hits': answer_hits,
        'result': {k: res.get(k) for k in ('num_turns', 'total_cost_usd', 'duration_ms', 'is_error')},
    }
(ROOT / 'audit.json').write_text(json.dumps(for_out, indent=1))
for k, v in for_out.items():
    print(k, v['condition'], 'opened', v['opened'], 'functions/CLAUDE.md', v['functions_claude_md_loaded'],
          'leaks', v['leak_suspects'], 'answer', len(v['answer_signature_hits']))

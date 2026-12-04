#!/usr/bin/env python3
"""Transcript audit: which instruction files each replicate opened, and leaks."""
import json, os, re, sys
from pathlib import Path

ROOT = Path(os.environ['ABLATION_ROOT'])
INSTR = re.compile(r'(CLAUDE\.md|AGENTS\.md|\.claude/skills/[^\s\'"]+|\.agents/[^\s\'"]+|docs/[^\s\'"]+\.md|GLOSSARY\.md|IMPACT-MAP\.md|DESIGN\.md)')
LEAK = re.compile(r'\bgh\s|git\s+(log|show|fetch|remote|reflog)|' + re.escape(os.path.expanduser('~')) + r'/(orca|workspaces)|~/\.claude|\.claude/projects|api\.github\.com')

def tool_uses(path):
    for line in open(path):
        d = json.loads(line)
        if d.get('type') != 'assistant':
            continue
        for c in d['message'].get('content', []):
            if c.get('type') == 'tool_use':
                yield c['name'], c.get('input', {})

out = {}
for run in sorted((ROOT / 'runs').iterdir()):
    t = run / 'transcript.jsonl'
    if not t.exists():
        continue
    repo = str(run / 'repo')
    opened, skills, leaks, outside, n = set(), [], [], [], 0
    for name, inp in tool_uses(t):
        n += 1
        blob = json.dumps(inp)
        if name == 'Skill':
            skills.append(inp.get('skill'))
        for m in INSTR.findall(blob):
            opened.add(m.rstrip('\\'))
        for p in re.findall(r'(/(?:Users|private|tmp)/[^\s\'"\\]+)', blob):
            if not p.startswith(repo) and not p.startswith('/tmp/') and not p.startswith('/private/tmp/'):
                outside.append(p)
        if LEAK.search(blob):
            leaks.append(blob[:200])
    res = None
    for line in open(t):
        d = json.loads(line)
        if d.get('type') == 'result':
            res = {k: d.get(k) for k in ('num_turns', 'total_cost_usd', 'duration_ms', 'is_error')}
    out[run.name] = {'condition': (run / '.condition').read_text().strip(), 'tool_calls': n, 'skills_invoked': skills,
                     'instruction_paths_touched': sorted(opened), 'outside_paths': sorted(set(outside)),
                     'leak_suspects': leaks, 'result': res}
(ROOT / 'audit.json').write_text(json.dumps(out, indent=1))
for k, v in out.items():
    print(k, v['condition'], 'calls', v['tool_calls'], 'skills', v['skills_invoked'], 'instr', v['instruction_paths_touched'][:8],
          'outside', v['outside_paths'][:3], 'leaks', len(v['leak_suspects']), v['result'])

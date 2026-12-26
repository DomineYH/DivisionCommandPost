#!/usr/bin/env python3
"""Usage: jev_call.py <request.json> <out.json>  — one Jev call with all 14 questions (CLS-1)."""
import json, os, pathlib, sys, urllib.request
R = str(pathlib.Path(__file__).resolve().parents[2] / '.routing') + '/'
pol = json.load(open(R + 'jev_task_routing.json')); router = json.load(open(R + 'models.json'))['router']
req = json.load(open(sys.argv[1]))
ctx = dict(req['context']); ctx['verified_flags'] = {k: v for k, v in req['trusted_flags'].items() if v is not None}
ctx['testing_evidence'] = req['testing_evidence']
body = {'model': router['model'], 'state': {'task': req['task'], 'context': ctx}, 'questions': pol['jev']['questions']}
r = urllib.request.Request(router['base_url'] + router['endpoint'], data=json.dumps(body).encode(), method='POST',
    headers={'Authorization': 'Bearer ' + os.environ[router['api_key_env']], 'Content-Type': 'application/json'})
out = json.load(urllib.request.urlopen(r, timeout=120))
json.dump(out, open(sys.argv[2], 'w'), ensure_ascii=False, indent=1)
print(out.get('model'))
for k, v in out.get('answers', out).items():
    if isinstance(v, dict): print(k, v.get('choice', ''), v.get('noul', ''), v.get('confidence', ''), max(v['probabilities'].values()) if 'probabilities' in v else '')

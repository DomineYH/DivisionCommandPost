import json,re,glob
W='/home/dominelinux/.herdr/worktrees/DivisionCommandPost/jev/wf-20-research-docs/docs/research'
EV={}
for n in '1234':
    for r in json.load(open(f'/mnt/c/dev/DivisionCommandPost/.routing/evidence/EO-wf20-R{n}-r1.json'))['records']: EV[r['id']]=r
S='rok-012 rok-021 rok-051 rok-085 rok-087 rok-117 kpa-005 kpa-013 kpa-044 kpa-062 kpa-087 kpa-089 kpa-100 pva-031 pva-052 pva-109 pva-150 pva-156 pva-157 ija-005 ija-009 ija-029 ija-072 ija-079'.split()
docs=['unit-data.md','conflicts.md','validation-cases.md','factions/rok.md','factions/kpa.md','factions/pva.md','factions/ija.md','sample-check.md']
for i in S:
    r=EV[i]; v=r.get('value') or {}
    print(f"\n## {i} v={v.get('number') if isinstance(v,dict) else v} {v.get('unit') if isinstance(v,dict) else ''} page={r['page']} grade={r['grade']} est={r.get('estimated')}")
    for d in docs:
        for l in open(f'{W}/{d}').read().split('\n'):
            if i in l and d!='sample-check.md':
                k=l.find(i); print(f"  {d}: {l[max(0,k-150):k+60]}"); break

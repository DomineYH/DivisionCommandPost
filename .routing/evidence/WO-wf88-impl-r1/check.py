import re,subprocess,sys
sys.path.insert(0,"/tmp/claude-1000/s/389356598948/scratchpad"); import cmp
doc=open("docs/research/balance.md",encoding="utf8").read(); val=open("docs/research/validation-run.md",encoding="utf8").read()
o,n=cmp.cells(cmp.S+"old-balance.md"),cmp.cells("docs/research/balance.md")
f=lambda r:" / ".join(map(str,r)); bad=0
def want(ok,msg):
    global bad; bad+=not ok; print("OK " if ok else "BAD",msg)
A,P=cmp.IJA,cmp.PVA
for a,d in [("국군",A),("인민군",A),(A,A),(P,A),(P,"국군"),(P,"인민군"),(P,P)]:
    x,y=cmp.pair(o,a,d),cmp.pair(n,a,d); p,q,v,se,m=cmp.diff(x[0],y[0],600)
    row=f"| {a} | {d} | {f(x)} | {f(y)} | {p*100:.1f}% | {q*100:.1f}% | {v*100:+.1f}%p | {se*100:.1f}%p | {m:.1f} |"
    want(row in doc,row)
ALL=["국군","인민군",P,A]; w={(a,d):cmp.pair(n,a,d)[0]/6 for a in ALL for d in ALL}
want(all(20<=v<=80 for v in w.values()),f"16조합 20~80%: {min(w.values()):.1f}~{max(w.values()):.1f}")
same=[(a,d) for a in ALL for d in ALL if cmp.pair(o,a,d)==cmp.pair(n,a,d)]; want(len(same)==9,"그대로인 조합 9")
ija=[k for k in o if k[2]==A]; want(all(int(n[k][5])>int(o[k][5]) and int(n[k][6])<int(o[k][6]) for k in ija),"일본 방어 12칸: 공격 손실 늘고 방어 손실 줆")
out=[k for k in n if not 20<=cmp.wdl(n[k])[0]/2<=80]; want(len(out)==7,f"벗어난 칸 7: {out}")
r=lambda x:int(x/2+.5)
for name in ("횡성","백마고지"):
    k=(name,P,"국군"); a,b=cmp.wdl(o[k]),cmp.wdl(n[k])
    row=[l for l in val.splitlines() if l.startswith(f"| {name}(")][0]
    want(f"국군 방어 승 {r(a[2])}%, 인민지원군 승 {r(a[0])}%" in row and f"국군 방어 승 {r(b[2])}%, 인민지원군 승 {r(b[0])}%" in row,row)
# 옛 시험 표가 글자까지 남았는가(표시와 머리 빼고)
old=open(cmp.S+"old-balance.md",encoding="utf8").read(); t=old[old.index("begin trials"):old.index("end trials")]
want(all(l in doc for l in t.splitlines() if l.startswith("| 국군") or l.startswith("| 인민")),"옛 시험 표 보존")
# 검증 문서의 생성 구간에서 승무패·점수 차 말고는 그대로
g=lambda s:[l for l in s.splitlines() if re.match(r"\| (다부동|유학산|가산|수암산|왜관|횡성|\d+고지|백마고지|철원|공격 |방어 )",l) and "(195" not in l and "이슈" not in l]
want(g(open(cmp.S+"old-validation.md",encoding="utf8").read())==g(val),"검증 문서: 목표·손실 표 그대로")
heads={re.sub(r"[^\w\- ]","",h.lower()).replace(" ","-") for h in re.findall(r"^#+ (.+)$",doc,re.M)}
for src in (doc,val):
    for a in re.findall(r"\]\((?:balance\.md)?#([^)]+)\)",src): want(a in heads,"링크 #"+a)
print("어긋남",bad); sys.exit(bad>0)

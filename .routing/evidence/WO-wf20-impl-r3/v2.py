import sys,re,json; sys.path.insert(0,'/tmp/wf20/impl3')
from lib import *
import glob
files=sorted(glob.glob(R+'/factions/*.md'))+[R+'/validation-cases.md']
# 1) [id, 자료 p.X, 등급] 의 등급·쪽수
n=0; bad=[]
for p in files:
    for m in re.finditer(r'\[((?:rok|kpa|pva|ija)-\d{3}),([^\]]*)\]',open(p).read()):
        i=m.group(1); r=REC[i]; rest=m.group(2); n+=1
        g=re.findall(r',\s*([ABC])(?:등급)?\b',rest)
        if g and g[-1]!=r['grade']: bad.append((p[-20:],i,'grade',g[-1],r['grade']))
        pg=re.search(r'p+\.\s?([0-9ivx]+)',rest)
        if pg and not re.search(r'(?<![0-9])'+pg.group(1)+r'(?![0-9])',r.get('page') or ''): bad.append((p[-20:],i,'page',pg.group(1),r.get('page')))
print('citations checked',n,'mismatch',len(bad))
for b in bad: print(b)
# 2) 본문 수치가 그 줄이 인용한 기록에 있는가
def blob(i):
    r=REC[i]; s=' '.join(str(r.get(k) or '') for k in ('fact','value','section_or_quote','limitations','recommended','page','estimate_basis','question'))
    return s.replace(',','')
miss=[]
for p in files:
    for ln,line in enumerate(open(p).read().split('\n'),1):
        ids=re.findall(r'(?:rok|kpa|pva|ija)-\d{3}',line)
        if not ids: continue
        txt=re.sub(r'\[(?:rok|kpa|pva|ija)-\d{3}[^\]]*\]','',line)
        txt=re.sub(r'\]\([^)]*\)','',txt).replace(',','')
        B=' '.join(blob(i) for i in ids)
        for num in re.findall(r'(?<![A-Za-z\-\.\d])\d{2,}(?:\.\d+)?',txt):
            if num not in B: miss.append((p.split('research/')[1],ln,num,ids[:3]))
print('numbers not found in cited records:',len(miss))
for m in miss: print(m)

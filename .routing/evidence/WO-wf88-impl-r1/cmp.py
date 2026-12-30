import re, sys, math
S = "/tmp/claude-1000/s/389356598948/scratchpad/"
def cells(path):
    t = open(path, encoding="utf8").read()
    t = t[t.index("balance:begin cells"):t.index("balance:end cells")]
    rows = {}
    for l in t.splitlines():
        c = [x.strip() for x in l.strip("|").split("|")]
        if l.startswith("| ") and c[0] in ("다부동", "백마고지", "횡성"):
            rows[tuple(c[:3])] = c[3:]
    assert len(rows) == 48
    return rows
def wdl(c): return [int(x) for x in c[0].split(" / ")]
def pair(rows, a, d): return [sum(x) for x in zip(*(wdl(v) for k, v in rows.items() if k[1:] == (a, d)))]
def diff(w0, w1, n):
    p, q = w0 / n, w1 / n
    se = math.sqrt(p * (1 - p) / n + q * (1 - q) / n)
    return p, q, q - p, se, abs(q - p) / se if se else 0
IJA, PVA = "일본 육군", "인민지원군"
def main():
    old, new = cells(S + "old-balance.md"), cells(sys.argv[1] if len(sys.argv) > 1 else "docs/research/balance.md")
    same = [k for k in old if k[2] != IJA and k[1] != PVA]
    pva = [k for k in old if k[1] == PVA and k[2] != IJA]
    ija = [k for k in old if k[2] == IJA]
    assert (len(same), len(pva), len(ija)) == (27, 9, 12)
    bad = [k for k in same if old[k] != new[k]]
    print("27칸 글자까지 같음:", not bad, bad)
    # columns: wdl, won, drawn, lost, median lead, atk loss, def loss, minutes
    for k in pva:
        o, n = old[k], new[k]
        ok = o[5:] == n[5:] and int(n[4]) == int(o[4]) + 6
        print("9칸", "OK " if ok else "BAD", k, o[0], "->", n[0], "중앙값", o[4], "->", n[4], "손실·길이", o[5:], n[5:])
        if not ok: bad.append(k)
    print("모두 맞음" if not bad else f"어긋남 {bad}")
    print("\n| 공격 | 방어 | 앞의 승 / 무 / 패 | 뒤의 승 / 무 / 패 | 앞 | 뒤 | 차이 | 표준오차 | 배 |")
    for a, d in [("국군", IJA), ("인민군", IJA), (IJA, IJA), (PVA, IJA), (PVA, "국군"), (PVA, "인민군"), (PVA, PVA)]:
        o, n = pair(old, a, d), pair(new, a, d)
        p, q, x, se, m = diff(o[0], n[0], 600)
        f = lambda r: " / ".join(map(str, r))
        print(f"| {a} | {d} | {f(o)} | {f(n)} | {p*100:.1f}% | {q*100:.1f}% | {x*100:+.1f}%p | {se*100:.1f}%p | {m:.1f} |")
if __name__ == "__main__": main()

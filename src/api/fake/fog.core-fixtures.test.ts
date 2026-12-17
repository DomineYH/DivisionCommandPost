// Rust 코어의 진영 장부(crates/core/src/sight.rs)의 대조 자료. 기대값은 전부 fog.ts가 낸다. 코어의 tests/parity.rs가 읽는다.
// 평소에는 파일이 지금 fog.ts와 같은지 보고, UPDATE_CORE_FIXTURES=1이면 파일을 다시 쓴다.
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { Branch, Side, UnitId } from "@/api/types";
import { createFog, recordLosses, refresh } from "@/api/fake/fog";
import type { Sighting, Truth } from "@/api/fake/sim";

const W = 44;
const at = (q: number, r: number) => r * W + q;
const hexOf = (i: number) => ({ q: i % W, r: Math.floor(i / W) });
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

type Ident = [branch: Branch, approx: number, entrenched: 0 | 1, moving: 0 | 1] | null;
type Entry = [unit: number, idx: number, ident: Ident];
// 갱신 한 번: 장부(들어 있는 순서), 보이는 칸, 직전 갱신 뒤의 손실 [부대, 늘어난 양(1/4명), 그 분에 관측했는가]
type Step = { minute: number; mem: Entry[]; vis?: number[]; losses?: [unit: number, quarters: number, observed: 0 | 1][] };

// 부대 0은 보는 진영, 1~12는 상대다.
const UNITS = 13;
const idOf = (n: number) => `u${n}` as UnitId;
const nOf = (id: UnitId) => Number(id.slice(1));

function play(side: Side, steps: Step[]) {
  const fog = createFog(), foe: Side = side === "attacker" ? "defender" : "attacker", lost = range(UNITS).map(() => 0);
  const truth = (s: Step): Truth => ({
    time: s.minute,
    width: W,
    units: lost.map((x, n) => ({ id: idOf(n), side: n ? foe : side, lost: x })),
    ledger: { [side]: new Map(s.mem.map(([n, idx, i]): [UnitId, Sighting] => [idOf(n), { hex: hexOf(idx), ...(i && { branch: i[0], strengthApprox: i[1], entrenched: !!i[2], moving: !!i[3] }) }])) },
    observed: { [side]: new Set((s.losses ?? []).filter((x) => x[2]).map((x) => idOf(x[0]))) },
    visible: { [side]: new Set(s.vis) },
  }) as unknown as Truth;
  return steps.map((s) => {
    const before = truth(s);
    for (const [n, quarters] of s.losses ?? []) lost[n] += quarters / 4;
    const after = truth(s);
    recordLosses(fog, before, after, side);
    refresh(fog, after, side, 0);
    const contacts = [...fog.ledger].map(([id, c]) => [
      nOf(id), Number(c.contactId.slice(1)), at(c.hex.q, c.hex.r),
      c.level === "identified" ? [c.branch, c.strengthApprox, +c.entrenched, +c.moving] : null,
    ]);
    const ghosts = fog.ghosts.map((g) => [at(g.hex.q, g.hex.r), g.lastSeenAt]);
    return { vis: [], losses: [], ...s, want: { contacts, issued: fog.issued, ghosts, seenLoss: fog.seenLoss * 4 } };
  });
}

// 지어낸 전투: 칸 아홉에 적 열둘이라 같은 칸이 잦다. 시각은 대개 1분씩 가고 가끔 뛴다(잔상의 90분 경계).
function invented(seed: number): Step[] {
  let x = seed;
  const rand = () => (x = (x * 48271) % 2147483647) / 2147483647;
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const zone = range(9).map((i) => at(10 + (i % 3), 5 + Math.floor(i / 3)));
  const ident = (): Ident => (rand() < 0.5 ? null : [pick(["inf", "art", "rec"]), 100 * (1 + Math.floor(rand() * 9)), rand() < 0.5 ? 1 : 0, rand() < 0.5 ? 1 : 0]);
  const mem = new Map<number, Entry>();
  let minute = 0;
  return range(40).map((i) => {
    if (i) minute += rand() < 0.85 ? 1 : pick([2, 15, 60, 89, 90, 91]);
    for (const n of range(UNITS).slice(1)) {
      const old = mem.get(n);
      if (old ? rand() < 0.15 : rand() < 0.75) mem.delete(n);
      else {
        if (rand() < 0.1) mem.delete(n); // 한 분 안에 놓쳤다 다시 잡으면 맨 뒤로 간다
        mem.set(n, [n, old && rand() < 0.7 ? old[1] : pick(zone), ident()]);
      }
    }
    const losses = range(UNITS).filter(() => rand() < 0.2).map((n): [number, number, 0 | 1] => [n, Math.floor(rand() * 2000), n && (mem.has(n) || rand() < 0.2) ? 1 : 0]);
    return { minute, mem: [...mem.values()], vis: zone.filter(() => rand() < 0.04), losses };
  });
}

const A = 1, B = 2, C = 3;
const seen = (minute: number, ...mem: [unit: number, idx: number][]): Step => ({ minute, mem: mem.map(([n, idx]) => [n, idx, null]) });
const cases: [name: string, steps: Step[]][] = [
  // fog.test.ts의 세 사례
  ["kept, identified, lost and found", [seen(10, [A, at(14, 15)]), { minute: 20, mem: [[A, at(14, 15), ["inf", 2400, 1, 0]]] }, seen(30), seen(40, [A, at(8, 25)])]],
  ["a ghost of 90 and 91 minutes", [seen(10, [A, at(5, 5)]), ...[12, 50, 100, 101].map((t) => seen(t))]],
  ["a ghost seen again", [seen(10, [A, at(5, 5)]), seen(12), { ...seen(14), vis: [at(5, 5)] }]],
  ["lost on a hex in view", [{ ...seen(10, [A, at(5, 5)]), vis: [at(5, 5)] }, { ...seen(11), vis: [at(5, 5)] }]],
  // 같은 전투를 매분 갱신할 때와 0·2분에만 갱신할 때
  ["every minute", [seen(0, [A, at(10, 3)]), seen(1, [B, at(18, 3)]), seen(2, [A, at(11, 3)], [C, at(12, 3)])]],
  ["every other minute", [seen(0, [A, at(10, 3)]), seen(2, [A, at(11, 3)], [C, at(12, 3)])]],
  // 건너뛴 갱신: 잔상의 시각은 직전 갱신 시각이다
  ["a jump", [seen(10, [A, at(14, 15)]), seen(20, [A, at(14, 16)]), seen(30)]],
  ...range(12).map((i): [string, Step[]] => [`invented ${i + 1}`, invented(i + 1)]),
];

test("코어 대조 자료 fog.json은 지금 fog.ts가 낸 값이다", () => {
  const file = new URL("../../../crates/core/tests/fixtures/fog.json", import.meta.url);
  const now = cases.map(([name, steps], i) => { const side = i % 2 ? "defender" : "attacker"; return { name, side, steps: play(side, steps) }; });
  if (process.env.UPDATE_CORE_FIXTURES) writeFileSync(file, JSON.stringify(now) + "\n");
  expect(now).toEqual(JSON.parse(readFileSync(file, "utf8")));
});

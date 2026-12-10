// 결정 반영(지시서 ②)의 독립 기대값: 오라클 대조와 별개로 결정의 문장을 직접 단언한다.
// 패치와 이식에 같은 잘못을 넣으면 대조는 통과하지만 이 단언은 실패한다.
import { expect, test } from "vitest";
import { createBattle, type Battle } from "./battle";
import type { Commander, Side, State } from "./types";

const COLS = 44;
const hex = (q: number, r: number) => r * COLS + q;
type Put = [side: Side, item: string, q: number, r: number];

// 백마고지(44×30)의 작은 판. 날씨는 늘 맑음, 진지는 0으로 고쳐 관측 거리를 고정한다:
// 24열에서 보병은 2칸까지 식별, 3칸은 미식별, 4칸부터 못 본다. 수색대는 6칸까지 식별.
function mini(units: Put[], commanders: Record<Side, Commander> = { attacker: "manual", defender: "manual" }): Battle {
  const b = createBattle({
    map: "baek", seed: 1,
    sides: { attacker: { nation: "rok", commander: commanders.attacker }, defender: { nation: "kpa", commander: commanders.defender } },
    units: units.map(([side, item, q, r], i) => ({ id: `u${i + 1}`, side, item, name: `u${i + 1}`, grp: "", idx: hex(q, r) })),
  });
  edit(b, (s) => { s.weather = s.weather.map((w) => ({ ...w, k: "clear" })); s.wx = s.weather[0]; for (const u of s.units) u.ent = 0; });
  return b;
}
function edit(b: Battle, f: (s: State) => void) { const s = b.save(); f(s); b.restore(s); }
function put(s: State, n: number, q: number, r: number) { const u = s.units[n - 1]; Object.assign(u, { idx: hex(q, r), q, r }); }
const steps = (b: Battle, n: number) => { for (let i = 0; i < n; i++) b.step(); };
// 양쪽 모두 판이 끝나지 않게 먼 구석에 보병 하나씩 둔다.
const KEEP: Put[] = [["attacker", "reg", 2, 2], ["defender", "reg", 40, 28]];

test("D3: 부대별 lost는 깎인 병력만큼, 와해되면 남은 인원의 절반을 더한다. 진영 손실과 합이 같고 분마다 늘어난 만큼이 그 분의 손실이다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 12], ...KEEP]); // u1·u2가 붙어 있어 분마다 접촉 교전
  edit(b, (s) => { s.units[1].str = 13; });
  const men = b.save().units[1].t.men;
  let prev = 0, killedAt = -1;
  for (let m = 1; m <= 120 && killedAt < 0; m++) {
    b.step();
    const s = b.save(), e = s.units[1];
    if (e.lost > prev) expect(e.hitAt === s.t || !e.alive).toBe(true); // 늘어난 분 = 맞은 분(또는 와해된 분)
    if (!e.alive) killedAt = m;
    prev = e.lost;
  }
  const s = b.save(), e = s.units[1], o = s.units[0];
  expect(killedAt).toBeGreaterThan(0);
  expect(e.lost).toBeCloseTo((men * (13 - e.str)) / 100 + (men * e.str) / 100 * 0.5, 9);
  expect(o.lost).toBeCloseTo((o.t.men * (100 - o.str)) / 100, 9);
  for (const side of ["attacker", "defender"] as const)
    expect(s.units.filter((u) => u.side === side).reduce((a, u) => a + u.lost, 0)).toBeCloseTo(s.sides[side].lost, 9);
});

// 진영 지식(잔상): Ghost 목록이 엔진 상태에 없으면 빈 목록으로 읽는다(지시서 ① 엔진의 빨강 기록용).
const ghostsOf = (s: State, side: Side) => (s as State & { ghosts?: Record<Side, { idx: number; t: number }[]> }).ghosts?.[side] ?? [];

test("D1: 포착이 끊긴 적은 마지막으로 본 칸·시각의 잔상이 되고, 보지 못한 와해나 다른 칸의 재포착으로는 지워지지 않는다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ...KEEP]);
  b.step();
  expect([...b.save().seen.attacker]).toEqual([[2, 2]]);
  edit(b, (s) => put(s, 1, 24, 20)); // 관측자가 물러난다: 적도 그 칸도 안 보인다
  b.step();
  let s = b.save();
  expect(s.seen.attacker.has(2)).toBe(false);
  expect(ghostsOf(s, "attacker")).toEqual([{ idx: hex(24, 11), t: 1 }]);
  edit(b, (x) => { x.units[1].alive = false; }); // 보지 못한 곳에서 와해
  steps(b, 3);
  expect(ghostsOf(b.save(), "attacker")).toEqual([{ idx: hex(24, 11), t: 1 }]);
  edit(b, (x) => { x.units[1].alive = true; put(x, 2, 24, 18); }); // 다른 칸에서 다시 보인다
  b.step();
  s = b.save();
  expect(s.seen.attacker.get(2)).toBe(2);
  expect(ghostsOf(s, "attacker")).toEqual([{ idx: hex(24, 11), t: 1 }]);
});

test("D1: 잔상은 90분이 지나거나 그 칸이 다시 시야에 들어올 때만 지운다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ...KEEP]);
  b.step();
  edit(b, (s) => { put(s, 1, 24, 20); put(s, 2, 30, 26); });
  steps(b, 90); // t = 91: 마지막으로 본 지 90분
  expect(ghostsOf(b.save(), "attacker")).toEqual([{ idx: hex(24, 11), t: 1 }]);
  b.step();
  expect(ghostsOf(b.save(), "attacker")).toEqual([]);

  const c = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ...KEEP]);
  c.step();
  edit(c, (s) => { put(s, 1, 24, 20); put(s, 2, 30, 26); });
  steps(c, 5);
  expect(ghostsOf(c.save(), "attacker")).toHaveLength(1);
  edit(c, (s) => put(s, 1, 24, 13)); // 그 칸이 다시 보인다(적은 거기 없다)
  c.step();
  const s = c.save();
  expect(s.vis.attacker[hex(24, 11)]).toBe(1);
  expect(ghostsOf(s, "attacker")).toEqual([]);
});

test("D1: 내장 AI의 정찰대는 보지 못한 와해 뒤에도 잔상 칸으로 간다", () => {
  // u1 수색대(내장 AI)는 7칸 떨어진 적 칸을 못 본다. u2 보병이 그 적을 보고 물러난다.
  const b = mini([["attacker", "rec", 24, 13], ["attacker", "reg", 24, 8], ["defender", "reg", 24, 6], ...KEEP], { attacker: "builtin", defender: "manual" });
  b.step();
  expect(b.save().seen.attacker.has(3)).toBe(true);
  expect(b.save().vis.attacker[hex(24, 6)]).toBe(1);
  edit(b, (s) => { put(s, 2, 2, 4); s.units[2].alive = false; });
  steps(b, 8); // u1은 (분 + 1) % 10 === 0인 9분에 판단한다
  const patrol = b.takeAiOrders().find((o) => o.n === 1 && o.kind === "patrol");
  expect(patrol?.to).toBe(hex(24, 6));
});

test("U1: 식별 수준은 연속 포착 동안만 잇고, 끊겼다가 같은 칸에서 다시 보이면 새 접촉의 수준이다", () => {
  const b = mini([["attacker", "reg", 24, 12], ["defender", "reg", 24, 10], ...KEEP]);
  b.step();
  expect(b.save().seen.attacker.get(2)).toBe(2); // 2칸: 식별
  edit(b, (s) => put(s, 1, 24, 13));
  b.step();
  expect(b.save().seen.attacker.get(2)).toBe(2); // 3칸이지만 연속 포착이라 식별을 잇는다
  edit(b, (s) => put(s, 1, 24, 20));
  b.step();
  expect(b.save().seen.attacker.has(2)).toBe(false);
  edit(b, (s) => put(s, 1, 24, 13));
  b.step();
  expect(b.save().seen.attacker.get(2)).toBe(1); // 같은 칸, 같은 거리지만 새 접촉: 미식별
});

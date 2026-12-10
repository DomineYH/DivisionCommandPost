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

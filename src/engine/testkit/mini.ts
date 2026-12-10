// 결정 테스트의 작은 판(백마고지 44×30). 테스트 전용.
import { createBattle, type Battle } from "../battle";
import type { Commander, Side, State } from "../types";

export const COLS = 44;
export const hex = (q: number, r: number) => r * COLS + q;
export type Put = [side: Side, item: string, q: number, r: number];

// 백마고지(44×30)의 작은 판. 날씨는 늘 맑음, 진지는 0으로 고쳐 관측 거리를 고정한다:
// 24열에서 보병은 2칸까지 식별, 3칸은 미식별, 4칸부터 못 본다. 수색대는 6칸까지 식별.
export function mini(units: Put[], commanders: Record<Side, Commander> = { attacker: "manual", defender: "manual" }): Battle {
  const b = createBattle({
    map: "baek", seed: 1,
    sides: { attacker: { nation: "rok", commander: commanders.attacker }, defender: { nation: "kpa", commander: commanders.defender } },
    units: units.map(([side, item, q, r], i) => ({ id: `u${i + 1}`, side, item, name: `u${i + 1}`, grp: "", idx: hex(q, r) })),
  });
  edit(b, (s) => { s.weather = s.weather.map((w) => ({ ...w, k: "clear" })); s.wx = s.weather[0]; for (const u of s.units) u.ent = 0; });
  return b;
}
export function edit(b: Battle, f: (s: State) => void) { const s = b.save(); f(s); b.restore(s); }
export function put(s: State, n: number, q: number, r: number) { const u = s.units[n - 1]; Object.assign(u, { idx: hex(q, r), q, r }); }
export const steps = (b: Battle, n: number) => { for (let i = 0; i < n; i++) b.step(); };
// 양쪽 모두 판이 끝나지 않게 먼 구석에 보병 하나씩 둔다.
export const KEEP: Put[] = [["attacker", "reg", 2, 2], ["defender", "reg", 40, 28]];

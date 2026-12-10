import type { GameMinute, Hex, Side, UnitId, UnitTypeId } from "@/api/types";
import { demoMap, typeOf } from "@/api/fake/seed-catalog";
import { makeUnit, type Scenario } from "@/api/fake/sim";

// 각본 전투(계획 2장). 시각마다 누가 무엇을 보는지는 sim.test.ts가 점검한다.
const h = (q: number, r: number): Hex => ({ q, r });
const id = (s: string) => s as UnitId;
const unit = (key: string, side: Side, type: string, name: string, group: string, hex: Hex) =>
  makeUnit(id(key), side, typeOf(type as UnitTypeId)!, name, group, hex);

const paths: Record<string, [GameMinute, Hex][]> = {
  "atk-1": [[0, h(10, 15)], [30, h(6, 15)], [45, h(12, 15)], [70, h(16, 15)]],
  "atk-2": [[0, h(10, 25)], [20, h(4, 25)]],
  "atk-3": [[0, h(4, 15)], [20, h(9, 15)], [30, h(4, 15)]],
  "def-1": [[0, h(20, 15)], [10, h(14, 15)], [30, h(30, 15)], [40, h(8, 25)]],
  "def-2": [[0, h(30, 10)], [50, h(13, 15)]],
  "def-4": [[0, h(30, 28)], [15, h(13, 25)], [20, h(30, 28)]],
};

export function demoScenario(): Scenario {
  return {
    width: demoMap.width,
    height: demoMap.height,
    duration: 180,
    units: [
      unit("atk-1", "attacker", "rok-inf", "공격 1대대", "1연대", h(10, 15)),
      unit("atk-2", "attacker", "rok-inf", "공격 2대대", "1연대", h(10, 25)),
      unit("atk-3", "attacker", "rok-rec", "공격 수색중대", "사단 직할", h(4, 15)),
      unit("atk-4", "attacker", "rok-art", "공격 포병대대", "사단 포병", h(2, 28)),
      unit("def-1", "defender", "kpa-inf", "방어 1대대", "방어 연대", h(20, 15)),
      unit("def-2", "defender", "kpa-inf", "방어 2대대", "방어 연대", h(30, 10)),
      unit("def-3", "defender", "kpa-art", "방어 포병대대", "방어 포병", h(42, 2)),
      unit("def-4", "defender", "kpa-inf", "방어 4대대", "방어 연대", h(30, 28)),
    ],
    objectives: demoMap.objectives.map((o) => ({ id: o.id, hex: o.hex })),
    objectiveOwner: "defender",
    paths: Object.fromEntries(Object.entries(paths).map(([k, v]) => [id(k), v])),
    events: [
      { at: 30, unitId: id("def-1"), kind: "retreat" },
      { at: 50, unitId: id("def-2"), kind: "engage", with: id("atk-1") },
      { at: 55, unitId: id("def-2"), kind: "strength", value: 1200 },
      { at: 60, unitId: id("def-2"), kind: "destroy" },
    ],
  };
}

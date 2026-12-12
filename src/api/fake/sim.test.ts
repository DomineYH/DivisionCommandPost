// 각본 점검: 안개 테스트가 기대는 전환이 진영마다 실제로 일어나는지 본다 (계획 2장 시간표).
import { expect, test } from "vitest";
import type { Hex, Side, UnitId } from "@/api/types";
import { demoScenario } from "@/api/fake/script";
import { ScriptedSim } from "@/api/fake/scripted";
import type { Truth } from "@/api/fake/sim";

const id = (s: string) => s as UnitId;
const A1 = id("atk-1"), A2 = id("atk-2"), A4 = id("atk-4");
const D1 = id("def-1"), D2 = id("def-2"), D3 = id("def-3"), D4 = id("def-4");

function run() {
  const sim = new ScriptedSim(demoScenario());
  const at: Truth[] = [sim.truth()];
  const events = [];
  while (!sim.ended()) {
    events.push(...sim.step());
    at.push(sim.truth());
  }
  return { sim, at, events };
}
const { sim, at, events } = run();
const level = (t: number, side: Side, unit: UnitId) => at[t].seen[side].get(unit) ?? 0;
const sees = (t: number, side: Side, h: Hex) => at[t].visible[side].has(h.r * 44 + h.q);

test("the battle ends on time at minute 180", () => {
  expect(sim.time).toBe(180);
  expect(sim.ended()).toBe("time");
});

test("attacker view follows the timeline", () => {
  for (let t = 0; t < 10; t++) expect(at[t].seen.attacker.size).toBe(0);
  expect(level(10, "attacker", D1)).toBe(1);
  expect(level(20, "attacker", D1)).toBe(2);
  expect(level(30, "attacker", D1)).toBe(0);
  expect(sees(30, "attacker", { q: 14, r: 15 })).toBe(false);
  expect(level(40, "attacker", D1)).toBe(1);
  expect(sees(44, "attacker", { q: 14, r: 15 })).toBe(false);
  expect(sees(45, "attacker", { q: 14, r: 15 })).toBe(true);
  expect(level(50, "attacker", D2)).toBe(2);
  expect(at[60].units.find((u) => u.id === D2)?.status).toBe("destroyed");
  expect(level(60, "attacker", D2)).toBe(0);
  expect(sees(60, "attacker", { q: 13, r: 15 })).toBe(true);
  expect(level(15, "attacker", D4)).toBe(1);
  expect(level(20, "attacker", D4)).toBe(0);
  for (let t = 20; t <= 120; t++) expect(sees(t, "attacker", { q: 13, r: 25 })).toBe(false);
  expect(at[70].objectives.find((o) => o.id === "obj1")?.owner).toBe("attacker");
  expect(events.some((e) => e.kind === "objective" && e.at === 70)).toBe(true);
  expect(events.some((e) => e.kind === "engagement" && e.at === 50)).toBe(true);
});

test("defender view has the same kinds of transitions", () => {
  expect(level(10, "defender", A1)).toBe(1);
  expect(level(30, "defender", A1)).toBe(0);
  expect(sees(30, "defender", { q: 10, r: 15 })).toBe(false);
  expect(level(50, "defender", A1)).toBe(2);
  expect(sees(50, "defender", { q: 10, r: 15 })).toBe(true);
  expect(level(15, "defender", A2)).toBe(1);
  expect(level(20, "defender", A2)).toBe(0);
  expect(level(40, "defender", A2)).toBe(1);
});

test("one unit per side stays hidden the whole battle", () => {
  for (const t of at) {
    expect(t.seen.attacker.has(D3)).toBe(false);
    expect(t.seen.defender.has(A4)).toBe(false);
  }
});

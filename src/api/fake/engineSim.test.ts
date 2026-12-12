// EngineSim(규칙 엔진 어댑터): 좌표 변환, truth 메모, 사건 변환, 죽은 부대 명령 거부(F-1), 입력 기록.
import { expect, test } from "vitest";
import type { Hex, Side, UnitId } from "@/api/types";
import { EngineSim } from "@/api/fake/engineSim";
import type { BattleSetup } from "@/engine";

const COLS = 44;
const id = (s: string) => s as UnitId;
type Put = [side: Side, item: string, q: number, r: number];
const setup = (units: Put[]): BattleSetup => ({
  map: "baek",
  seed: 7,
  sides: { attacker: { nation: "rok", commander: "manual" }, defender: { nation: "kpa", commander: "manual" } },
  units: units.map(([side, item, q, r], i) => ({ id: `u${i + 1}`, side, item, name: `u${i + 1}`, grp: "", idx: q < 0 ? -1 : r * COLS + q })),
});
const KEEP: Put[] = [["attacker", "reg", 2, 2], ["defender", "reg", 40, 28]];
const steps = (s: EngineSim, n: number) => Array.from({ length: n }, () => s.step()).flat();

test("truth: engine units in API shape, memoised until the next step or input", () => {
  const sim = new EngineSim(setup([...KEEP, ["attacker", "m3", 20, 3]]));
  const t = sim.truth();
  expect(sim.truth()).toBe(t);
  const art = t.units.find((u) => u.id === "u3")!;
  expect(art).toMatchObject({ typeId: "rok-m3", branch: "art", hex: { q: 20, r: 3 }, side: "attacker", manual: false, lost: 0, status: "ok" });
  expect(art.strength).toBe(art.strengthMax);
  expect(t.env).toEqual({ weather: { kind: expect.any(String), tempC: expect.any(Number) }, night: false, sunsetAt: expect.any(Number) });
  sim.setManual(id("u3"), true);
  expect(sim.truth()).not.toBe(t);
  expect(sim.truth().units.find((u) => u.id === "u3")!.manual).toBe(true);
  const t2 = sim.truth();
  sim.step();
  expect(sim.truth()).not.toBe(t2);
  expect(sim.truth().time).toBe(1);
});

test("F-1: orders to a unit that is gone are refused, fire and stop included", () => {
  const sim = new EngineSim(setup([...KEEP, ["attacker", "m3", -1, -1]]));
  sim.step();
  for (const o of [{ type: "stop" as const }, { type: "fire" as const, at: { q: 20, r: 10 } }, { type: "move" as const, to: { q: 3, r: 2 } }])
    expect(sim.apply("attacker", id("u3"), o)).toBe("unit_gone");
  expect(sim.apply("defender", id("u1"), { type: "stop" })).toBe("not_your_unit");
  expect(sim.apply("attacker", id("u1"), { type: "move", to: { q: 99, r: 2 } })).toBe("bad_hex");
  expect(sim.inputs()).toEqual([]);
});

test("events: a fire mission is one shelling on its first minute of fire for effect, not one per minute", () => {
  const sim = new EngineSim(setup([...KEEP, ["attacker", "m3", 20, 3], ["defender", "reg", 20, 9]]));
  const at: Hex = { q: 20, r: 9 };
  expect(sim.apply("attacker", id("u3"), { type: "fire", at })).toBeNull();
  const ev = steps(sim, 40).filter((e) => e.kind === "shelling");
  expect(ev).toHaveLength(1);
  expect(ev[0]).toMatchObject({ kind: "shelling", hex: at, by: "attacker" });
  expect(sim.truth().units.find((u) => u.id === "u4")!.lost).toBeGreaterThan(0);
});

test("events: an assault is one engagement naming both units; losses count in lost", () => {
  const sim = new EngineSim(setup([...KEEP, ["attacker", "reg", 20, 8], ["defender", "reg", 20, 9]]));
  sim.step();
  expect(sim.apply("attacker", id("u3"), { type: "attack", target: id("u4"), toward: { q: 20, r: 9 } })).toBeNull();
  const ev = steps(sim, 20).filter((e) => e.kind === "engagement");
  expect(ev).toHaveLength(1);
  expect(ev[0]).toMatchObject({ units: ["u3", "u4"], hex: expect.objectContaining({ q: expect.any(Number) }) });
  const t = sim.truth();
  expect(t.lost.attacker + t.lost.defender).toBeGreaterThan(0);
});

test("inputs: every input the engine took, in order with its minute; feeding them again gives the same hash", () => {
  const s = setup([...KEEP, ["attacker", "reg", 20, 8], ["defender", "reg", 20, 9], ["attacker", "m3", 20, 3]]);
  const live = new EngineSim(s);
  live.step();
  live.apply("attacker", id("u3"), { type: "attack", target: id("u4"), toward: { q: 20, r: 9 } });
  live.setManual(id("u5"), true);
  steps(live, 3);
  live.aim(id("u3"), { q: 20, r: 10 });
  live.setCommander("defender", "builtin");
  steps(live, 30);
  const inputs = live.inputs();
  expect(inputs.map((x) => [x.at, x.order, x.kind])).toEqual([[1, 0, "order"], [1, 1, "manual"], [4, 0, "aim"], [4, 1, "commander"]]);
  expect(JSON.parse(JSON.stringify(inputs))).toEqual(inputs);

  const again = new EngineSim(s);
  for (let i = 0; again.time < live.time; again.step()) while (i < inputs.length && inputs[i].at === again.time) again.feed(inputs[i++]);
  expect(again.hash()).toBe(live.hash());
  expect(again.inputs()).toEqual(inputs);
});

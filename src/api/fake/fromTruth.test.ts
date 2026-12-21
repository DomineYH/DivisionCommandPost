// refresh의 계약(#49 host 결정 H3): 연결은 서버가 쥐고 넘긴다. 엔진은 끊긴 연결과 실제로 바뀐 겨눔을 나눠 돌려준다. WASM 핸들도 같은 모양을 따른다.
import { expect, test } from "vitest";
import type { ContactId, Hex, Side, UnitId } from "@/api/types";
import { FromTruth } from "@/api/fake/fromTruth";
import { makeUnit, ScriptedSim, scriptType } from "@/api/fake/scripted";

const h = (q: number, r: number): Hex => ({ q, r });
const id = (s: string) => s as UnitId;
const unit = (s: string, side: Side, hex: Hex) => makeUnit(id(s), side, scriptType(side === "attacker" ? "rok-inf" : "kpa-inf"), s, "g", hex);

test("refresh tells cut links apart from re-aimed attacks, in link order, and leaves the links to the server", () => {
  // d1은 1분에 시야 밖으로, d2는 시야 안의 다른 칸으로 간다
  const sim = new FromTruth(new ScriptedSim({
    width: 44, height: 30, duration: 180, objectives: [], objectiveOwner: "defender", events: [],
    units: [unit("a1", "attacker", h(10, 15)), unit("a2", "attacker", h(10, 16)), unit("a3", "attacker", h(10, 17)), unit("d1", "defender", h(13, 15)), unit("d2", "defender", h(13, 17))],
    paths: { [id("d1")]: [[1, h(35, 15)]], [id("d2")]: [[1, h(12, 18)]] },
  }), {});
  expect(sim.refresh("attacker", new Map())).toEqual({ cut: [], aimed: [] });
  const [c1, c2] = ["c1", "c2"] as ContactId[];
  expect([sim.resolve("attacker", c1), sim.resolve("attacker", c2)]).toEqual([{ unitId: "d1", hex: h(13, 15) }, { unitId: "d2", hex: h(13, 17) }]);

  const links = new Map([[id("a3"), c1], [id("a2"), c2], [id("a1"), c1]]);
  for (const [a, c] of links) {
    const { unitId: target, hex: toward } = sim.resolve("attacker", c)!;
    expect(sim.apply("attacker", a, { type: "attack", target, toward })).toBeNull();
  }
  sim.apply("attacker", id("a3"), { type: "stop" }); // 연결만 남고 공격은 끝난 부대
  expect(sim.refresh("attacker", links)).toEqual({ cut: [], aimed: [] }); // 같은 칸이면 겨눔을 넣지 않는다

  sim.step();
  expect(sim.resolve("attacker", c1)).toEqual({ unitId: "d1", hex: h(13, 15) }); // 다음 refresh까지 표는 그대로다
  expect(sim.refresh("attacker", links)).toEqual({ cut: ["a3", "a1"], aimed: [{ unitId: "a2", toward: h(12, 18) }, { unitId: "a1", toward: null }] });
  expect(links.size).toBe(3);
  expect(sim.resolve("attacker", c1)).toBeNull();
  expect(sim.view("attacker", links).myUnits.map((u) => u.order)).toEqual([{ type: "move", to: h(13, 15) }, { type: "attack", target: "c2" }, { type: "hold" }]);
});

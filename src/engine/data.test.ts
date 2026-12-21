import { statSync } from "node:fs";
import { expect, test } from "vitest";
import { MAPS, RAW_MAPS } from "./data/maps";
import { NATIONS } from "./data/nations";
import { SCENARIOS, WX } from "./data/scenarios";
import { applyPatches, DEMO_SHA256, loadDemo, RNG_PROBE } from "./testkit/demo";

const demo = loadDemo();
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

test("편제표는 데모의 WG.NATIONS와 같다(본부가 맨 앞)", () => {
  const oracle = plain(demo.WG.NATIONS);
  for (const k of Object.keys(oracle)) delete oracle[k].byId;
  expect(plain(NATIONS)).toEqual(oracle);
  for (const n of Object.values(NATIONS)) expect(n.items[0].id).toBe("hq");
});

test("전장 날짜·기후와 날씨 계수는 데모의 WG.SCN·WG.WX와 같다", () => {
  expect(plain(SCENARIOS)).toEqual(plain(demo.WG.SCN));
  expect(plain(WX)).toEqual(plain(demo.WG.WX));
});

test("전장 칸 자료는 데모의 WG_MAPS에서 화면용 픽셀 자료만 뺀 것이다", () => {
  expect(RAW_MAPS.map((m) => m.id)).toEqual(demo.maps.map((m) => m.id));
  for (const [i, raw] of demo.maps.entries()) {
    const { hm, wm, ...cells } = plain(raw);
    expect(hm.length).toBeGreaterThan(100_000);
    expect(wm.length).toBeGreaterThan(0);
    expect(plain(RAW_MAPS[i])).toEqual(cells);
  }
});

test("준비한 전장은 데모 prepMap과 같다", () => {
  for (const raw of demo.maps) {
    const o = demo.WG.prepMap(raw), m = MAPS[raw.id as keyof typeof MAPS];
    for (const k of ["elA", "terA", "stA", "rdA", "townA", "cx", "cz"] as const) expect(Array.from(m[k])).toEqual(Array.from(o[k] as ArrayLike<number>));
    expect(m.nb).toEqual(plain(o.nb));
    expect(m.objIdx).toEqual(plain(o.objIdx));
  }
});

test("전장 JSON은 칸 자료만이라 작다(번들에 픽셀 고도가 들어가지 않는다)", () => {
  for (const id of ["dabu", "baek", "hoeng"]) expect(statSync(new URL(`../../docs/research/data/maps/${id}.json`, import.meta.url)).size).toBeLessThan(16_000);
});

test("오라클 패치는 find가 정확히 한 번 나와야 적용된다", () => {
  const patch = (find: string) => [{ id: "T", decision: "test", find, replace: "x" }];
  expect(applyPatches("a b c", patch("b"))).toBe("a x c");
  expect(() => applyPatches("a b c", patch("z"))).toThrow(/0번/);
  expect(() => applyPatches("b b", patch("b"))).toThrow(/2번/);
});

test("오라클은 고정한 HTML에 관측 패치만 걸고, 난수 상태를 읽을 수 있다", () => {
  expect(DEMO_SHA256).toMatch(/^[0-9a-f]{64}$/);
  expect(RNG_PROBE.every((p) => p.decision === "harness")).toBe(true);
  const r = demo.WG.newGame(demo.WG.prepMap(demo.maps[0]), { player: "rok", enemy: "kpa", role: "atk", credits: 100, seed: 5 }).rng;
  const before = r.state();
  r();
  expect(r.state()).toBe((before + 0x6d2b79f5) | 0);
});

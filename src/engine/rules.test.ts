// 전투 밖 규칙(S2): 날씨, 거리·시야선, 편성, 자동 배치를 데모와 값 그대로 대조한다.
import { expect, test } from "vitest";
import { MAPS } from "./data/maps";
import { NATIONS } from "./data/nations";
import { SCENARIOS } from "./data/scenarios";
import { aiPick, autoDeploy, buildRoster } from "./deploy";
import { dist, los } from "./hex";
import { rand } from "./rng";
import { loadDemo } from "./testkit/demo";
import type { MapId, NationId } from "./types";
import { genWeather } from "./weather";

const demo = loadDemo(), { WG } = demo;
const MAP_IDS: MapId[] = ["dabu", "baek", "hoeng"];
const NATION_IDS = Object.keys(NATIONS) as NationId[];
const prepared = Object.fromEntries(demo.maps.map((m) => [m.id, WG.prepMap(m)]));
const newDemoGame = (id: MapId, seed: number, atk: NationId = "rok", def: NationId = "kpa") =>
  WG.newGame(prepared[id], { player: atk, enemy: def, role: "atk", credits: 100, seed });

test.each(MAP_IDS.flatMap((id) => [0, 1, 12345, 987654321].map((seed) => [id, seed] as const)))("날씨 13구간: %s 시드 %i", (id, seed) => {
  const g = newDemoGame(id, seed), s = { rng: (seed || 12345) | 0 };
  expect(genWeather(SCENARIOS[id], s, 13)).toEqual(JSON.parse(JSON.stringify(g.weather)));
  expect(s.rng).toBe(g.rng.state()); // 난수 소비량까지 같다
});

test.each(MAP_IDS)("거리·시야선: %s의 무작위 칸 쌍 3000개", (id) => {
  const m = MAPS[id], o = prepared[id], s = { rng: 99 };
  for (let k = 0; k < 3000; k++) {
    const a = (rand(s) * m.n) | 0, b = (rand(s) * m.n) | 0;
    expect([dist(m, a, b), los(m, a, b)]).toEqual([WG.dist(o, a, b), WG.los(o, a, b)]);
  }
});

test.each(NATION_IDS.flatMap((n) => [0, 40, 100, 130, 250].map((c) => [n, c] as const)))("aiPick: %s 크레딧 %i", (n, credits) => {
  expect(aiPick(n, credits)).toEqual(JSON.parse(JSON.stringify(WG.aiPick(n, credits))));
});

test.each(NATION_IDS)("buildRoster는 데모 addForce와 같은 순서·이름·소속이다: %s", (n) => {
  const all = Object.fromEntries(NATIONS[n].items.map((it) => [it.id, it.max]));
  for (const picks of [aiPick(n, 130), all]) {
    const g = newDemoGame("dabu", 1, n, n);
    WG.addForce(g, "B", picks);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 데모 부대
    const oracle = g.units.map((u: any) => [u.id, u.t.id, u.name, u.grp]);
    expect(buildRoster(n, picks).map((x, i) => [i + 1, x.item.id, x.name, x.grp])).toEqual(oracle);
  }
});

test.each(MAP_IDS.flatMap((id) => NATION_IDS.map((n) => [id, n] as const)))("autoDeploy: %s에서 %s, 공격·방어 양쪽", (id, n) => {
  const other: NationId = n === "rok" ? "kpa" : "rok";
  for (const [atk, def] of [[n, other], [other, n]] as const) {
    const g = newDemoGame(id, 1, atk, def);
    WG.addForce(g, "B", WG.aiPick(atk, g.sides.B.credits)); WG.addForce(g, "R", WG.aiPick(def, g.sides.R.credits));
    WG.autoDeploy(g, "R"); WG.autoDeploy(g, "B");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 데모 부대
    const at = (side: string) => g.units.filter((u: any) => u.side === side).map((u: any) => u.idx);
    const items = (nation: NationId, credits: number) => buildRoster(nation, aiPick(nation, credits)).map((x) => x.item);
    expect(autoDeploy(MAPS[id], "attacker", items(atk, g.sides.B.credits))).toEqual(at("B"));
    expect(autoDeploy(MAPS[id], "defender", items(def, g.sides.R.credits))).toEqual(at("R"));
  }
});

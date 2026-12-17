// 코어의 자료·편성·배치 함수가 TS 엔진과 같은 값을 낸다(#49). 전투 전의 함수들이라 수 형식의 차이가 없다: 하나라도 다르면 이식이 틀린 것이다.
import { expect, test, vi } from "vitest";
import type { FactionId, MapId, Side } from "@/api/types";
import { aiPick, autoDeploy, buildRoster, canPlace, dist, zone } from "@/api/core";
import { coreData, deployUnits } from "@/api/core/data";
import { catalog, maps } from "@/api/fake/data";
import { line, roomMatch } from "@/api/fake/testkit";
import * as ts from "@/engine";

vi.setConfig({ testTimeout: 60_000 });

const MAP_IDS = ["dabu", "baek", "hoeng"] as const;
const FACTIONS: FactionId[] = ["rok", "kpa", "pva", "ija"];
const SIDES: Side[] = ["attacker", "defender"];
const itemsOf = (f: FactionId) => ts.NATIONS[f].items;
const counts = (f: FactionId, picks: ts.Picks) => itemsOf(f).map((it) => picks[it.id] ?? 0);

test("the catalog and the maps are those of the TypeScript engine's data", () => {
  const want = structuredClone(catalog);
  // 도감 화면 개발용 가짜 출처는 data.ts만 갖는다. 값은 같다
  const cited = want.unitTypes.find((t) => t.id === "rok-reg")!.stats;
  expect(cited.strength.sources).not.toEqual([]);
  cited.strength = { value: cited.strength.value, estimated: false, sources: [] };
  const core = coreData();
  expect(core.catalog).toEqual(want);
  expect(core.maps).toEqual(maps);
});

test("aiPick buys the same for every nation and credits from 0 to 200", () => {
  for (const f of FACTIONS) for (let credits = 0; credits <= 200; credits++) expect(Array.from(aiPick(f, credits))).toEqual(counts(f, ts.aiPick(f, credits)));
});

// 크레딧별 내장 AI 편성과 상한까지 채운 편성
const loadouts = (f: FactionId): ts.Picks[] => [
  ...[0, 20, 60, 100, 130, 200].map((credits) => ts.aiPick(f, credits)),
  Object.fromEntries(itemsOf(f).map((it) => [it.id, it.max])),
];

test("buildRoster and autoDeploy give the same units the same names and hexes", () => {
  for (const f of FACTIONS) for (const picks of loadouts(f)) {
    const roster = ts.buildRoster(f, picks), items = roster.map((u) => itemsOf(f).indexOf(u.item));
    const core = JSON.parse(buildRoster(f, Uint8Array.from(counts(f, picks))));
    expect(core).toEqual(roster.map((u, i) => ({ item: items[i], name: u.name, grp: u.grp })));
    for (const map of MAP_IDS) for (const side of SIDES)
      expect(Array.from(autoDeploy(map, side, f, Uint8Array.from(items))), `${f} ${map} ${side}`).toEqual(ts.autoDeploy(ts.MAPS[map], side, roster.map((u) => u.item)));
  }
});

test("zone and canPlace agree on every hex, for every item of every nation", () => {
  for (const map of MAP_IDS) for (const side of SIDES) {
    const m = ts.MAPS[map], occ = Uint8Array.from({ length: m.n }, (_, i) => Number(i % 3 === 0));
    expect(Array.from(zone(map, side))).toEqual(ts.zone(m, side));
    for (const f of FACTIONS) itemsOf(f).forEach((it, k) => {
      const hexes = (can: (i: number) => boolean) => Array.from(occ.keys()).filter(can);
      expect(hexes((i) => canPlace(map, side, f, k, i, occ)), `${map} ${side} ${f}-${it.id}`).toEqual(hexes((i) => ts.canPlace(m, side, it, i, occ)));
    });
  }
});

test("dist agrees on every pair of hexes", () => {
  for (const map of MAP_IDS) {
    const m = ts.MAPS[map];
    let wrong = 0;
    for (let a = 0; a < m.n; a++) for (let b = 0; b < m.n; b++) if (dist(map, a, b) !== ts.dist(m, a, b)) wrong++;
    expect(wrong, map).toBe(0);
  }
});

// 배치 화면의 부대(H7). 놓기 전의 칸은 null이고, 놓은 부대만 칸을 갖는다.
test("deployUnits are the units that the server shows while deploying: hex null until placed", async () => {
  const { atk, def, matchId } = await roomMatch();
  const loadout = [line("kpa-reg", 2), line("kpa-a76", 1), line("kpa-rec", 1)];
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });
  await def.submitLoadout(matchId, { faction: "kpa", units: loadout, command: { mode: "manual" } });
  const shown = async () => {
    const r = await def.sync(matchId);
    return r.phase === "deploy" ? r.myUnits : [];
  };
  const core = (deployment: Parameters<typeof deployUnits>[2]["deployment"]) => deployUnits("dabu" as MapId, "defender", { faction: "kpa", loadout, deployment });
  const units = core([]);
  expect(units.map((u) => u.hex)).toEqual(Array(9).fill(null));
  expect(units).toEqual(await shown());

  const { id: unitId, typeId } = units[1], hex = { q: 22, r: 12 };
  await def.submitDeploy(matchId, { placements: [{ unitId, hex }], draft: true });
  expect(core([{ unitId, typeId, hex }])).toEqual(await shown());
  expect((await shown()).filter((u) => u.hex)).toHaveLength(1);
});

test("a name that the core does not know is thrown back by the argument it was given for", () => {
  expect(() => zone("moon", "attacker")).toThrow("map");
  expect(() => canPlace("dabu", "attacker", "rok", 1, 0, new Uint8Array(3))).toThrow("occ");
});

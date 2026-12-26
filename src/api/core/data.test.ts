// 도감의 수치는 근거 JSON의 값이고(#53), 전장은 docs/research/data의 원본이다. 편성과 자동 배치의 정확한 값은 코어가 굳은 시험 자료로 본다(crates/core/tests/parity.rs). 경계의 zone·canPlace·dist가 코어의 값이라는 것은 crates/wasm/tests/data.rs가 본다.
import { expect, test, vi } from "vitest";
import type { Basis, FactionId, Hex, MapId, Side, UnitId, UnitType, UnitTypeId } from "@/api/types";
import { aiPick, autoDeploy, buildRoster, canPlace, zone } from "@/api/core";
import notes from "@/api/core/catalog-notes.json";
import { basis, coreData, deployUnits } from "@/api/core/data";
import { catalog, maps } from "@/api/fake/data";
import { line, roomMatch } from "@/api/fake/testkit";

vi.setConfig({ testTimeout: 60_000 });

const MAP_IDS = ["dabu", "baek", "hoeng"] as const;
const FACTIONS: FactionId[] = ["rok", "kpa", "pva", "ija"];
const SIDES: Side[] = ["attacker", "defender"];
const MOBILITY = { foot: "도보", truck: "차량", horse: "마필", track: "궤도" };
const itemsOf = (f: FactionId) => coreData().catalog.unitTypes.filter((t) => t.faction === f);

test("every number in the catalog is the value that the notes give a reason for", () => {
  const { unitTypes } = coreData().catalog;
  const shown = unitTypes.map(({ id, cost, cap, stats }) => [id, Object.fromEntries(Object.entries({ ...stats, cost: { value: cost }, cap: { value: cap } }).map(([k, x]) => [k, x?.value ?? null]))]);
  const noted = FACTIONS.flatMap((f) => Object.entries(notes.factions[f].periods[0].units).map(([id, u]) => [`${f}-${id}`, {
    strength: u.men.value, softAttack: u.sa.value, hardAttack: u.ha.value, defense: u.df.value, mobility: MOBILITY[u.mv.value as keyof typeof MOBILITY],
    detection: u.spot.value, range: u.rng.value, ammo: u.ammo.value || null, cost: u.cost.value, cap: u.max.value,
  }]));
  expect(noted).toHaveLength(38);
  expect(Object.fromEntries(shown)).toEqual(Object.fromEntries(noted));
});

test("the catalog names the nations and says what a unit is made of", () => {
  const { factions, unitTypes } = coreData().catalog;
  expect(factions.map((f) => [f.id, f.name])).toEqual([["rok", "국군"], ["kpa", "북한군"], ["pva", "중국군"], ["ija", "일본군"]]);
  expect(factions.every((f) => f.era && f.description)).toBe(true);
  expect(unitTypes.every((t) => t.description && t.id.startsWith(`${t.faction}-`))).toBe(true);
  const { name, branch, size, organization, units } = unitTypes.find((t) => t.id === "kpa-reg")!;
  expect({ name, branch, size, organization, units }).toEqual({ name: "보병연대 (3개 대대)", branch: "inf", size: "II", organization: "대대 3개", units: 3 });
});

// 값은 docs/research/data/maps의 원본에서 손으로 옮겼다. 지형·길 칸은 수로, 자리는 몇 칸으로 본다.
test("the maps have the size, the terrain, the roads, the objectives and the hour of start of the battlefields", () => {
  const count = (xs: string[]) => Object.fromEntries([...new Set(xs)].sort().map((x) => [x, xs.filter((y) => y === x).length]));
  const shown = coreData().maps.map((m) => ({
    id: m.id, name: m.name, size: [m.width, m.height, m.elevation.length], terrain: count(m.terrain), elevation: [...m.elevation.slice(0, 3), Math.max(...m.elevation)],
    roads: m.roads.length, streams: m.streams.length, towns: m.towns, objectives: m.objectives.map((o) => [o.id, o.name, o.hex.q, o.hex.r, o.points]), startHour: m.startHour, history: m.history.slice(0, 12),
  }));
  const size = [44, 30, 1320], hex = (q: number, r: number) => r * 44 + q;
  expect(shown).toEqual([
    {
      id: "dabu", name: "다부동", size, terrain: { plain: 165, hill: 578, mountain: 517, river: 60 }, elevation: [39, 35, 33, 843], roads: 104, streams: 8,
      towns: [hex(30, 3), hex(26, 13), hex(5, 27)], startHour: 6, history: "1950년 8월, 국군",
      objectives: [["obj1", "다부동", 26, 13, 3], ["obj2", "유학산", 23, 8, 3], ["obj3", "가산", 38, 15, 2], ["obj4", "수암산", 13, 10, 1], ["obj5", "왜관", 5, 27, 2]],
    },
    {
      id: "baek", name: "백마고지", size, terrain: { plain: 601, hill: 629, mountain: 90 }, elevation: [250, 194, 194, 522], roads: 65, streams: 117,
      towns: [hex(31, 20)], startHour: 6, history: "1952년 10월 6일",
      objectives: [["obj1", "백마고지", 21, 11, 4], ["obj2", "철원", 31, 20, 3], ["obj3", "359고지", 12, 20, 1], ["obj4", "261고지", 6, 12, 1], ["obj5", "254고지", 21, 18, 1]],
    },
    {
      id: "hoeng", name: "횡성", size, terrain: { plain: 98, hill: 778, mountain: 444 }, elevation: [297, 317, 308, 841], roads: 80, streams: 93,
      towns: [hex(28, 28)], startHour: 21, history: "1951년 2월 11일",
      objectives: [["obj1", "횡성", 28, 28, 4], ["obj2", "350고지", 30, 14, 1], ["obj3", "315고지", 33, 21, 1], ["obj4", "295고지", 38, 12, 1]],
    },
  ]);
  const dabu = coreData().maps[0];
  expect(dabu.subtitle).toBe("낙동강 방어선 · 경북 칠곡");
  expect(dabu.roads).toContain(hex(26, 13));
});

// 도감에 보이는 능력치와 근거 JSON의 칸
const NOTED: [keyof UnitType["stats"], string][] = [
  ["strength", "men"], ["softAttack", "sa"], ["hardAttack", "ha"], ["defense", "df"], ["mobility", "mv"], ["detection", "spot"], ["range", "rng"], ["ammo", "ammo"],
];
test("every stat in the catalog shows the records of its note, in their order, and a game rule value shows none", () => {
  const { unitTypes } = coreData().catalog;
  const sources: Record<string, { grade: string; cite: string; page: string }> = notes.sources;
  let cited = 0, rule = 0;
  for (const f of FACTIONS) for (const [id, unit] of Object.entries(notes.factions[f].periods[0].units)) {
    const { stats } = unitTypes.find((t) => t.id === `${f}-${id}`)!;
    for (const [key, column] of NOTED) {
      const stat = stats[key], note = (unit as unknown as Record<string, { status: string; records: string[]; estimated: boolean }>)[column];
      if (!stat) continue; // 탄약이 없는 부대
      expect({ estimated: stat.estimated, sources: stat.sources }, `${f}-${id} ${key}`).toEqual({
        estimated: note.estimated, sources: note.status === "calc" ? note.records.map((r) => sources[r]) : [],
      });
      if (stat.sources.length) cited++;
      else rule++;
    }
  }
  expect([unitTypes.length, cited, rule]).toEqual([38, 55, 225]);
});

test("a game rule value shows no source even if its note has records", () => {
  const note = { records: ["rok-003"], estimated: false };
  expect(basis({ ...note, status: "calc" })).toEqual({ estimated: false, sources: [notes.sources["rok-003"]], rule: null });
  expect(basis({ ...note, status: "rule", why: "식 없음" })).toEqual({ estimated: false, sources: [], rule: "no_formula" });
});

test("a game rule value whose reason is not on the list is thrown back", () => {
  for (const why of [undefined, "", "미정", "constructor"]) expect(() => basis({ status: "rule", why, records: [], estimated: false }), String(why)).toThrow("사유");
});

test("every value in the catalog is either cited or a game rule value with its reason", () => {
  const { unitTypes } = coreData().catalog;
  const count = (all: Basis[]) => {
    const n: Record<string, number> = {};
    for (const b of all) {
      const kind = b.rule ?? (b.sources.length ? "cited" : "unsourced");
      n[kind] = (n[kind] ?? 0) + 1;
    }
    return n;
  };
  expect(count(unitTypes.flatMap((t) => Object.values(t.stats).filter((s) => s !== null)))).toEqual({ cited: 55, no_record: 163, no_formula: 38, structure: 24 });
  expect(count(unitTypes.map((t) => t.costBasis))).toEqual({ cited: 25, from_rules: 9, structure: 4 });
  expect(count(unitTypes.map((t) => t.capBasis))).toEqual({ cited: 13, no_record: 21, structure: 4 });
});

test("the cost and the cap show the records of their own notes", () => {
  const { costBasis, capBasis } = coreData().catalog.unitTypes.find((t) => t.id === "rok-reg")!;
  expect(costBasis).toEqual({ estimated: true, sources: [notes.sources["rok-003"]], rule: null });
  expect(capBasis).toEqual({ estimated: false, sources: [notes.sources["rok-001"]], rule: null });
});

test("the sources are those of the research records", () => {
  const stats = (id: string) => coreData().catalog.unitTypes.find((t) => t.id === id)!.stats;
  const { strength } = stats("rok-reg");
  expect([strength.estimated, strength.sources]).toEqual([true, [{ grade: "A", cite: expect.stringContaining("South to the Naktong"), page: "인쇄 p.15 (Table 1) / PDF p.43" }]]);
  const onlyC = coreData().catalog.unitTypes.flatMap((t) => Object.entries(t.stats).flatMap(([key, s]) => (s?.sources.length && s.sources.every((c) => c.grade === "C") ? [`${t.id} ${key}`] : [])));
  expect(onlyC.sort()).toEqual(["pva-kat mobility", "pva-reg defense", "pva-reg strength", "rok-mor range"]);
});

test("the fake server shows the catalog and the maps of the core as they are", () => {
  expect({ catalog: catalog(), maps: maps() }).toEqual(coreData());
});

test("the built-in AI's loadouts are paid for and within the caps, and the standard loadouts are those for 100 credits", () => {
  const { standardLoadouts } = coreData().catalog;
  for (const f of FACTIONS) {
    const items = itemsOf(f);
    for (let credits = 0; credits <= 200; credits++) {
      const picks = Array.from(aiPick(f, credits));
      expect(picks.reduce((sum, n, i) => sum + n * items[i].cost, 0), `${f} ${credits}`).toBeLessThanOrEqual(credits);
      expect(picks.every((n, i) => n <= items[i].cap), `${f} ${credits}`).toBe(true);
    }
    const bought = Array.from(aiPick(f, 100)).flatMap((count, i) => (count ? [{ typeId: items[i].id, count }] : []));
    expect(bought.length).toBeGreaterThan(0);
    expect(standardLoadouts.find((l) => l.faction === f)!.units).toEqual(bought);
  }
});

// 크레딧별 내장 AI 편성과 상한까지 채운 편성(본부는 사지 않는다)
const loadouts = (f: FactionId) => [...[0, 20, 60, 100, 130, 200].map((credits) => Array.from(aiPick(f, credits))), itemsOf(f).map((t) => (t.cost ? t.cap : 0))];

test("buildRoster gives a headquarters and every unit bought, and autoDeploy puts each on a free hex that takes it", () => {
  for (const f of FACTIONS) for (const picks of loadouts(f)) {
    const items = itemsOf(f), roster: { item: number; name: string; grp: string }[] = JSON.parse(buildRoster(f, Uint8Array.from(picks)));
    const hq = items.findIndex((t) => t.branch === "hq");
    expect(items.map((_, i) => roster.filter((u) => u.item === i).length)).toEqual(items.map((t, i) => (i === hq ? 1 : picks[i] * t.units)));
    for (const map of MAP_IDS) for (const side of SIDES) {
      const occ = new Uint8Array(coreData().maps.find((m) => m.id === map)!.terrain.length), hexes = Array.from(autoDeploy(map, side, f, Uint8Array.from(roster, (u) => u.item)));
      expect(hexes, `${f} ${map} ${side}`).toHaveLength(roster.length);
      hexes.forEach((i, k) => {
        expect(i >= 0 && canPlace(map, side, f, roster[k].item, i, occ), `${f} ${map} ${side} ${roster[k].name}`).toBe(true);
        occ[i] = 1;
      });
    }
  }
});

// 배치 화면의 부대(H7). 놓기 전의 칸은 null이고, 놓은 부대만 칸을 갖는다.
test("deployUnits and the deploy screen show the roster at full strength: hex null until placed", async () => {
  const { atk, def, matchId } = await roomMatch();
  const loadout = [line("kpa-reg", 2), line("kpa-a76", 1), line("kpa-rec", 1)];
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });
  await def.submitLoadout(matchId, { faction: "kpa", units: loadout, command: { mode: "manual" } });
  const shown = async () => {
    const r = await def.sync(matchId);
    return r.phase === "deploy" ? r.myUnits : [];
  };
  const core = (deployment: Parameters<typeof deployUnits>[2]["deployment"]) => deployUnits("dabu" as MapId, "defender", { faction: "kpa", loadout, deployment });
  const items = itemsOf("kpa"), bought = items.map((t) => loadout.find((l) => l.typeId === t.id)?.count ?? 0);
  const units = (JSON.parse(buildRoster("kpa", Uint8Array.from(bought))) as { item: number; name: string; grp: string }[]).map(({ item, name, grp }, k) => {
    const { id: typeId, branch, stats } = items[item], men = stats.strength.value, ammo = stats.ammo?.value ?? null;
    return {
      id: `defender-${k + 1}`, typeId, name, branch, group: grp, hex: null as Hex | null, strength: men, strengthMax: men, morale: 100,
      ammo, ammoMax: ammo, entrench: 0, status: "ok", order: { type: "hold" }, path: [],
      nextHexAt: null, manual: false, emplaced: stats.range.value > 0 ? true : null, patrol: null,
    };
  });
  expect(units).toHaveLength(9);
  expect(core([])).toEqual(units);
  expect(await shown()).toEqual(units);

  const hex = { q: 22, r: 12 }, unitId = "defender-2" as UnitId, typeId = "kpa-reg" as UnitTypeId;
  await def.submitDeploy(matchId, { placements: [{ unitId, hex }], draft: true });
  units[1].hex = hex;
  expect(core([{ unitId, typeId, hex }])).toEqual(units);
  expect(await shown()).toEqual(units);
});

test("a name that the core does not know is thrown back by the argument it was given for", () => {
  expect(() => zone("moon", "attacker")).toThrow("map");
  expect(() => canPlace("dabu", "attacker", "rok", 1, 0, new Uint8Array(3))).toThrow("occ");
});

// WASM 코어의 전투(WasmSim)가 BattleSim의 자리를 그대로 채우는지 본다(#49).
// TS 엔진과 코어는 수 형식이 달라 전투가 갈린다: 0분은 값까지, 그 뒤는 모양만 견준다.
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import type { BattleSync, Command, CommandId, ContactId, Hex, MatchId, Replay, Side, UnitId, UnitTypeId } from "@/api/types";
import { ManualClock } from "@/api/fake/clock";
import { mapOf, typeOf } from "@/api/fake/data";
import { EngineSim, setupOf } from "@/api/fake/engineSim";
import { FromTruth } from "@/api/fake/fromTruth";
import { seedDemoMatch } from "@/api/fake/seed";
import { FakeServer } from "@/api/fake/server";
import type { AllView, AttackLinks, BattleSim, SideEvent, SideView } from "@/api/fake/sim";
import { ATTACKER, DEFENDER, line, placedSide } from "@/api/fake/testkit";
import { WasmSim } from "@/api/fake/wasmSim";

vi.setConfig({ testTimeout: 60_000 });

type Setup = ConstructorParameters<typeof WasmSim>[0];
const SIDES: Side[] = ["attacker", "defender"];
const h = (q: number, r: number): Hex => ({ q, r });
const id = (s: string) => s as UnitId;
const none: AttackLinks = new Map();

// 고정 리플레이의 편성과 배치. orders는 다부동, 국군 공격(130) 대 일본군 방어(100)
const replay = (name: string): Replay => JSON.parse(readFileSync(`crates/replay/fixtures/replay-${name}-core-2.json`, "utf8"));
// 시드 1: 두 엔진의 전투가 갈려도 값의 갈래는 모두 겹친다(붙어 있는 적을 치는 내장 AI의 명령은 겨눈 칸이 null이다)
const dabu: Setup = { ...replay("orders"), seed: 1, commanders: { attacker: "builtin", defender: "builtin" } };
const engine = (r: Setup) => new FromTruth(new EngineSim(setupOf(r)), Object.fromEntries(mapOf(r.mapId)!.objectives.map((o) => [o.id, o.points])));

// TS 엔진은 데모 자료로 돈다: 정원과 접촉의 어림 병력(100명 단위)만 코어의 도감 값으로 바꿔 견준다.
const men = (u: { typeId: UnitTypeId }) => typeOf(u.typeId)!.stats.strength.value;
const manned = <T extends { typeId: UnitTypeId }>(units: readonly T[]) => units.map((u) => ({ ...u, strength: men(u), strengthMax: men(u) }));
const sized = (contacts: SideView["contacts"], { units }: AllView) =>
  contacts.map((c) => (c.level === "identified" ? { ...c, strengthApprox: Math.round(men(units.find((u) => u.hex.q === c.hex.q && u.hex.r === c.hex.r)!) / 100) * 100 } : c));

// 그 밖에 다른 것은 시야 칸뿐이다. 칸마다 시야선 한 쌍이 원인이고, 칸 변의 한가운데를 지나는 선에서 TS의 부동소수 오차가 낸 차이다(ADR 0001 결정 6).
test.each([
  ["orders", { attacker: { core: [218], ts: [12] }, defender: { core: [194], ts: [] } }],
  ["dabu", { attacker: { core: [206], ts: [] }, defender: { core: [], ts: [] } }],
  ["baek", { attacker: { core: [59, 190], ts: [] }, defender: { core: [222], ts: [] } }],
  ["hoeng", { attacker: { core: [213, 216], ts: [] }, defender: { core: [], ts: [] } }],
])("minute 0 of %s: every value that a side or the server gets equals the TypeScript engine's", (name, only) => {
  const record = replay(name), core = new WasmSim(record), ts = engine(record);
  for (const sim of [core, ts]) for (const side of SIDES) expect(sim.refresh(side, none)).toEqual({ cut: [], aimed: [] });
  const all = ts.all();
  for (const side of SIDES) {
    const { visibleHexes: a, ...mine } = core.view(side, none), { visibleHexes: b, ...theirs } = ts.view(side, none);
    expect(mine).toEqual({ ...theirs, myUnits: manned(theirs.myUnits), contacts: sized(theirs.contacts, all) });
    expect({ core: a.filter((i) => !b.includes(i)), ts: b.filter((i) => !a.includes(i)) }).toEqual(only[side]);
    expect(core.takeEvents(side)).toEqual([]);
  }
  expect(core.all()).toEqual({ ...all, units: manned(all.units) });
  expect([core.time, core.ended(), core.takeAiOrders(), core.inputs()]).toEqual([0, null, [], []]);
  expect(core.versions).toEqual({ rule: record.ruleVersion, data: record.dataVersion });
});

test.each(["orders", "dabu", "baek", "hoeng"])("minute 0 of %s: nothing has happened yet, and the battle has the versions of its record", (name) => {
  const record = replay(name), sim = new WasmSim(record);
  for (const side of SIDES) expect([sim.refresh(side, none), sim.takeEvents(side)]).toEqual([{ cut: [], aimed: [] }, []]);
  expect([sim.time, sim.ended(), sim.takeAiOrders(), sim.inputs()]).toEqual([0, null, [], []]);
  expect(sim.versions).toEqual({ rule: record.ruleVersion, data: record.dataVersion });
});

test("minute 0 of dabu: what the attacker gets, and what the server gets of the same unit", () => {
  const sim = new WasmSim(replay("dabu"));
  SIDES.forEach((side) => sim.refresh(side, none));
  const { myUnits, visibleHexes, ...rest } = sim.view("attacker", none);
  const owner = "defender", points = 3 + 3 + 2 + 1 + 2;
  expect(rest).toEqual({
    gameTime: 0, asOf: 0, mapWidth: 44, contacts: [], ghosts: [], weather: { kind: "rain", tempC: 22 }, night: false, sunsetAt: 14 * 60, // 6시에 시작해 20시에 해가 진다
    objectives: ["obj1", "obj2", "obj3", "obj4", "obj5"].map((id) => ({ id, owner })),
    score: { mine: { objectives: 0, enemyLosses: 0 }, enemy: { objectives: points, enemyLosses: 0 } },
  });
  const typeId = "rok-reg" as UnitTypeId, strength = typeOf(typeId)!.stats.strength.value;
  const unit = {
    id: "attacker-2", typeId, name: "제11연대 1대대", branch: "inf", group: "제11연대", hex: h(26, 3), strength, strengthMax: strength, morale: 100, ammo: null, ammoMax: null,
    entrench: 0, status: "ok", order: { type: "hold" }, path: [], nextHexAt: null, manual: false, emplaced: null, patrol: null,
  };
  expect(myUnits[1]).toEqual(unit);
  expect(visibleHexes).toContain(3 * 44 + 26);
  const { units, score, losses } = sim.all();
  expect(units.find((u) => u.id === "attacker-2")).toEqual({ ...unit, side: "attacker", moving: false, lost: 0 });
  expect(score).toEqual({ attacker: rest.score.mine, defender: rest.score.enemy });
  expect(losses).toEqual({ attacker: { strengthLost: 0, unitsDestroyed: 0 }, defender: { strengthLost: 0, unitsDestroyed: 0 } });
});

// 값의 모양: 객체마다 갈래(type·kind·level·command)별 키와 그 형. 같은 자리에 나온 형은 모은다.
type Shapes = Map<string, Map<string, Set<string>>>;
function collect(v: unknown, path: string, out: Shapes) {
  if (Array.isArray(v)) for (const x of v) collect(x, `${path}[]`, out);
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>, tag = ["type", "level", "command", "kind"].map((k) => o[k]).find((x) => typeof x === "string");
    const at = `${path}${path.endsWith("weather") ? "" : `<${tag ?? ""}${typeof o.who === "string" ? `.${o.who}` : ""}>`}`;
    const keys = out.get(at) ?? new Map<string, Set<string>>();
    out.set(at, keys);
    for (const [k, x] of Object.entries(o)) {
      keys.set(k, (keys.get(k) ?? new Set()).add(x === null ? "null" : Array.isArray(x) ? "array" : typeof x));
      collect(x, `${path}.${k}`, out);
    }
  }
}
// 12시간 동안 나온 모든 모양. 접촉이 생기면 공격과 사격을 명령해 둔다.
function shapesOf(sim: BattleSim): Shapes {
  const out: Shapes = new Map(), links = new Map<UnitId, ContactId>();
  sim.setManual(id("attacker-2"), true);
  for (let minute = 0; minute < 720 && !sim.ended(); minute++) {
    const { cut, aimed } = sim.refresh("attacker", links);
    cut.forEach((u) => links.delete(u));
    sim.refresh("defender", none);
    collect(aimed, "aimed", out);
    const v = sim.view("attacker", links), contact = v.contacts[0];
    const known = contact && sim.resolve("attacker", contact.contactId);
    collect(known, "known", out);
    if (known && !links.size && !sim.apply("attacker", id("attacker-2"), { type: "attack", target: known.unitId, toward: known.hex })) links.set(id("attacker-2"), contact.contactId);
    collect(v, "view", out);
    collect(sim.view("defender", none), "view", out);
    if (minute % 10 === 0) collect(sim.all(), "all", out);
    sim.step();
    for (const side of SIDES) collect(sim.takeEvents(side), "events", out);
    collect(sim.takeAiOrders(), "ai", out);
  }
  collect(sim.inputs(), "inputs", out);
  return out;
}

test("after that: the keys and types that the TypeScript engine of M1 gave, in every variant", () => {
  const core = shapesOf(new WasmSim(dabu)), ts = shapesOf(engine(dabu));
  const plain = (s: Shapes) => Object.fromEntries([...s].sort(([a], [b]) => (a < b ? -1 : 1)).map(([at, keys]) => [at, Object.fromEntries([...keys].map(([k, t]) => [k, [...t].sort().join(" | ")]))]));
  expect(plain(core)).toEqual(plain(ts));
  expect(plain(core)).toMatchSnapshot();
  // 헛돌지 않음: 갈래마다 적어도 한 번씩 나왔다. 내장 AI의 사격은 드물어 이 전투에 없다(이동과 같은 길로 나간다)
  expect([...core.keys()]).toEqual(expect.arrayContaining([
    "view.contacts[]<unidentified>", "view.contacts[]<identified>", "view.ghosts[]<>", "view.myUnits[].order<attack>", "view.myUnits[].order<fire>", "view.myUnits[].patrol<>",
    "events[]<engagement>", "events[]<shelling>", "events[]<retreat.mine>", "events[]<retreat.enemy>", "all.units[].order<attack>",
    "ai[]<move>", "ai[]<attack>", "ai[]<stop>", "ai[]<patrol>", "aimed[]<>", "inputs[]<order>", "inputs[]<aim>", "inputs[]<manual>",
  ]));
});

// 백마고지의 작은 판. 국군 1연대(2~4)와 곡사포(5), 북한군 1연대(2~4)와 전차(5). 배치하지 않은 부대는 시작과 함께 빠진다.
function small(defenders: Record<string, Hex>): Setup {
  const mapId = "baek" as Setup["mapId"];
  return {
    mapId, seed: 11, commanders: { attacker: "manual", defender: "manual" },
    sides: {
      attacker: placedSide(mapId, "attacker", "rok", [line("rok-reg", 1), line("rok-m3", 1)], { "attacker-2": h(24, 8), "attacker-3": h(23, 8), "attacker-4": h(14, 8), "attacker-5": h(24, 3) }),
      defender: placedSide(mapId, "defender", "kpa", [line("kpa-reg", 1), line("kpa-t34", 1)], defenders),
    },
  };
}
const TANK = id("defender-5"), [A1, A2, A3] = ["attacker-2", "attacker-3", "attacker-4"].map(id);

test("a fire mission is told once, not every minute that it lasts, and an attack once to each side with its own unit", () => {
  const at = h(24, 10), sim = new WasmSim(small({ "defender-2": at, "defender-3": h(40, 28) }));
  const told = (minutes: number) => {
    const out: Record<Side, SideEvent[]> = { attacker: [], defender: [] };
    for (let i = 0; i < minutes; i++) {
      sim.step();
      for (const side of SIDES) out[side].push(...sim.takeEvents(side));
    }
    return out;
  };
  const lost = (side: Side) => sim.all().losses[side].strengthLost;
  expect(sim.apply("attacker", id("attacker-5"), { type: "fire", at })).toBeNull();
  const shelling = { kind: "shelling", at: expect.any(Number), hex: at };
  expect(told(40)).toEqual({ attacker: [{ ...shelling, by: "mine" }], defender: [{ ...shelling, by: "enemy" }] });
  expect([lost("attacker"), lost("defender") > 0]).toEqual([0, true]);

  expect(sim.apply("attacker", A1, { type: "attack", target: id("defender-2"), toward: at })).toBeNull();
  const engagement = { kind: "engagement", at: expect.any(Number), hex: at };
  expect(told(60)).toEqual({ attacker: [{ ...engagement, unitId: "attacker-2" }], defender: [{ ...engagement, unitId: "defender-2" }] });
  expect(lost("attacker")).toBeGreaterThan(0);
});

// fromTruth.test.ts의 refresh 계약(H3)과 같은 것: 전차는 시야 밖으로, 보병은 시야 안의 다른 칸으로 간다.
test("refresh tells cut links apart from re-aimed attacks, in link order, and leaves the links to the server", () => {
  const sim = new WasmSim(small({ "defender-5": h(24, 10), "defender-2": h(14, 10), "defender-3": h(40, 28) }));
  expect(sim.refresh("attacker", none)).toEqual({ cut: [], aimed: [] });
  const [foot, tank] = sim.view("attacker", none).contacts.map((c) => c.contactId);
  expect([foot, tank].map((c) => sim.resolve("attacker", c))).toEqual([{ unitId: "defender-2", hex: h(14, 10) }, { unitId: TANK, hex: h(24, 10) }]);
  expect(sim.apply("defender", TANK, { type: "move", to: h(38, 10) })).toBeNull();
  while (sim.time < 12) sim.step();

  // 굳은 표로 명령한다: 전차는 이미 보이지 않는다
  const links = new Map([[A3, tank], [A2, foot], [A1, tank]]);
  for (const [a, c] of links) {
    const { unitId: target, hex: toward } = sim.resolve("attacker", c)!;
    expect(sim.apply("attacker", a, { type: "attack", target, toward })).toBeNull();
  }
  expect(sim.apply("attacker", A3, { type: "stop" })).toBeNull(); // 연결만 남고 공격은 끝난 부대
  const shown = sim.view("attacker", links);
  expect(shown.myUnits.filter((u) => links.has(u.id)).map((u) => u.order)).toEqual([{ type: "attack", target: tank }, { type: "attack", target: foot }, { type: "hold" }]);

  expect(sim.apply("defender", id("defender-2"), { type: "move", to: h(14, 11) })).toBeNull();
  while (sim.view("defender", none).myUnits[1].hex.r === 10) sim.step();
  sim.step();
  expect(sim.resolve("attacker", tank)).toEqual({ unitId: TANK, hex: h(24, 10) }); // 다음 refresh까지 표는 그대로다
  expect(sim.refresh("attacker", links)).toEqual({ cut: [A3, A1], aimed: [{ unitId: A2, toward: h(14, 11) }, { unitId: A1, toward: null }] });
  expect(links.size).toBe(3);
  expect(sim.resolve("attacker", tank)).toBeNull();
  expect(sim.refresh("attacker", new Map([[A2, foot]]))).toEqual({ cut: [], aimed: [] }); // 같은 칸이면 겨눔을 넣지 않는다
  expect(sim.view("attacker", links).myUnits.find((u) => u.id === A1)!.order).toEqual({ type: "move", to: h(24, 10) });
});

// leaks.test.ts F-2와 같은 것: L = 3이면 갱신은 6분마다다. 전차는 13분에 시야를 벗어나고 12분의 표에는 남아 있다.
test("F-2: accepting and applying an attack go by the side's ledger, not by where the unseen target is", async () => {
  async function world(dest: Hex) {
    const clock = new ManualClock(0), srv = new FakeServer({ clock, delaySec: 3 });
    const sim = new WasmSim(small({ "defender-5": h(24, 10), "defender-3": h(40, 28) }));
    const matchId = seedDemoMatch(srv, { id: "w" as MatchId, kind: "friendly", attacker: ATTACKER, defender: DEFENDER, sim });
    const atk = srv.clientFor(ATTACKER), attack = (id: string, unitId: UnitId, target: ContactId): Command => ({ id: id as CommandId, unitId, type: "attack", target });
    const seen: BattleSync[] = [];
    for (let minute = 0; minute <= 30; minute++) {
      const target = seen.at(-1)?.contacts[0]?.contactId;
      const commands = minute === 13 ? [attack("x", A1, target!)] : minute === 15 ? [attack("y", A2, target!)] : undefined;
      seen.push((await atk.sync(matchId, { commands })) as BattleSync);
      if (minute === 2) sim.apply("defender", TANK, { type: "move", to: h(38, 10) });
      if (minute === 13) sim.apply("defender", TANK, { type: "move", to: dest });
      clock.advance(1000);
    }
    return { seen, tank: sim.all().units.find((u) => u.id === TANK)!.hex };
  }
  const a = await world(h(42, 3)), b = await world(h(34, 26));
  expect(a.tank).not.toEqual(b.tank);
  expect(b.seen).toEqual(a.seen);
  expect(a.seen.flatMap((r) => r.acks)).toEqual([{ id: "x", accepted: true, appliesInMs: 3000 }, { id: "y", accepted: true, appliesInMs: 3000 }]);
  expect(a.seen[17].myUnits.find((u) => u.id === A1)!.order).toEqual({ type: "attack", target: "c1" }); // 반영(16분) 뒤, 갱신(18분) 전
  expect(a.seen[18].contacts).toEqual([]);
});

// 같은 사례의 죽은 대상. 놓이지 못한 부대는 시작부터 와해된 부대다.
test("F-2: an attack on a target that is dead goes on, minute by minute, like one on a target that lives", () => {
  const run = (target: UnitId) => {
    const sim = new WasmSim(small({ "defender-2": h(24, 10), "defender-3": h(40, 28) }));
    expect(sim.all().units.filter((u) => u.side === "defender").map((u) => [u.id, u.status])).toEqual(expect.arrayContaining([["defender-3", "ok"], ["defender-4", "destroyed"]]));
    sim.refresh("attacker", none);
    const links: AttackLinks = new Map([[A1, sim.view("attacker", none).contacts[0].contactId]]);
    const order = { type: "attack", target, toward: h(24, 10) } as const;
    const out: unknown[] = [sim.check("attacker", A1, order), sim.apply("attacker", A1, order)];
    for (let minute = 0; minute < 30; minute++) {
      out.push(sim.view("attacker", links));
      sim.step();
      out.push(sim.takeEvents("attacker"));
      if (minute % 2) out.push(sim.refresh("attacker", links));
    }
    return out;
  };
  const lives = run(id("defender-3")), dead = run(id("defender-4"));
  expect(lives.slice(0, 2)).toEqual([null, null]);
  expect((lives[2] as SideView).myUnits.find((u) => u.id === A1)!.order).toEqual({ type: "attack", target: "c1" });
  expect(dead).toEqual(lives);
});

test("a setup that the core does not take is refused as unavailable, like the TypeScript engine's", () => {
  const bad = { ...dabu, mapId: "moon" as Setup["mapId"] };
  expect(() => new WasmSim(bad)).toThrow(expect.objectContaining({ code: "unavailable", detail: "map" }));
  expect(() => setupOf(bad)).toThrow(expect.objectContaining({ code: "unavailable", detail: "map" }));
});

// 독립 검토 WO-wf23-rev-r1의 누설 재현(PROBE 1~4, 7~9). 같은 관측 상태의 두 세계에서 한 진영의 응답이 같아야 한다.
import { expect, test } from "vitest";
import type { BattleSync, Command, CommandId, ContactId, GameMinute, Hex, MatchId, Side, SyncResponse, UnitId } from "@/api/types";
import { ManualClock } from "@/api/fake/clock";
import { FromTruth } from "@/api/fake/fromTruth";
import { seedDemoMatch } from "@/api/fake/seed";
import { FakeServer } from "@/api/fake/server";
import { makeUnit, ScriptedSim, scriptType, type ScriptEvent } from "@/api/fake/scripted";
import type { SimUnit } from "@/api/fake/sim";
import { ATTACKER, DEFENDER, line, POINTS, roomMatch } from "@/api/fake/testkit";

const h = (q: number, r: number): Hex => ({ q, r });
const unit = (id: string, side: Side, type: string, hex: Hex) =>
  makeUnit(id as UnitId, side, scriptType(type), id, "g", hex);
const attack = (id: string, unitId: string, target: ContactId): Command =>
  ({ id: id as CommandId, unitId: unitId as UnitId, type: "attack", target });

type World = { units: SimUnit[]; paths?: Partial<Record<UnitId, [GameMinute, Hex][]>>; events?: ScriptEvent[] };

// 공격측이 L초 지연으로 0.5초마다 sync한다. commands[ms]는 그 시각에 보낼 명령(접촉 번호는 직전 응답에서 고른다).
async function attackerView(w: World, delaySec: number, untilMs: number, commands: Record<number, (last: BattleSync) => Command[]> = {}) {
  const clock = new ManualClock(0);
  const srv = new FakeServer({ clock, delaySec });
  const sim = new ScriptedSim({ width: 44, height: 30, duration: 180, units: w.units, objectives: [], objectiveOwner: "defender", paths: w.paths ?? {}, events: w.events ?? [] });
  const atk = srv.clientFor(ATTACKER);
  const matchId = seedDemoMatch(srv, { id: "w" as MatchId, kind: "friendly", attacker: ATTACKER, defender: DEFENDER, sim: new FromTruth(sim, POINTS) });
  const seen: BattleSync[] = [];
  let last = (await atk.sync(matchId)) as BattleSync;
  for (let ms = 500; ms <= untilMs; ms += 500) {
    clock.advance(500);
    const r = (await atk.sync(matchId, { commands: commands[ms]?.(last) })) as BattleSync;
    seen.push(r);
    last = r;
  }
  return seen;
}

// host 결정 Q-2: 전투 중 점수의 적 손실은 내가 포착한 부대의 손실만, 마지막 갱신 경계에 반영한다.
test("Q-2: a loss counts toward my score only if I saw it, and only from the next refresh boundary", async () => {
  const w = { units: [unit("a1", "attacker", "rok-inf", h(10, 15)), unit("d1", "defender", "kpa-inf", h(13, 15)), unit("d2", "defender", "kpa-inf", h(40, 2))], events: destroyD1(4) };
  const view = await attackerView(w, 3, 7_000);
  const lossesAt = (t: number) => view.find((r) => r.gameTime === t)!.score;
  expect(lossesAt(5)).toEqual({ mine: { objectives: 0, enemyLosses: 0, bonus: 0 }, enemy: { objectives: 0, enemyLosses: 0, bonus: 0 } }); // 와해(4분) 뒤, 갱신(6초) 전
  expect(lossesAt(6).mine.enemyLosses).toBe(3); // 2400명 ÷ 800
});

const d1Leaves = (to: Hex, at: GameMinute = 2) => ({ ["d1" as UnitId]: [[0, h(13, 15)], [at, to]] as [GameMinute, Hex][] });
const destroyD1 = (at: GameMinute): ScriptEvent[] => [{ at, unitId: "d1" as UnitId, kind: "destroy" }];
const chaseUnits = () => [unit("a1", "attacker", "rok-inf", h(10, 15)), unit("d1", "defender", "kpa-inf", h(13, 15)), unit("d2", "defender", "kpa-inf", h(40, 2))];

test("F-1 (PROBE 1·8): an attacking unit follows what its side knows, not where the unseen target really is or whether it died", async () => {
  const cmd = { 500: (r: BattleSync) => [attack("a", "a1", r.contacts[0].contactId)] };
  const to30 = await attackerView({ units: chaseUnits(), paths: d1Leaves(h(30, 15)) }, 0, 30_000, cmd);
  const to35 = await attackerView({ units: chaseUnits(), paths: d1Leaves(h(35, 15)) }, 0, 30_000, cmd);
  const dead = await attackerView({ units: chaseUnits(), paths: d1Leaves(h(35, 15)), events: destroyD1(4) }, 0, 30_000, cmd);
  expect(to35).toEqual(to30);
  expect(dead).toEqual(to30);
  const a1 = to30.at(-1)!.myUnits[0];
  expect([a1.hex, a1.order, a1.path]).toEqual([h(13, 15), { type: "hold" }, []]); // 접촉이 사라진 칸까지 가서 멈춘다
});

test("F-2 (PROBE 2·9): accepting and applying an attack go by the side's ledger, not by whether the unseen target is alive", async () => {
  const units = [...chaseUnits(), unit("a2", "attacker", "rok-inf", h(10, 16))];
  const cmd = {
    1_000: (r: BattleSync) => [attack("x", "a1", r.contacts[0].contactId)],
    3_000: (r: BattleSync) => [attack("y", "a2", r.contacts[0].contactId)],
  };
  const alive = await attackerView({ units, paths: d1Leaves(h(35, 15), 1) }, 3, 20_000, cmd);
  const dead = await attackerView({ units, paths: d1Leaves(h(35, 15), 1), events: destroyD1(2) }, 3, 20_000, cmd);
  expect(dead).toEqual(alive);
  expect(alive.flatMap((r) => r.acks)).toEqual([
    { id: "x", accepted: true, appliesInMs: 3000 },
    { id: "y", accepted: true, appliesInMs: 3000 },
  ]);
  expect(alive.find((r) => r.gameTime === 5)!.myUnits[0].order).toEqual({ type: "attack", target: "c1" }); // 반영(4초) 뒤, 갱신(6초) 전
});

test("F-3 (PROBE 3): a destroyed own unit no longer sees events in its hex", async () => {
  const units = [unit("a1", "attacker", "rok-inf", h(2, 2)), unit("a2", "attacker", "rok-inf", h(20, 15)), unit("d1", "defender", "kpa-inf", h(20, 15))];
  const a2Dies: ScriptEvent = { at: 1, unitId: "a2" as UnitId, kind: "destroy" };
  const quiet = await attackerView({ units, events: [a2Dies] }, 0, 8_000);
  const retreat = await attackerView({ units, events: [a2Dies, { at: 5, unitId: "d1" as UnitId, kind: "retreat" }] }, 0, 8_000);
  expect(retreat).toEqual(quiet);
});

test("F-4 (PROBE 4): contacts first seen together are numbered by place, not by the enemy's roster order", async () => {
  const a1 = unit("a1", "attacker", "rok-inf", h(10, 15));
  const hq = unit("d-hq", "defender", "kpa-hq", h(14, 16)), art = unit("d-art", "defender", "kpa-art", h(14, 14)), inf = unit("d-inf", "defender", "kpa-inf", h(40, 2));
  const hqFirst = await attackerView({ units: [a1, hq, art, inf] }, 0, 1_000);
  const artFirst = await attackerView({ units: [a1, inf, art, hq] }, 0, 1_000);
  expect(artFirst).toEqual(hqFirst);
  expect(hqFirst[0].contacts.map((c) => [c.contactId, c.hex])).toEqual([["c1", h(14, 14)], ["c2", h(14, 16)]]);
});

test("F-5 (PROBE 7): the defender's unit ids do not depend on the size of the attacker's loadout", async () => {
  async function defenderDeploy(attackerUnits: number): Promise<SyncResponse> {
    const { atk, def, matchId } = await roomMatch();
    await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1)], command: { mode: "manual" } });
    await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", attackerUnits)], command: { mode: "manual" } });
    return def.sync(matchId);
  }
  expect(await defenderDeploy(3)).toEqual(await defenderDeploy(1));
});

// 테스트 전용 도구. 가짜 서버에 들여다보는 구멍을 내지 않고, 테스트가 넣은 엔진을 쥐고 전체 상태를 읽는다.
import type { ContactId, FactionId, Hex, LoadoutLine, MapId, MatchId, MatchKind, Side, UnitId, UnitTypeId, UserId } from "@/api/types";
import { deployUnits } from "@/api/core/data";
import { ManualClock } from "@/api/fake/clock";
import { DEFAULT_MAP, mapOf } from "@/api/fake/data";
import { FromTruth } from "@/api/fake/fromTruth";
import { demoScenario } from "@/api/fake/script";
import { seedDemoMatch } from "@/api/fake/seed";
import { FakeServer } from "@/api/fake/server";
import { ScriptedSim } from "@/api/fake/scripted";
import type { AttackLinks, BattleSim, CommanderMode, SimCommand, Truth } from "@/api/fake/sim";

// 기본 전장의 목표 점수. 서버를 거치지 않고 만든 엔진을 FromTruth로 감쌀 때 쓴다.
export const POINTS = Object.fromEntries(mapOf(DEFAULT_MAP)!.objectives.map((o) => [o.id, o.points]));

// FromTruth를 감싸 전체 상태의 이력과 받아들여진 명령을 적는다. 진영의 표는 감싼 것 그대로다(시작한 전투도 감쌀 수 있다).
export class RecordingSim implements BattleSim {
  history: Truth[] = [];
  applied: { side: Side; unitId: UnitId; order: SimCommand }[] = [];

  constructor(private inner: FromTruth) {
    this.record();
  }
  private record() {
    this.history[this.inner.time] = this.truth();
  }
  truth() {
    return this.inner.raw.truth();
  }
  get time() {
    return this.inner.time;
  }
  get versions() {
    return this.inner.versions;
  }
  step() {
    this.inner.step();
    this.record();
  }
  check(side: Side, unitId: UnitId, order: SimCommand) {
    return this.inner.check(side, unitId, order);
  }
  apply(side: Side, unitId: UnitId, order: SimCommand) {
    const r = this.inner.apply(side, unitId, order);
    if (!r) this.applied.push({ side, unitId, order });
    this.record();
    return r;
  }
  refresh(side: Side, links: AttackLinks) {
    const r = this.inner.refresh(side, links);
    if (r.aimed.length) this.record();
    return r;
  }
  setCommander(side: Side, mode: CommanderMode) {
    this.inner.setCommander(side, mode);
  }
  setManual(unitId: UnitId, manual: boolean) {
    this.inner.setManual(unitId, manual);
    this.record();
  }
  view(side: Side, links: AttackLinks) {
    return this.inner.view(side, links);
  }
  takeEvents(side: Side) {
    return this.inner.takeEvents(side);
  }
  resolve(side: Side, contactId: ContactId) {
    return this.inner.resolve(side, contactId);
  }
  all() {
    return this.inner.all();
  }
  takeAiOrders() {
    return this.inner.takeAiOrders();
  }
  inputs() {
    return this.inner.inputs();
  }
  hash() {
    return this.inner.hash();
  }
  ended() {
    return this.inner.ended();
  }
}

export const ATTACKER = "user-a" as UserId;
export const DEFENDER = "user-d" as UserId;

// 각본 전투 하나를 시각 START에 시작한 서버. kind가 solo면 방어측은 내장 AI다.
export const START = 1_000_000;
export function demoBattle(delaySec: number, kind: MatchKind = "friendly") {
  const clock = new ManualClock(START);
  const srv = new FakeServer({ clock, delaySec });
  const sim = new RecordingSim(new FromTruth(new ScriptedSim(demoScenario()), POINTS));
  const atk = srv.clientFor(ATTACKER);
  const def = srv.clientFor(DEFENDER);
  const matchId = seedDemoMatch(srv, {
    id: "demo" as MatchId,
    kind,
    attacker: ATTACKER,
    defender: kind === "solo" ? null : DEFENDER,
    sim,
  });
  return { clock, srv, sim, atk, def, matchId };
}

// 방 경로로 전투를 하나 만든다: 공격측이 방장인 방, 두 사람 준비 → 편성 단계.
export async function roomMatch(kind: MatchKind = "friendly", delaySec = 1) {
  const clock = new ManualClock(START);
  const srv = new FakeServer({ clock, delaySec });
  const atk = srv.clientFor(ATTACKER);
  const def = srv.clientFor(DEFENDER);
  await atk.setDisplayName("공격 지휘관");
  await def.setDisplayName("방어 지휘관");
  const room = await atk.createRoom({
    kind, mapId: "dabu" as MapId, season: "summer", speed: 1, credits: 100, sides: "host_attacker", public: true,
  });
  await def.joinRoom({ code: room.code });
  await atk.setReady(room.id, true);
  const ready = await def.setReady(room.id, true);
  return { clock, srv, atk, def, room, matchId: ready.matchId! };
}

// 편성과 놓을 칸(부대 id → 칸)으로 한 진영을 적는다. 배치하지 않은 부대는 시작과 함께 빠진다.
export function placedSide(mapId: MapId, side: Side, faction: FactionId, loadout: LoadoutLine[], at: Record<string, Hex>) {
  const own = { displayName: "", faction, loadout, deployment: [] }, units = deployUnits(mapId, side, own);
  return { ...own, deployment: Object.entries(at).map(([unitId, hex]) => ({ unitId: unitId as UnitId, typeId: units.find((u) => u.id === unitId)!.typeId, hex })) };
}

export const line = (typeId: string, count: number) => ({ typeId: typeId as UnitTypeId, count });

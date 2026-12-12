// 테스트 전용 도구. 가짜 서버에 들여다보는 구멍을 내지 않고, 테스트가 넣은 엔진을 쥐고 전체 상태를 읽는다.
import type { Hex, MapId, MatchId, MatchKind, Side, UnitId, UnitTypeId, UserId } from "@/api/types";
import { ManualClock } from "@/api/fake/clock";
import { demoScenario } from "@/api/fake/script";
import { seedDemoMatch } from "@/api/fake/seed";
import { FakeServer } from "@/api/fake/server";
import { ScriptedSim } from "@/api/fake/scripted";
import type { BattleSim, CommanderMode, SimCommand, Truth } from "@/api/fake/sim";

export class RecordingSim implements BattleSim {
  history: Truth[] = [];
  applied: { side: Side; unitId: UnitId; order: SimCommand }[] = [];

  constructor(private inner: BattleSim) {
    this.history[inner.time] = inner.truth();
  }
  get time() {
    return this.inner.time;
  }
  step() {
    const out = this.inner.step();
    this.history[this.inner.time] = this.inner.truth();
    return out;
  }
  check(side: Side, unitId: UnitId, order: SimCommand) {
    return this.inner.check(side, unitId, order);
  }
  apply(side: Side, unitId: UnitId, order: SimCommand) {
    const r = this.inner.apply(side, unitId, order);
    if (!r) this.applied.push({ side, unitId, order });
    this.history[this.inner.time] = this.inner.truth();
    return r;
  }
  aim(unitId: UnitId, toward: Hex | null) {
    this.inner.aim(unitId, toward);
    this.history[this.inner.time] = this.inner.truth();
  }
  setCommander(side: Side, mode: CommanderMode) {
    this.inner.setCommander(side, mode);
  }
  setManual(unitId: UnitId, manual: boolean) {
    this.inner.setManual(unitId, manual);
    this.history[this.inner.time] = this.inner.truth();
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
  truth() {
    return this.inner.truth();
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
  const sim = new RecordingSim(new ScriptedSim(demoScenario()));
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

export const line = (typeId: string, count: number) => ({ typeId: typeId as UnitTypeId, count });

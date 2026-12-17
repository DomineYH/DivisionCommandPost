import type { CommandRejectReason, ContactId, Hex, Side, UnitId } from "@/api/types";
import { allView, createFog, recordLosses, refresh, resolveContact, sideEvents, sideView } from "@/api/fake/fog";
import type { AttackLinks, BattleSim, CommanderMode, RawEvent, Refreshed, SideEvent, SimCommand, Truth } from "@/api/fake/sim";

// 전체 상태를 내는 엔진: EngineSim과 각본 대역 ScriptedSim.
export interface TruthSim extends Omit<BattleSim, "step" | "refresh" | "view" | "takeEvents" | "resolve" | "all"> {
  step(): RawEvent[];
  aim(unitId: UnitId, toward: Hex | null): boolean; // 공격 목표 칸을 새 장부로. null이면 마지막 목표 칸으로 가는 이동이 된다. 바뀌었으면 true
  truth(): Truth;
}

// TruthSim을 BattleSim으로 만드는 테스트 대역의 어댑터. 진영마다 굳은 표(FogState)와 아직 가져가지 않은 사건을 들고 fog.ts로 거른다.
// raw와 fogs는 테스트가 들여다보는 곳이다. 서버는 BattleSim으로만 쓴다.
export class FromTruth implements BattleSim {
  readonly fogs = { attacker: createFog(), defender: createFog() };
  private events: Record<Side, SideEvent[]> = { attacker: [], defender: [] };

  constructor(
    readonly raw: TruthSim,
    private points: Record<string, number>, // 목표 지점의 점수
  ) {}

  get time() {
    return this.raw.time;
  }
  get versions() {
    return this.raw.versions;
  }

  step() {
    const before = this.raw.truth(), raw = this.raw.step(), after = this.raw.truth();
    for (const side of ["attacker", "defender"] as const) {
      this.events[side].push(...sideEvents(raw, after, side));
      recordLosses(this.fogs[side], before, after, side);
    }
  }

  refresh(side: Side, links: AttackLinks): Refreshed {
    const out: Refreshed = { cut: [], aimed: [] };
    refresh(this.fogs[side], this.raw.truth(), side);
    for (const [unitId, contactId] of links) {
      const toward = this.resolve(side, contactId)?.hex ?? null;
      if (this.raw.aim(unitId, toward)) out.aimed.push({ unitId, toward });
      if (!toward) out.cut.push(unitId);
    }
    return out;
  }
  view(side: Side, links: AttackLinks) {
    return sideView(this.fogs[side], this.raw.truth(), side, links, this.points);
  }
  takeEvents(side: Side) {
    return this.events[side].splice(0);
  }
  resolve(side: Side, contactId: ContactId) {
    return resolveContact(this.fogs[side], contactId);
  }
  all() {
    return allView(this.raw.truth(), this.points);
  }

  check(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null {
    return this.raw.check(side, unitId, order);
  }
  apply(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null {
    return this.raw.apply(side, unitId, order);
  }
  setCommander(side: Side, mode: CommanderMode) {
    this.raw.setCommander(side, mode);
  }
  setManual(unitId: UnitId, manual: boolean) {
    this.raw.setManual(unitId, manual);
  }
  takeAiOrders() {
    return this.raw.takeAiOrders();
  }
  inputs() {
    return this.raw.inputs();
  }
  hash() {
    return this.raw.hash();
  }
  ended() {
    return this.raw.ended();
  }
}

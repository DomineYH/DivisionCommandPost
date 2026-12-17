import type { CommandRejectReason, ContactId, EndReason, Hex, Replay, ReplayInput, Side, UnitId } from "@/api/types";
import { ApiError } from "@/api/errors";
import { Live, toUnit, versions, type CoreUnit } from "@/api/core";
import type { AllView, AttackLinks, BattleSim, CommanderMode, Refreshed, SideEvent, SideView, SimAiOrder, SimCommand, SimUnit } from "@/api/fake/sim";

// 규칙 코어(WASM)의 전투를 BattleSim으로 쓴다. 안개·표시 사본·입력 기록은 코어가 하고, 여기는 JSON을 형으로 옮기기만 한다.
// 빈 문자열은 "없음"이다(낸 것이 없는 분, 거부 사유 없음, 풀리지 않는 번호).
type Wire<U> = Omit<U, "ammo" | "hex"> & CoreUnit;
type OwnUnit = SideView["myUnits"][number];

// 놓이지 못해 시작과 함께 빠진 부대는 칸이 없다. API의 전투 부대에는 칸이 있어야 한다.
const placed = <U extends { hex: Hex | null }>(u: U) => ({ ...u, hex: u.hex ?? { q: 0, r: 0 } });
const list = <T>(json: string): T[] => (json ? JSON.parse(json) : []);
const reason = (code: string) => (code || null) as CommandRejectReason | null;
const pairs = (links: AttackLinks) => JSON.stringify([...links]);

export class WasmSim implements BattleSim {
  readonly versions: { rule: string; data: string };
  private b: Live;

  constructor(setup: Pick<Replay, "mapId" | "seed" | "sides" | "commanders">) {
    const { rule, data } = versions();
    this.versions = { rule, data };
    try {
      this.b = new Live(JSON.stringify(setup));
    } catch (e) {
      throw new ApiError("unavailable", String(e));
    }
  }

  get time() {
    return this.b.minute();
  }
  step() {
    this.b.step();
  }
  check(side: Side, unitId: UnitId, order: SimCommand) {
    return reason(this.b.check(side, unitId, JSON.stringify(order)));
  }
  apply(side: Side, unitId: UnitId, order: SimCommand) {
    return reason(this.b.apply(side, unitId, JSON.stringify(order)));
  }
  setCommander(side: Side, mode: CommanderMode) {
    this.b.setCommander(side, mode);
  }
  setManual(unitId: UnitId, manual: boolean) {
    this.b.setManual(unitId, manual);
  }
  takeAiOrders(): SimAiOrder[] {
    return list(this.b.takeAiOrders());
  }
  inputs(): ReplayInput[] {
    return JSON.parse(this.b.inputs());
  }
  hash() {
    return this.b.hash();
  }
  ended() {
    return (this.b.ended() || null) as EndReason | null;
  }

  refresh(side: Side, links: AttackLinks): Refreshed {
    const r = this.b.refresh(side, pairs(links));
    return r ? JSON.parse(r) : { cut: [], aimed: [] };
  }
  view(side: Side, links: AttackLinks): SideView {
    const v: Omit<SideView, "myUnits"> & { myUnits: Wire<OwnUnit>[] } = JSON.parse(this.b.view(side, pairs(links)));
    return { ...v, myUnits: v.myUnits.map((u) => placed(toUnit(u))) };
  }
  takeEvents(side: Side): SideEvent[] {
    return list(this.b.takeEvents(side));
  }
  resolve(side: Side, contactId: ContactId): { unitId: UnitId; hex: Hex } | null {
    const r = this.b.resolve(side, contactId);
    return r ? JSON.parse(r) : null;
  }
  all(): AllView {
    const a: Omit<AllView, "units"> & { units: Wire<SimUnit>[] } = JSON.parse(this.b.all());
    return { ...a, units: a.units.map((u) => placed(toUnit(u))) };
  }
}

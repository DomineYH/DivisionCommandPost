import type { CommandRejectReason, EndReason, FactionId, Hex, LoadoutLine, Replay, ReplayInput, ReplayOrder, Side, UnitId, UnitTypeId } from "@/api/types";
import { ApiError } from "@/api/errors";
import {
  autoDeploy,
  buildRoster,
  createBattle,
  MAPS,
  patrolRange,
  SCENARIOS,
  type AiOrder,
  type Battle,
  type BattleSetup,
  type EngineEvent,
  type EngineMap,
  type EngineOrder,
  type Reject,
  type State,
  type UnitItem,
} from "@/engine";
import type { TruthSim } from "@/api/fake/fromTruth";
import type { CommanderMode, Level, RawEvent, Sighting, SimAiOrder, SimCommand, SimOrder, SimUnit, Truth } from "@/api/fake/sim";

// 규칙 엔진(src/engine)을 TruthSim으로 감싼다: 칸 번호 ↔ 좌표, 엔진 상태 → Truth, 엔진 사건 → 전투 사건, 입력 기록.
// 기록(inputs)은 바깥에서 엔진에 넣은 것 전부다: 엔진의 apply·aim·setCommander·setManual을 부른 순서 그대로(리플레이 C5).
export const RULE_VERSION = "demo-engine-1";
export const DATA_VERSION = "demo-data-1";
type EngineUnit = State["units"][number];

// 편성 → 엔진 부대 목록(buildRoster: 연대 = 대대 셋, 본부 자동). id는 진영마다 따로 센다: 상대 편성의 크기·순서가 내 id에 드러나지 않게.
export function rosterOf(side: Side, faction: FactionId, loadout: LoadoutLine[]): { id: UnitId; item: UnitItem; name: string; grp: string }[] {
  const picks: Record<string, number> = {};
  for (const l of loadout) {
    if (!l.typeId.startsWith(`${faction}-`)) throw new ApiError("unavailable", "loadout");
    const key = l.typeId.slice(faction.length + 1);
    picks[key] = (picks[key] ?? 0) + l.count;
  }
  return buildRoster(faction, picks).map((e, k) => ({ id: `${side}-${k + 1}` as UnitId, item: e.item, name: e.name, grp: e.grp }));
}

// 편성·배치·시드 → 엔진 설정. 방 경로와 리플레이가 같이 쓴다. 엔진의 부대 번호는 공격측 먼저, 편성 순서다.
// 배치에 없는 부대는 놓이지 못한 것(시작과 함께 빠진다). 배치의 typeId가 편성에서 나온 부대와 다르면 열지 않는다.
export function setupOf(r: Pick<Replay, "mapId" | "seed" | "sides" | "commanders">): BattleSetup {
  const m = MAPS[r.mapId as BattleSetup["map"]];
  if (!m) throw new ApiError("unavailable", "map");
  const sides = ["attacker", "defender"] as const;
  const units = sides.flatMap((side) => {
    const s = r.sides[side], roster = rosterOf(side, s.faction, s.loadout), placed = new Map(s.deployment.map((d) => [d.unitId, d]));
    if (s.deployment.some((d) => !roster.some((u) => u.id === d.unitId))) throw new ApiError("unavailable", "deployment");
    return roster.map((u) => {
      const d = placed.get(u.id);
      if (d && d.typeId !== `${s.faction}-${u.item.id}`) throw new ApiError("unavailable", "deployment");
      return { id: u.id, side, item: u.item.id, name: u.name, grp: u.grp, idx: d ? d.hex.r * m.cols + d.hex.q : -1 };
    });
  });
  return {
    map: m.id,
    seed: r.seed,
    sides: Object.fromEntries(sides.map((s) => [s, { nation: r.sides[s].faction, commander: r.commanders[s] }])) as BattleSetup["sides"],
    units,
  };
}
type Input = ReplayInput extends infer I ? (I extends unknown ? Omit<I, "at" | "order"> : never) : never;

// 편성만으로 양측을 엔진 자동 배치(데모 autoDeploy)해 전투를 만든다. 개발용 시드 전투와 측정이 쓴다.
export function autoBattle(r: Pick<Replay, "mapId" | "seed" | "commanders"> & { sides: Record<Side, { faction: FactionId; loadout: LoadoutLine[] }> }) {
  const m = MAPS[r.mapId as BattleSetup["map"]];
  const side = (s: Side) => {
    const { faction, loadout } = r.sides[s], roster = rosterOf(s, faction, loadout), at = autoDeploy(m, s, roster.map((u) => u.item));
    const deployment = roster.flatMap((u, k) =>
      at[k] < 0 ? [] : [{ unitId: u.id, typeId: `${faction}-${u.item.id}` as UnitTypeId, hex: { q: at[k] % m.cols, r: Math.floor(at[k] / m.cols) } }],
    );
    return { displayName: "", faction, loadout, deployment };
  };
  return new EngineSim(setupOf({ ...r, sides: { attacker: side("attacker"), defender: side("defender") } }));
}

export class EngineSim implements TruthSim {
  readonly versions = { rule: RULE_VERSION, data: DATA_VERSION };
  private b: Battle;
  private m: EngineMap;
  private memo: { s: State; t: Truth } | null = null;
  private log: ReplayInput[] = [];
  private ai: SimAiOrder[] = [];

  constructor(readonly setup: BattleSetup) {
    this.b = createBattle(setup);
    this.m = MAPS[setup.map];
  }

  get time() {
    return this.b.minute;
  }

  private hex = (i: number): Hex => ({ q: i % this.m.cols, r: Math.floor(i / this.m.cols) });
  private idx = (h: Hex) => h.r * this.m.cols + h.q;
  private onMap = (h: Hex) => Number.isInteger(h.q) && Number.isInteger(h.r) && h.q >= 0 && h.r >= 0 && h.q < this.m.cols && h.r < this.m.rows;
  private id = (n: number) => this.setup.units[n - 1].id as UnitId;

  private state(): State {
    return (this.memo ??= this.read()).s;
  }

  step(): RawEvent[] {
    if (this.b.ended()) return [];
    this.b.step();
    this.memo = null;
    const s = this.state(), at = this.time;
    for (const o of this.b.takeAiOrders()) this.ai.push(this.aiOrder(s, o));
    return this.b.takeEvents().map((e) => this.event(s, e, at));
  }

  private event(s: State, e: EngineEvent, at: number): RawEvent {
    switch (e.k) {
      case "assault":
        return { at, kind: "engagement", hex: this.hex(e.idx), units: [this.id(e.n), this.id(e.tid)] };
      case "ambush":
        return { at, kind: "engagement", hex: this.hex(e.idx), units: [this.id(e.n), this.id(e.tid)] };
      case "fire":
        return { at, kind: "shelling", hex: this.hex(e.idx), by: s.units[e.n - 1].side };
      case "retreat":
        return { at, kind: "retreat", hex: this.hex(e.idx), side: s.units[e.n - 1].side, unitId: this.id(e.n) };
      case "capture":
        return { at, kind: "objective", objectiveId: `obj${e.obj + 1}`, owner: e.side };
    }
  }

  private aiOrder(s: State, o: AiOrder): SimAiOrder {
    const u = s.units[o.n - 1], ord = u.order;
    const hex = o.kind === "stop" ? null : o.kind === "attack" ? (ord?.k === "attack" ? this.hex(ord.toward) : null) : this.hex(o.to);
    return { at: this.time, side: u.side, unitId: this.id(o.n), command: o.kind, hex, ...(o.kind === "attack" && { target: this.id(o.to) }), reason: o.reason };
  }

  private toEngine(order: SimCommand): EngineOrder | null {
    switch (order.type) {
      case "move":
      case "patrol":
        return this.onMap(order.to) ? { kind: order.type, to: this.idx(order.to) } : null;
      case "fire":
        return this.onMap(order.at) ? { kind: "fire", to: this.idx(order.at) } : null;
      case "attack":
        return this.onMap(order.toward) ? { kind: "attack", target: order.target, toward: this.idx(order.toward) } : null;
      case "stop":
        return { kind: "stop" };
    }
  }

  private why(r: Reject, u: EngineUnit, order: SimCommand): CommandRejectReason {
    switch (r) {
      case "unknown_unit":
        return "target_not_visible";
      case "not_own":
        return "not_your_unit";
      case "dead":
        return "unit_gone";
      case "no_path":
        return "unreachable";
      case "cannot_attack":
      case "not_artillery":
        return "wrong_branch";
      case "moving":
      case "emplacing":
        return "not_emplaced";
      case "no_ammo":
        return "no_ammo";
      case "out_of_range":
      case "too_close":
        return "out_of_range";
      case "patrol_unavailable":
        return !patrolRange(u) ? "wrong_branch" : u.patrol ? "patrol_out" : order.type === "patrol" && this.idx(order.to) === u.idx ? "bad_hex" : "out_of_range";
    }
  }

  // 죽은 부대·끝난 전투의 명령은 엔진에 넣지 않는다(지시서 ① 검토 F-1: 사격·정지 포함).
  check(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null {
    const u = this.state().units.find((x) => x.id === unitId);
    if (!u || u.side !== side) return "not_your_unit";
    if (!u.alive || this.b.ended()) return "unit_gone";
    const o = this.toEngine(order);
    if (!o) return "bad_hex";
    const r = this.b.check(side, unitId, o);
    return r && this.why(r, u, order);
  }

  apply(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null {
    const reason = this.check(side, unitId, order);
    if (reason) return reason;
    const command: ReplayOrder = order.type === "attack" ? { type: "attack", target: order.target } : order;
    this.feed(order.type === "attack" ? { kind: "order", side, unitId, command, toward: order.toward } : { kind: "order", side, unitId, command });
    return null;
  }

  aim(unitId: UnitId, toward: Hex | null) {
    const u = this.state().units.find((x) => x.id === unitId);
    if (!u || !u.alive || u.order?.k !== "attack" || (toward && u.order.toward === this.idx(toward))) return false;
    this.feed({ kind: "aim", unitId, toward });
    return true;
  }

  setCommander(side: Side, mode: CommanderMode) {
    this.feed({ kind: "commander", side, mode });
  }

  setManual(unitId: UnitId, manual: boolean) {
    this.feed({ kind: "manual", unitIds: [unitId], manual });
  }

  // 입력 하나를 엔진에 넣고 기록한다. 리플레이는 기록을 이 함수로 다시 먹인다.
  feed(input: Input | ReplayInput) {
    const at = this.time, order = this.log.filter((x) => x.at === at).length;
    switch (input.kind) {
      case "order": {
        const c = input.command;
        const o = this.toEngine(c.type === "attack" ? { type: "attack", target: c.target, toward: input.toward! } : c)!;
        this.b.apply(input.side, input.unitId, o);
        break;
      }
      case "aim":
        this.b.aim(input.unitId, input.toward && this.idx(input.toward));
        break;
      case "commander":
        this.b.setCommander(input.side, input.mode);
        break;
      case "manual":
        for (const id of input.unitIds) this.b.setManual(id, input.manual);
        break;
    }
    this.log.push({ ...input, at, order } as ReplayInput);
    this.memo = null;
  }

  takeAiOrders() {
    return this.ai.splice(0);
  }

  inputs() {
    return this.log.map((x) => structuredClone(x));
  }

  hash() {
    return this.b.hash();
  }

  save() {
    return { state: this.b.save(), log: this.inputs() };
  }

  restore(p: { state: State; log: ReplayInput[] }) {
    this.b.restore(p.state);
    this.log = p.log.map((x) => structuredClone(x));
    this.ai = [];
    this.memo = null;
  }

  truth(): Truth {
    return (this.memo ??= this.read()).t;
  }

  ended(): EndReason | null {
    return this.b.ended();
  }

  private read(): { s: State; t: Truth } {
    const s = this.b.save(), m = this.m, nation = (side: Side) => this.setup.sides[side].nation;
    const unit = (u: EngineUnit): SimUnit => {
      const o = u.order;
      const order: SimOrder =
        o?.k === "move"
          ? { type: "move", to: this.hex(o.dest) }
          : o?.k === "attack"
            ? { type: "attack", target: this.id(o.tid), toward: this.hex(o.toward) }
            : u.mission && !u.mission.fpf
              ? { type: "fire", at: this.hex(u.mission.idx) }
              : { type: "hold" };
      const path = (u.nextIdx >= 0 ? [u.nextIdx, ...u.path] : u.path).map(this.hex);
      return {
        id: u.id as UnitId,
        side: u.side,
        typeId: `${nation(u.side)}-${u.t.id}` as UnitTypeId,
        name: u.name,
        branch: u.t.t,
        group: u.grp,
        hex: this.hex(Math.max(0, u.idx)),
        strength: Math.round((u.t.men * u.str) / 100),
        strengthMax: u.t.men,
        morale: Math.round(u.org),
        ammo: u.t.ammo > 0 ? Math.round(u.ammo * 10) / 10 : null,
        ammoMax: u.t.ammo > 0 ? u.t.ammo : null,
        entrench: Math.min(3, Math.floor(u.ent)) as SimUnit["entrench"],
        status: !u.alive ? "destroyed" : s.t - u.retreatAt <= 10 ? "retreating" : "ok",
        order,
        path,
        nextHexAt: u.nextIdx >= 0 ? s.minute + Math.max(1, Math.ceil((1 - u.prog) * u.stepMin)) : null,
        emplaced: u.t.rng > 0 ? u.emplaced : null,
        patrol: u.patrol && { to: this.hex(u.patrol.idx), returnsAt: Math.ceil(u.patrol.eta) },
        moving: u.nextIdx >= 0 || u.path.length > 0,
        manual: u.manual,
        lost: u.lost,
      };
    };
    const alive = (n: number) => s.units[n - 1].alive; // 그 분에 와해된 부대는 접촉에서 뺀다(F8)
    const seen = (side: Side) => new Map([...s.seen[side]].filter(([n]) => alive(n)).map(([n, lv]) => [this.id(n), lv as Level]));
    const ledger = (side: Side) =>
      new Map(
        [...s.mem[side]].filter(([n]) => s.seen[side].has(n) && alive(n)).map(([n, c]): [UnitId, Sighting] => [
          this.id(n),
          c.br === undefined ? { hex: this.hex(c.idx) } : { hex: this.hex(c.idx), branch: c.br, strengthApprox: c.ap, entrenched: c.en, moving: c.mv },
        ]),
      );
    const observed = (side: Side) => new Set([...s.seen[side].keys()].map(this.id));
    const visible = (side: Side) => new Set(Array.from(s.vis[side].keys()).filter((i) => s.vis[side][i]));
    const t: Truth = {
      time: s.minute,
      width: m.cols,
      units: s.units.map(unit),
      seen: { attacker: seen("attacker"), defender: seen("defender") },
      ledger: { attacker: ledger("attacker"), defender: ledger("defender") },
      observed: { attacker: observed("attacker"), defender: observed("defender") },
      visible: { attacker: visible("attacker"), defender: visible("defender") },
      objectives: s.objOwner.map((owner, i) => ({ id: `obj${i + 1}`, owner })),
      lost: { attacker: s.sides.attacker.lost, defender: s.sides.defender.lost },
      env: { weather: { kind: s.wx.k, tempC: Math.round(s.wx.temp) }, night: s.night, sunsetAt: (SCENARIOS[m.id].nf - 6) * 60 },
    };
    return { s, t };
  }
}

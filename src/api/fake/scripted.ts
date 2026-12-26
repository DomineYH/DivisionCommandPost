import type { Basis, Branch, CommandRejectReason, EndReason, FactionId, GameMinute, Hex, ObjectiveState, ReplayInput, Side, UnitId, UnitType, UnitTypeId } from "@/api/types";
import type { TruthSim } from "@/api/fake/fromTruth";
import type { Level, RawEvent, Sighting, SimAiOrder, SimCommand, SimUnit, Truth } from "@/api/fake/sim";

// 테스트 대역: 정확히 짠 전환(몇 분에 미식별, 몇 분에 식별…)으로 안개·지연·누설을 시험한다(계획 7장 K2).
// 운영 경로(rooms.ts, seed.ts)는 import하지 않는다(boundary.test.ts). 부대 종류도 대역 전용이다(병력 2400 보병 등).
const basis: Basis = { estimated: false, sources: [], rule: null };
const stat = <T = number>(value: T) => ({ value, ...basis });
type Spec = [key: string, name: string, branch: Branch, size: string, men: number, spot: number, rng: number, ammo: number | null];
const SPECS: Spec[] = [
  ["hq", "사단 본부", "hq", "XX", 600, 4, 0, null],
  ["inf", "보병대대", "inf", "II", 2400, 4, 0, null],
  ["rec", "수색중대", "rec", "I", 600, 6, 0, null],
  ["art", "포병대대", "art", "II", 1200, 4, 10, 12],
];
const TYPES: UnitType[] = (["rok", "kpa"] as FactionId[]).flatMap((faction) =>
  SPECS.map(([key, name, branch, size, men, spot, rng, ammo]) => ({
    id: `${faction}-${key}` as UnitTypeId, faction, name, branch, size, organization: "", description: "", cost: 0, costBasis: basis, cap: 0, capBasis: basis, units: 1,
    stats: {
      strength: stat(men), softAttack: stat(1), hardAttack: stat(1), defense: stat(1), mobility: stat("도보"),
      detection: stat(spot), range: stat(rng), ammo: ammo === null ? null : stat(ammo),
    },
  })),
);
export const scriptType = (id: string) => TYPES.find((t) => t.id === id)!;

export type ScriptEvent = { at: GameMinute; unitId: UnitId } & (
  | { kind: "strength"; value: number }
  | { kind: "destroy" }
  | { kind: "retreat" }
  | { kind: "engage"; with: UnitId }
);
export type Scenario = {
  width: number;
  height: number;
  duration: GameMinute;
  units: SimUnit[];
  objectives: { id: string; hex: Hex }[];
  objectiveOwner: Side;
  paths: Partial<Record<UnitId, [GameMinute, Hex][]>>; // 각본 부대: 그 시각부터 그 칸
  events: ScriptEvent[];
};

const cube = (h: Hex) => ({ x: h.q - ((h.r - (h.r & 1)) >> 1), z: h.r });
export function dist(a: Hex, b: Hex) {
  const p = cube(a), q = cube(b), dx = p.x - q.x, dz = p.z - q.z;
  return Math.max(Math.abs(dx), Math.abs(dz), Math.abs(dx + dz));
}
function line(a: Hex, b: Hex): Hex[] {
  const n = dist(a, b), p = cube(a), q = cube(b), out: Hex[] = [];
  for (let i = 1; i <= n; i++) {
    const x = p.x + (q.x - p.x) * (i / n) + 1e-6, z = p.z + (q.z - p.z) * (i / n) + 1e-6, y = -x - z;
    let rx = Math.round(x), rz = Math.round(z);
    const ry = Math.round(y), ex = Math.abs(rx - x), ey = Math.abs(ry - y), ez = Math.abs(rz - z);
    if (ex > ey && ex > ez) rx = -ry - rz;
    else if (ez > ey) rz = -rx - ry;
    out.push({ q: rx + ((rz - (rz & 1)) >> 1), r: rz });
  }
  return out;
}
const same = (a: Hex, b: Hex) => a.q === b.q && a.r === b.r;
const maneuver = (b: Branch) => b === "inf" || b === "arm" || b === "rec" || b === "eng";
const canAssault = (b: Branch) => maneuver(b) || b === "at";
const spot = (b: Branch) => (b === "rec" ? 6 : 4);
const fireRange = (b: Branch) => (b === "art" ? 10 : b === "mor" ? 4 : 0);
const patrolRange = (b: Branch) => (b === "rec" ? 8 : b === "inf" ? 4 : 0);
const MIN_PER_HEX = 3;
const SHELL_DELAY = 3;
const SUNSET = 13 * 60; // 시작 13시간 뒤

export function makeUnit(id: UnitId, side: Side, type: UnitType, name: string, group: string, hex: Hex): SimUnit {
  const ammo = type.stats.ammo?.value ?? null;
  return {
    id, side, typeId: type.id, name, branch: type.branch, group, hex,
    strength: type.stats.strength.value, strengthMax: type.stats.strength.value, morale: 80,
    ammo, ammoMax: ammo, entrench: 1, status: "ok", order: { type: "hold" }, path: [], nextHexAt: null,
    emplaced: fireRange(type.branch) ? true : null, patrol: null, moving: false, manual: false, lost: 0,
  };
}

// 지형·시선·날씨·은폐가 없는 단순 포착: 관측 거리 안이면 미식별, 거리 1 이하·정찰 관측자·관측 거리 절반 안이면 식별.
// 난수를 쓰지 않는다. 교전 피해는 각본 사건으로만 일어난다.
export class ScriptedSim implements TruthSim {
  readonly versions = { rule: "fake-script-1", data: "fake-data-1" };
  time: GameMinute = 0;
  private units: SimUnit[];
  private objectives: ObjectiveState[];
  private paths: Scenario["paths"];
  private shells: { at: GameMinute; hex: Hex; by: Side; unitId: UnitId }[] = [];
  private end: EndReason | null = null;
  private manual = new Set<UnitId>();

  constructor(private s: Scenario) {
    this.units = s.units.map((u) => ({ ...u, path: [...u.path] }));
    this.objectives = s.objectives.map((o) => ({ id: o.id, owner: s.objectiveOwner }));
    this.paths = { ...s.paths };
  }

  private unit(id: UnitId) {
    return this.units.find((u) => u.id === id);
  }

  step(): RawEvent[] {
    if (this.end) return [];
    const t = ++this.time;
    const out: RawEvent[] = [];
    for (const u of this.units) {
      if (u.status === "destroyed") continue;
      const from = u.hex;
      const way = this.paths[u.id];
      if (way) u.hex = [...way].reverse().find(([m]) => m <= t)?.[1] ?? u.hex;
      if (u.order.type === "attack") this.chase(u, u.order, out);
      if (u.path.length && u.nextHexAt !== null && u.nextHexAt <= t) {
        u.hex = u.path.shift()!;
        u.nextHexAt = u.path.length ? t + MIN_PER_HEX : null;
        if (!u.path.length && u.order.type === "move") u.order = { type: "hold" };
      }
      if (u.patrol && u.patrol.returnsAt <= t) u.patrol = null;
      u.moving = !same(from, u.hex) || u.path.length > 0;
    }
    for (const s of this.shells.filter((x) => x.at === t)) {
      out.push({ at: t, kind: "shelling", hex: s.hex, by: s.by });
      const u = this.unit(s.unitId);
      if (u && u.order.type === "fire") u.order = { type: "hold" };
    }
    this.shells = this.shells.filter((x) => x.at > t);
    for (const e of this.s.events.filter((x) => x.at === t)) {
      const u = this.unit(e.unitId);
      if (!u || u.status === "destroyed") continue;
      if (e.kind === "strength") u.strength = e.value;
      if (e.kind === "destroy") Object.assign(u, { strength: 0, status: "destroyed", path: [], nextHexAt: null, moving: false });
      if (e.kind === "retreat") out.push({ at: t, kind: "retreat", hex: u.hex, side: u.side, unitId: u.id });
      if (e.kind === "engage") out.push({ at: t, kind: "engagement", hex: u.hex, units: [u.id, e.with] });
    }
    for (const o of this.objectives) {
      const hex = this.s.objectives.find((x) => x.id === o.id)!.hex;
      const here = this.units.filter((u) => u.status !== "destroyed" && maneuver(u.branch) && same(u.hex, hex));
      const sides = new Set(here.map((u) => u.side));
      if (sides.size === 1 && !sides.has(o.owner)) {
        o.owner = here[0].side;
        out.push({ at: t, kind: "objective", objectiveId: o.id, owner: o.owner });
      }
    }
    const beaten = (s: Side) => !this.units.some((u) => u.side === s && u.status !== "destroyed" && maneuver(u.branch));
    if (t >= this.s.duration) this.end = "time";
    else if (beaten("attacker") || beaten("defender")) this.end = "annihilation";
    return out;
  }

  // 목표 칸 옆까지 간다. 교전은 대상이 실제로 붙어 있을 때만(붙은 적은 늘 보인다).
  private chase(u: SimUnit, o: { target: UnitId; toward: Hex }, out: RawEvent[]) {
    if (dist(u.hex, o.toward) <= 1) Object.assign(u, { path: [], nextHexAt: null });
    else {
      u.path = line(u.hex, o.toward).slice(0, -1);
      u.nextHexAt ??= this.time + MIN_PER_HEX;
    }
    const e = this.unit(o.target);
    if (e && e.status !== "destroyed" && dist(u.hex, e.hex) <= 1 && this.time % 5 === 0)
      out.push({ at: this.time, kind: "engagement", hex: e.hex, units: [u.id, e.id] });
  }

  aim(unitId: UnitId, toward: Hex | null) {
    const u = this.unit(unitId);
    if (!u || u.status === "destroyed" || u.order.type !== "attack" || (toward && same(u.order.toward, toward))) return false;
    if (toward) u.order = { ...u.order, toward };
    else {
      u.order = { type: "move", to: u.order.toward };
      u.path = line(u.hex, u.order.to);
      u.nextHexAt = u.path.length ? (u.nextHexAt ?? this.time + MIN_PER_HEX) : null;
      if (!u.path.length) u.order = { type: "hold" };
    }
    return true;
  }

  // 대역은 지휘 방식·내장 AI·입력 기록이 없다. 수동 지정만 truth에 싣는다.
  setCommander() {}
  setManual(unitId: UnitId, manual: boolean) {
    if (manual) this.manual.add(unitId);
    else this.manual.delete(unitId);
  }
  takeAiOrders(): SimAiOrder[] {
    return [];
  }
  inputs(): ReplayInput[] {
    return [];
  }
  hash() {
    return "";
  }

  check(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null {
    const u = this.unit(unitId);
    if (!u || u.side !== side) return "not_your_unit";
    if (u.status === "destroyed" || this.end) return "unit_gone";
    const inMap = (h: Hex) => h.q >= 0 && h.r >= 0 && h.q < this.s.width && h.r < this.s.height;
    switch (order.type) {
      case "move":
        return inMap(order.to) ? null : "bad_hex";
      case "stop":
        return null;
      case "attack":
        return canAssault(u.branch) ? null : "wrong_branch";
      case "fire": {
        if (!inMap(order.at)) return "bad_hex";
        if (!fireRange(u.branch)) return "wrong_branch";
        if (!u.ammo) return "no_ammo";
        if (u.emplaced === false) return "not_emplaced";
        const d = dist(u.hex, order.at);
        return d >= 2 && d <= fireRange(u.branch) ? null : "out_of_range";
      }
      case "patrol":
        if (!inMap(order.to)) return "bad_hex";
        if (!patrolRange(u.branch)) return "wrong_branch";
        if (u.patrol) return "patrol_out";
        return dist(u.hex, order.to) <= patrolRange(u.branch) ? null : "out_of_range";
    }
  }

  apply(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null {
    const reason = this.check(side, unitId, order);
    if (reason) return reason;
    const u = this.unit(unitId)!;
    delete this.paths[u.id]; // 명령을 받은 부대는 각본을 떠난다
    Object.assign(u, { path: [], nextHexAt: null });
    if (order.type === "stop") u.order = { type: "hold" };
    else if (order.type === "patrol") u.patrol = { to: order.to, returnsAt: this.time + dist(u.hex, order.to) * 10 };
    else u.order = order;
    if (order.type === "move") {
      u.path = line(u.hex, order.to);
      u.nextHexAt = u.path.length ? this.time + MIN_PER_HEX : null;
    }
    if (order.type === "fire") {
      u.ammo = (u.ammo ?? 0) - 1;
      this.shells.push({ at: this.time + SHELL_DELAY, hex: order.at, by: side, unitId });
    }
    return null;
  }

  truth(): Truth {
    const units = this.units.map((u) => ({ ...u, hex: { ...u.hex }, path: u.path.map((h) => ({ ...h })), manual: this.manual.has(u.id), lost: u.strengthMax - u.strength }));
    const alive = this.units.filter((u) => u.status !== "destroyed");
    const seen = { attacker: new Map<UnitId, Level>(), defender: new Map<UnitId, Level>() };
    const visible = { attacker: new Set<number>(), defender: new Set<number>() };
    const observed = { attacker: new Set<UnitId>(), defender: new Set<UnitId>() }; // 손실 귀속(C4): 시야 안의 적, 와해된 부대 포함
    for (const o of alive) {
      const R = spot(o.branch);
      for (let r = 0; r < this.s.height; r++)
        for (let q = 0; q < this.s.width; q++) if (dist(o.hex, { q, r }) <= R) visible[o.side].add(r * this.s.width + q);
      for (const e of this.units) if (e.side !== o.side && dist(o.hex, e.hex) <= R) observed[o.side].add(e.id);
      for (const e of alive) {
        if (e.side === o.side) continue;
        const d = dist(o.hex, e.hex);
        if (d > R) continue;
        const lv: Level = d <= 1 || o.branch === "rec" || d <= Math.ceil(R / 2) ? 2 : 1;
        seen[o.side].set(e.id, Math.max(lv, seen[o.side].get(e.id) ?? 0) as Level);
      }
    }
    const lostBy = (s: Side) => this.units.filter((u) => u.side === s).reduce((n, u) => n + u.strengthMax - u.strength, 0);
    return {
      time: this.time,
      width: this.s.width,
      units,
      seen,
      ledger: { attacker: ledgerOf(units, seen.attacker), defender: ledgerOf(units, seen.defender) },
      observed,
      visible,
      objectives: this.objectives.map((o) => ({ ...o })),
      lost: { attacker: lostBy("attacker"), defender: lostBy("defender") },
      env: { weather: { kind: "clear", tempC: 24 }, night: this.time >= SUNSET, sunsetAt: SUNSET },
    };
  }

  ended() {
    return this.end;
  }
}

// 대역의 장부: 대역은 갱신 경계마다 지금 상태를 관측한 것으로 본다(관측 순간 = 지금).
export function ledgerOf(units: readonly SimUnit[], seen: Map<UnitId, Level>): Map<UnitId, Sighting> {
  return new Map(
    [...seen].map(([id, lv]) => {
      const u = units.find((x) => x.id === id)!;
      const hex = { ...u.hex };
      return [id, lv === 1 ? { hex } : { hex, branch: u.branch, strengthApprox: Math.max(50, Math.round(u.strength / 100) * 100), entrenched: u.entrench >= 2, moving: u.moving }];
    }),
  );
}

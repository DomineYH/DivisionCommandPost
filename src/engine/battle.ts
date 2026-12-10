// 전투: 생성, 분 처리 순서, 명령 접수, 종료와 점수, 해시, 저장점. 데모 [Demo:342–356, 701–727, 802–807].
import { aiAssign, aiThink } from "./ai";
import { combatTick } from "./combat";
import { MAPS } from "./data/maps";
import { itemOf } from "./data/nations";
import { SCENARIOS } from "./data/scenarios";
import { dist } from "./hex";
import { moveUnits, pathTo, startOf } from "./move";
import { canAssault, canPatrol, fireCheck, loseTarget, orderAttack, orderFire, orderMove, orderPatrol, orderStop, type FireReject } from "./orders";
import { artyTick, patrolTick, recoverTick } from "./support";
import { SIDES, type Commander, type Game, type MapId, type NationId, type Side, type State, type Unit } from "./types";
import { MANEUVER, own } from "./units";
import { updateVision } from "./vision";
import { genWeather, setEnv } from "./weather";

export const DUR = 36 * 60;

export type BattleSetup = {
  map: MapId; seed: number;
  sides: Record<Side, { nation: NationId; commander: Commander }>;
  // 순서가 부대 번호 n(1부터)이다. idx < 0인 부대는 배치되지 못해 시작과 함께 빠진다.
  units: { id: string; side: Side; item: string; name: string; grp: string; idx: number }[];
};
// 공격의 toward는 명령한 진영이 아는 대상의 칸(접촉 장부)이다.
export type EngineOrder = { kind: "move" | "fire" | "patrol"; to: number } | { kind: "attack"; target: string; toward: number } | { kind: "stop" };
export type Reject = "unknown_unit" | "not_own" | "dead" | "no_path" | "cannot_attack" | "patrol_unavailable" | FireReject;

export interface Battle {
  readonly minute: number;
  step(): void; // 게임 1분 = 이동 0.25분 × 4 → 분 처리
  check(side: Side, unitId: string, order: EngineOrder): Reject | null; // 상태·난수를 건드리지 않는다
  apply(side: Side, unitId: string, order: EngineOrder): Reject | null;
  aim(unitId: string, toward: number | null): boolean; // 공격의 toward를 새 장부 칸으로. null이면 마지막 toward까지 이동. 바뀌었으면 true
  setCommander(side: Side, mode: Commander): void;
  setManual(unitId: string, on: boolean): void;
  takeAiOrders(): Game["aiLog"];
  takeEvents(): Game["log"]; // 지난번 뒤로 일어난 사건
  ended(): "time" | "annihilation" | null;
  score(): Record<Side, number>;
  hash(): string;
  save(): State;
  restore(s: State): void;
}

function newGame(setup: BattleSetup): Game {
  const map = MAPS[setup.map], scn = SCENARIOS[setup.map], s = { rng: (setup.seed || 12345) | 0 };
  const weather = genWeather(scn, s, 13);
  const units = setup.units.map((x, i): Unit => {
    const t = itemOf(setup.sides[x.side].nation, x.item);
    return {
      n: i + 1, id: x.id, side: x.side, t, name: x.name, grp: x.grp,
      q: x.idx >= 0 ? x.idx % map.cols : -1, r: x.idx >= 0 ? (x.idx / map.cols) | 0 : -1, idx: x.idx,
      str: 100, org: 100, ent: 0, ammo: t.ammo, nextIdx: -1, prog: 0, stepMin: 1, path: [], order: null, delay: 0,
      emplaced: true, setupLeft: 0, mission: null, cool: 0, patrol: null, auto: false, manual: false, alive: true, wait: 0, post: -1,
      firedAt: -99, hitAt: -99, fightAt: -99, retreatAt: -99, idUntil: -1, revealUntil: -1, fpfAt: -99, lost: 0,
    };
  });
  const side = (k: Side) => ({ nation: setup.sides[k].nation, commander: setup.sides[k].commander, lost: 0, kills: 0 });
  return {
    map, scn, aiLog: [], log: [], t: 0, minute: 0, rng: s.rng, phase: "run", units, objOwner: map.objs.map(() => "defender"),
    weather, wx: weather[0], hour: 6, night: false, sides: { attacker: side("attacker"), defender: side("defender") },
    seen: { attacker: new Map(), defender: new Map() }, mem: { attacker: new Map(), defender: new Map() }, ghosts: { attacker: [], defender: [] },
    vis: { attacker: new Uint8Array(map.n), defender: new Uint8Array(map.n) }, aiTgt: { attacker: {}, defender: {} },
  };
}

function start(g: Game) {
  for (const u of g.units) if (u.idx < 0) u.alive = false;
  for (const s of SIDES) for (const u of own(g, s)) { u.post = u.idx; if (s === "defender") u.ent = 3; if (g.sides[s].commander !== "manual" && !u.manual) u.auto = true; }
  g.t = 0; g.minute = 0; setEnv(g); g.phase = "run"; updateVision(g);
  for (const s of SIDES) if (g.sides[s].commander === "builtin") aiAssign(g, s);
}

function minuteTick(g: Game) {
  setEnv(g); updateVision(g);
  for (const s of SIDES) { if (g.sides[s].commander !== "builtin") continue; if (g.minute % 30 === 0) aiAssign(g, s); for (const u of own(g, s)) if (!u.manual && (g.minute + u.n) % 10 === 0) aiThink(g, u); }
  combatTick(g); artyTick(g); patrolTick(g); recoverTick(g);
  const alive = (s: Side) => own(g, s).some((u) => MANEUVER.includes(u.t.t));
  if (g.t >= DUR || !alive("attacker") || !alive("defender")) g.phase = "end";
}

function advance(g: Game, dt: number) {
  while (dt > 1e-9 && g.phase === "run") { const d = Math.min(dt, 0.25); moveUnits(g, d); g.t += d; dt -= d; if (g.t >= g.minute + 1) { g.minute++; minuteTick(g); } }
}

// 확보한 목표의 점수 + 적 손실 800명당 1점
function score(g: Game): Record<Side, number> {
  const ob = { attacker: 0, defender: 0 };
  g.map.objs.forEach((o, i) => { ob[g.objOwner[i]] += o.vp; });
  return { attacker: ob.attacker + Math.floor(g.sides.defender.lost / 800), defender: ob.defender + Math.floor(g.sides.attacker.lost / 800) };
}

function setControl(g: Game, side: Side, mode: Commander) {
  g.sides[side].commander = mode;
  if (g.phase === "run" && mode !== "manual") { for (const u of own(g, side)) { if (u.t.rng && !u.manual) u.auto = true; if (u.post < 0) u.post = u.idx; } if (mode === "builtin") aiAssign(g, side); }
}
// 지휘 방식이 수동이 아니어도 사람이 직접 지휘할 부대. 내장 AI도 외부 AI도 건드리지 않는다.
function setManual(g: Game, u: Unit, on: boolean) { u.manual = on; if (u.t.rng) u.auto = !on && g.sides[u.side].commander !== "manual" && g.phase === "run" ? true : on ? false : u.auto; u.wait = 0; }

const unitOf = (g: Game, id: string) => g.units.find((u) => u.id === id);

function check(g: Game, side: Side, id: string, o: EngineOrder): Reject | null {
  const u = unitOf(g, id); if (!u) return "unknown_unit"; if (u.side !== side) return "not_own";
  switch (o.kind) {
    case "move": return !u.alive ? "dead" : pathTo(g, u, o.to, false) ? null : "no_path";
    case "attack": {
      const e = unitOf(g, o.target); if (!e) return "unknown_unit";
      if (!u.alive || !canAssault(u) || u.side === e.side) return "cannot_attack";
      return dist(g.map, startOf(u), o.toward) <= 1 || pathTo(g, u, o.toward, true) ? null : "no_path";
    }
    case "fire": return fireCheck(g, u, o.to) || null;
    case "patrol": return canPatrol(g, u, o.to) ? null : "patrol_unavailable";
    case "stop": return null;
  }
}

// 접수 판정은 check, 효과는 데모의 명령 함수 그대로(실패한 공격이 기존 명령을 지우는 것까지).
function apply(g: Game, side: Side, id: string, o: EngineOrder): Reject | null {
  const why = check(g, side, id, o); if (why === "unknown_unit" || why === "not_own") return why;
  const u = unitOf(g, id)!;
  switch (o.kind) {
    case "move": orderMove(g, u, o.to); break;
    case "attack": orderAttack(g, u, unitOf(g, o.target)!, o.toward, false); break;
    case "fire": orderFire(g, u, o.to); break;
    case "patrol": orderPatrol(g, u, o.to); break;
    case "stop": orderStop(u); break;
  }
  return why;
}

function aim(g: Game, u: Unit, toward: number | null) {
  const o = u.order; if (!u.alive || !o || o.k !== "attack") return false;
  if (toward === null) { loseTarget(g, u); return true; }
  if (o.toward === toward) return false; o.toward = toward; return true;
}

function stateOf(g: Game): State { const s: Partial<Game> = { ...g }; delete s.map; delete s.scn; delete s.aiLog; delete s.log; return s as State; }

// 비암호 64비트 문자열 해시(cyrb53 계열). 정준 문자열은 상태 전부이고 편제 항목은 id로 적는다.
function hashState(s: State): string {
  const text = JSON.stringify(s, (k, v) => (v instanceof Map ? [...v] : v instanceof Uint8Array ? Array.from(v).join("") : k === "t" && v !== null && typeof v === "object" ? v.id : v));
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const ch = text.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

export function createBattle(setup: BattleSetup): Battle {
  const g = newGame(setup);
  start(g);
  return {
    get minute() { return g.minute; },
    step: () => advance(g, 1),
    check: (side, id, o) => check(g, side, id, o),
    apply: (side, id, o) => apply(g, side, id, o),
    aim: (id, toward) => { const u = unitOf(g, id); return !!u && aim(g, u, toward); },
    setCommander: (side, mode) => setControl(g, side, mode),
    setManual: (id, on) => { const u = unitOf(g, id); if (u) setManual(g, u, on); },
    takeAiOrders: () => g.aiLog.splice(0),
    takeEvents: () => g.log.splice(0),
    ended: () => (g.phase === "run" ? null : g.t >= DUR ? "time" : "annihilation"),
    score: () => score(g),
    hash: () => hashState(stateOf(g)),
    save: () => structuredClone(stateOf(g)),
    restore: (s) => { Object.assign(g, structuredClone(s)); g.aiLog = []; g.log = []; },
  };
}

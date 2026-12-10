// 명령: 이동·공격·정지·사격·정찰대. 데모 [Demo:530–546].
import { dist } from "./hex";
import { pathTo, startOf } from "./move";
import type { Game, Order, Unit } from "./types";
import { moving } from "./units";
import { hexObserved } from "./vision";

export type FireReject = "not_artillery" | "moving" | "emplacing" | "no_ammo" | "out_of_range" | "too_close";

function beginMove(u: Unit) { u.mission = null; if (u.t.emp && u.emplaced && u.nextIdx < 0 && u.path.length) u.delay = u.t.emp * 0.5; }

export function orderMove(g: Game, u: Unit, dest: number) {
  if (!u.alive) return false; const r = pathTo(g, u, dest, false); if (!r) return false;
  u.path = r.path; u.order = r.path.length ? { k: "move", dest } : null; beginMove(u); return true;
}
export const canAssault = (u: Unit) => !["art", "mor", "hq"].includes(u.t.t);
export function planAttack(g: Game, u: Unit, to: number) { if (dist(g.map, startOf(u), to) <= 1) { u.path = []; return true; } const r = pathTo(g, u, to, true); if (!r) return false; u.path = r.path; beginMove(u); return true; }
export function orderAttack(g: Game, u: Unit, e: Unit, toward: number, ai: boolean) { if (!u.alive || !canAssault(u) || u.side === e.side) return false; u.order = { k: "attack", tid: e.n, since: g.t, toward, ai }; if (!planAttack(g, u, toward)) { u.order = null; return false; } return true; }
// 대상을 놓친 공격은 마지막 toward까지 가는 이동이 된다.
export function loseTarget(g: Game, u: Unit) { const to = (u.order as Extract<Order, { k: "attack" }>).toward; u.order = null; u.path = []; orderMove(g, u, to); }
export function orderStop(u: Unit) { u.path = []; u.order = null; u.delay = 0; if (u.mission && !u.mission.started) u.mission = null; }

export function fireCheck(g: Game, u: Unit, idx: number): FireReject | "" {
  if (!u.t.rng) return "not_artillery"; if (moving(u)) return "moving"; if (!u.emplaced) return "emplacing";
  if (u.ammo < 1) return "no_ammo"; const d = dist(g.map, u.idx, idx); if (d > u.t.rng) return "out_of_range"; if (d < 2) return "too_close"; return "";
}
export function orderFire(g: Game, u: Unit, idx: number, fpf = false) { if (fireCheck(g, u, idx)) return false; const obs = hexObserved(g, u.side, idx); u.mission = { idx, delay: fpf ? 1 : obs ? 3 : 6, left: fpf ? 4 : 5, started: false, fpf, men: 0, obs, hit: {} }; return true; }
export const patrolRange = (u: Unit) => (u.t.t === "rec" ? 8 : u.t.t === "inf" ? 4 : 0);
export const canPatrol = (g: Game, u: Unit, idx: number) => { const R = patrolRange(u), d = dist(g.map, u.idx, idx); return !(!u.alive || !R || u.patrol || d > R || d < 1); };
// 정찰대는 시속 3km로 침투한다.
export function orderPatrol(g: Game, u: Unit, idx: number) { if (!canPatrol(g, u, idx)) return false; u.patrol = { idx, from: u.idx, t0: g.t, eta: g.t + dist(g.map, u.idx, idx) * 10 }; return true; }

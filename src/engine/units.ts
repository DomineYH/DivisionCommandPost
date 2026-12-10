// 부대 공용 도우미: 진영, 손실, 와해, 목표 점령. 데모 [Demo:381–388, 524–527].
import { NATIONS } from "./data/nations";
import { dist } from "./hex";
import { clamp } from "./num";
import type { Game, Side, Unit } from "./types";

export const own = (g: Game, s: Side) => g.units.filter((u) => u.alive && u.side === s && u.idx >= 0);
export const foe = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");
export const moving = (u: Unit) => u.nextIdx >= 0 || u.path.length > 0;
export const byN = (g: Game, n: number) => g.units[n - 1];
export const nationOf = (g: Game, s: Side) => NATIONS[g.sides[s].nation];
export const men = (u: Unit) => Math.round(u.t.men * u.str / 100);
export const MANEUVER = ["inf", "arm", "rec", "eng"];

export function setIdx(g: Game, u: Unit, i: number) { u.idx = i; u.q = i % g.map.cols; u.r = (i / g.map.cols) | 0; }

export function capture(g: Game, u: Unit) { const k = g.map.objIdx.indexOf(u.idx); if (k >= 0 && g.objOwner[k] !== u.side && MANEUVER.includes(u.t.t)) { g.objOwner[k] = u.side; g.log.push({ k: "capture", obj: k, side: u.side }); } }

export function hurt(g: Game, u: Unit, loss: number, orgLoss: number) { loss = Math.min(loss, u.str); u.str -= loss; u.org = clamp(u.org - orgLoss, 0, 100); u.hitAt = g.t; g.sides[u.side].lost += u.t.men * loss / 100; u.lost += u.t.men * loss / 100; return u.t.men * loss / 100; }

export function kill(g: Game, u: Unit) { if (!u.alive) return; u.alive = false; u.path = []; u.order = null; u.mission = null; const x = u.t.men * Math.max(0, u.str) / 100 * 0.5; g.sides[u.side].lost += x; u.lost += x; g.sides[foe(u.side)].kills++; }

export const foesAdj = (g: Game, u: Unit) => g.units.filter((e) => e.alive && e.side !== u.side && e.idx >= 0 && dist(g.map, u.idx, e.idx) === 1);

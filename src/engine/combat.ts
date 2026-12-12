// 교전: 판정식, 후퇴, 돌격, 접촉 교전. 데모 [Demo:549–609].
import { dist } from "./hex";
import { hexMinutes, passable } from "./move";
import { clamp, pow } from "./num";
import { canAssault, fireCheck, loseTarget, orderFire, planAttack } from "./orders";
import { rand } from "./rng";
import type { Game, Unit } from "./types";
import { byN, hurt, kill, MANEUVER, nationOf, own, setIdx } from "./units";
import { spotNow } from "./vision";

const eff = (u: Pick<Unit, "str" | "org">) => (u.str / 100) * (0.45 + 0.55 * u.org / 100);

// d는 실제 부대이거나, 내장 AI의 판단이면 장부로 그린 사본(ai.ts seenAs)이다.
export type Defender = Pick<Unit, "t" | "idx" | "str" | "org" | "ent">;
export function estimate(g: Game, a: Unit, d: Defender) {
  const m = g.map, Na = nationOf(g, a.side); let A = (d.t.arm ? a.t.ha * (d.t.arm === 2 ? 0.75 : 1) : a.t.sa) * eff(a);
  if (g.night) A *= Na.night; if (g.wx.k === "storm" || g.wx.k === "snow") A *= 0.9;
  const td = m.terA[d.idx]; if (a.t.arm && td >= 1) A *= 0.8;
  if (m.elA[d.idx] - m.elA[a.idx] > 80) A *= 0.8; if (m.terA[a.idx] === 3) A *= 0.6;
  let sup = 0; for (const o of g.units) if (o.alive && o !== a && o.side === a.side && o.idx >= 0 && dist(m, o.idx, d.idx) === 1 && MANEUVER.includes(o.t.t)) sup++;
  A *= 1 + 0.1 * Math.min(3, sup);
  const tm = [1, 1.3, 1.6, 0.8][td] + (m.townA[d.idx] ? 0.25 : 0), ent = Math.floor(d.ent);
  let D = d.t.df * eff(d) * tm * (1 + 0.2 * ent);
  if (a.t.arm && !d.t.arm) D *= clamp(0.55 + d.t.ha / (a.t.arm * 8), 0.55, 1);
  return { A, D, r: A / Math.max(0.05, D), sup, tm, ent };
}

// 물러날 칸은 진영이 아는 적(관측한 칸)으로 고른다(D2b·U3). 적이 실제로 있는 칸으로는 물러나지 못한다.
function retreat(g: Game, d: Unit) {
  const m = g.map, known = [...g.mem[d.side].values()]; let best = -1, bs = -1e9;
  for (const j of m.nb[d.idx]) {
    if (m.terA[j] >= 3 || !passable(g, d, j) || hexMinutes(g, d, d.idx, j) === Infinity) continue;
    if (g.units.some((e) => e.alive && e.side !== d.side && e.idx === j)) continue; let md = 99, adj = 0;
    for (const c of known) { const dd = dist(m, j, c.idx); if (dd < md) md = dd; if (dd === 1) adj++; }
    const s = md * 3 - adj * 2 + rand(g) + (d.side === "defender" ? ((j / m.cols) | 0) - d.r : d.r - ((j / m.cols) | 0)) * 0.5; if (s > bs) { bs = s; best = j; }
  }
  if (best < 0 || bs < 3) return false;
  setIdx(g, d, best); d.nextIdx = -1; d.prog = 0; d.path = []; d.order = null; d.mission = null; d.ent = 0; d.retreatAt = g.t; d.emplaced = !d.t.emp; d.setupLeft = 0; g.log.push({ k: "retreat", n: d.n, idx: best }); return true;
}
function seize(g: Game, a: Unit, idx: number) { if (!a.alive || !MANEUVER.includes(a.t.t)) { a.order = null; return; } if (hexMinutes(g, a, a.idx, idx) === Infinity) { a.order = null; a.path = []; return; } a.path = [idx]; a.order = { k: "move", dest: idx }; }

function assault(g: Game, a: Unit, d: Unit) {
  const e = estimate(g, a, d), r = e.r, k = (0.8 + rand(g) * 0.4) / 60, from = d.idx;
  if (a.order?.k === "attack" && !a.order.on) { a.order.on = true; g.log.push({ k: "assault", n: a.n, tid: d.n, idx: from }); }
  // 최후방어사격: 방어 측 포병이 돌격 대형을 때린다(포병마다 20분에 한 번)
  for (const p of own(g, d.side)) if (p.t.rng && !p.mission && g.t - p.fpfAt >= 20 && !fireCheck(g, p, a.idx)) { p.fpfAt = g.t; orderFire(g, p, a.idx, true); break; }
  hurt(g, d, clamp(7 * pow(r, 0.9), 1, 35) * k * 0.6, (10 + 12 * Math.min(3, r)) * k); // 병력 손실보다 사기 붕괴가 먼저 승패를 가른다
  hurt(g, a, clamp(7.5 * pow(r, -0.9), 1, 30) * k * 0.6, (6 + 8 * Math.min(3, 1 / r)) * k);
  a.fightAt = d.fightAt = a.firedAt = d.firedAt = g.t;
  const hold = nationOf(g, d.side).hold;
  if (d.str <= 12) { kill(g, d); seize(g, a, from); }
  else if (d.org < hold || rand(g) < Math.max(0, r - 1.8) * 0.03) {
    if (retreat(g, d)) seize(g, a, from);
    else { hurt(g, d, 1.5, 0.5); if (d.str <= 12) { kill(g, d); seize(g, a, from); } }
  }
  if (a.alive && a.order && a.order.k === "attack" && a.org < 22) { a.order = null; a.path = []; }
  if (a.str <= 12) kill(g, a);
}
function skirmish(g: Game, a: Unit, d: Unit) { if (!canAssault(a)) return; const r = estimate(g, a, d).r, k = 0.15 / 60; hurt(g, d, clamp(7 * pow(r, 0.9), 1, 35) * k, (10 + 12 * Math.min(3, r)) * k * 0.5); a.fightAt = d.fightAt = g.t; }

export function combatTick(g: Game) {
  const m = g.map, U = g.units.filter((u) => u.alive && u.idx >= 0);
  for (const u of U) {
    const o = u.order; if (!u.alive || !o || o.k !== "attack") continue; const e = byN(g, o.tid);
    if (o.ai) { const c = g.mem[u.side].get(o.tid); if (!c) { loseTarget(g, u); continue; } o.toward = c.idx; }
    if (u.nextIdx >= 0) continue;
    if (e.alive && dist(m, u.idx, e.idx) <= 1) { u.path = []; u.delay = 0; assault(g, u, e); } // 실제 대상은 붙어 있을 때만 읽는다(붙은 적은 늘 보인다)
    else if (!u.path.length || g.minute % 5 === 0) { if (!planAttack(g, u, o.toward)) u.order = null; }
  }
  for (let i = 0; i < U.length; i++) for (let j = i + 1; j < U.length; j++) {
    const a = U[i], b = U[j]; if (a.side === b.side || !a.alive || !b.alive || dist(m, a.idx, b.idx) !== 1) continue;
    spotNow(g, a.side, b); spotNow(g, b.side, a);
    if (!(a.order && a.order.k === "attack" && a.order.tid === b.n && a.nextIdx < 0)) skirmish(g, a, b);
    if (!(b.order && b.order.k === "attack" && b.order.tid === a.n && b.nextIdx < 0)) skirmish(g, b, a);
  }
  for (const u of U) if (u.alive && u.str <= 12) kill(g, u);
}

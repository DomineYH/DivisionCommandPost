// 관측(전장의 안개). 데모 [Demo:447–475, 539].
import { WX } from "./data/scenarios";
import { dist, los } from "./hex";
import { clamp } from "./num";
import { SIDES, type Game, type Mem, type Side, type Unit } from "./types";
import { foe, men, moving, nationOf, own } from "./units";

export function baseRange(g: Game, o: Unit) { return Math.max(1, Math.round(o.t.spot * (g.night ? 0.5 : 1) * WX[g.wx.k].spot)); }
function conceal(g: Game, e: Unit) { const m = g.map; return (m.terA[e.idx] === 2 ? 1 : 0) + (m.townA[e.idx] ? 1 : 0) + nationOf(g, e.side).stealth + (e.ent >= 2 && !moving(e) ? 1 : 0); }
function expose(g: Game, e: Unit) { const mv = moving(e); return (g.t - e.firedAt <= 10 ? 3 : 0) + (mv && g.map.terA[e.idx] === 0 ? 1 : 0) + (mv && e.t.mv !== "foot" ? 1 : 0); }

export function updateVision(g: Game) {
  const m = g.map;
  for (const S of SIDES) {
    const mine = own(g, S), en = own(g, foe(S)), vis = g.vis[S], seen = new Map<number, number>(), mem = g.mem[S]; vis.fill(0);
    for (const o of mine) {
      const R = baseRange(g, o), eo = m.elA[o.idx], R2 = R + 2;
      for (let r = Math.max(0, o.r - R2); r <= Math.min(m.rows - 1, o.r + R2); r++) for (let q = Math.max(0, o.q - R2); q <= Math.min(m.cols - 1, o.q + R2); q++) {
        const j = r * m.cols + q; if (vis[j]) continue; const d = dist(m, o.idx, j); if (d > R2) continue;
        if (d <= 1 || (d <= R + clamp(Math.floor((eo - m.elA[j]) / 100), 0, 2) && los(m, o.idx, j))) vis[j] = 1;
      }
    }
    for (const e of en) {
      let lv = e.idUntil >= g.t ? 2 : e.revealUntil >= g.t ? 1 : 0;
      for (const o of mine) {
        if (lv === 2) break; const d = dist(m, o.idx, e.idx); if (d <= 1) { lv = 2; break; }
        const ef = baseRange(g, o) + clamp(Math.floor((m.elA[o.idx] - m.elA[e.idx]) / 100), 0, 2) - conceal(g, e) + expose(g, e);
        if (d <= ef && los(m, o.idx, e.idx)) { const l = (o.t.t === "rec" || d <= Math.ceil(ef / 2)) ? 2 : 1; if (l > lv) lv = l; }
      }
      if (lv > 0) { const pm = mem.get(e.n); if (pm && pm.idx === e.idx && pm.lv > lv) lv = pm.lv; seen.set(e.n, lv); mem.set(e.n, snap(g, e, lv)); }
    }
    for (const [n, c] of mem) if (!seen.has(n)) { g.ghosts[S].push({ idx: c.idx, t: c.t }); mem.delete(n); }
    g.ghosts[S] = g.ghosts[S].filter((x) => g.t - x.t <= 90 && !vis[x.idx]);
    g.seen[S] = seen;
  }
}

// 관측한 순간의 장부 항목(O2). 식별이면 계약이 허락하는 값만 [api IdentifiedContact].
function snap(g: Game, e: Unit, lv: number): Mem {
  return lv === 2 ? { idx: e.idx, t: g.t, lv, br: e.t.t, ap: Math.max(50, Math.round(men(e) / 100) * 100), en: e.ent >= 2, mv: moving(e) } : { idx: e.idx, t: g.t, lv };
}

// 붙은 적은 늘 식별된다.
export function spotNow(g: Game, S: Side, e: Unit) { if (!g.seen[S].has(e.n)) { g.seen[S].set(e.n, 2); g.mem[S].set(e.n, snap(g, e, 2)); } e.idUntil = Math.max(e.idUntil, g.t + 3); }

export function hexObserved(g: Game, S: Side, idx: number) { if (g.vis[S][idx]) return true; for (const c of g.mem[S].values()) if (c.idx === idx) return true; return false; }

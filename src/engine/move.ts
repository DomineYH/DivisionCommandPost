// 이동: 실제 행군 속도와 경로. 데모 [Demo:481–517, 670–700].
import { passable as placeable } from "./deploy";
import { rand } from "./rng";
import type { Game, Unit } from "./types";
import { capture, foesAdj, hurt, kill, nationOf, setIdx } from "./units";
import { spotNow } from "./vision";

export const passable = (g: Game, u: Unit, i: number) => placeable(g.map, u.t, i);

// 칸 하나(500m)를 넘는 데 걸리는 분. 갈 수 없으면 Infinity.
export function hexMinutes(g: Game, u: Unit, from: number, to: number) {
  const m = g.map, t = m.terA[to], road = m.rdA[to] && m.rdA[from], mv = u.t.mv, k = g.wx.k, snow = k === "snow" || g.scn.snow, N = nationOf(g, u.side);
  if (t === 4) return Infinity;
  if (t === 3 && !road) return mv === "foot" ? 60 : Infinity;
  let v;
  if (road) v = u.t.vr * (k === "storm" ? 0.7 : k === "rain" ? 0.9 : 1) * (snow ? 0.75 : 1) * (g.night ? (N.nmove ? 1 : 0.8) : 1);
  else {
    const tm = mv === "foot" ? [1, 0.8, N.mtnf][t] : mv === "horse" ? [1, 0.7, 0][t] : mv === "truck" ? [1, 0.5, 0][t] : [1, 0.55, 0][t];
    if (!tm) return Infinity; v = u.t.vo * tm;
    const wet = mv === "foot" ? [0.9, 0.75] : mv === "track" ? [0.8, 0.6] : [0.6, 0.4];
    if (k === "rain") v *= wet[0]; else if (k === "storm") v *= wet[1];
    if (snow) v *= mv === "truck" || mv === "horse" ? 0.6 : 0.8;
    if (g.night) v *= N.nmove ? 0.9 : 0.67;
  }
  let min = 30 / v; const dh = m.elA[to] - m.elA[from];
  if (dh > 0) min += dh * (mv === "foot" || mv === "horse" ? 0.1 : 0.03) * (road ? 0.5 : 1);
  if (m.stA[to] && !road) min += mv === "foot" ? 8 : 15;
  return min;
}

type HeapItem = [number, number];
function hpush(H: HeapItem[], x: HeapItem) { let i = H.length; H.push(x); while (i > 0) { const p = (i - 1) >> 1; if (H[p][0] <= H[i][0]) break; const t = H[p]; H[p] = H[i]; H[i] = t; i = p; } }
function hpop(H: HeapItem[]) { const top = H[0], last = H.pop()!; if (H.length) { H[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let s = i; if (l < H.length && H[l][0] < H[s][0]) s = l; if (r < H.length && H[r][0] < H[s][0]) s = r; if (s === i) break; const t = H[s]; H[s] = H[i]; H[i] = t; i = s; } } return top; }
export const startOf = (u: Unit) => (u.nextIdx >= 0 ? u.nextIdx : u.idx);

// 포착 중인 적을 관측한 칸은 막히고 그 이웃은 두 배로 든다. toEnemy면 목표 칸 바로 앞까지.
export function pathTo(g: Game, u: Unit, dest: number, toEnemy: boolean): { path: number[]; min: number } | null {
  const m = g.map, blocked = new Set<number>(), near = new Set<number>(), st = startOf(u);
  for (const c of g.mem[u.side].values()) { blocked.add(c.idx); for (const nb of m.nb[c.idx]) near.add(nb); }
  if (toEnemy) blocked.delete(dest); else if (blocked.has(dest)) return null;
  if (st === dest) return { path: [], min: 0 };
  const D = new Float64Array(m.n).fill(1e12), prev = new Int32Array(m.n).fill(-1), H: HeapItem[] = [[0, st]]; D[st] = 0;
  while (H.length) {
    const [d, i] = hpop(H); if (d > D[i]) continue; if (i === dest) break;
    for (const j of m.nb[i]) { if (blocked.has(j)) continue; let c = hexMinutes(g, u, i, j); if (c === Infinity) continue; if (near.has(j) && j !== dest) c *= 2; const nd = d + c; if (nd < D[j]) { D[j] = nd; prev[j] = i; hpush(H, [nd, j]); } }
  }
  if (D[dest] >= 1e12) return null; const p: number[] = []; for (let i = dest; i !== st; i = prev[i]) p.unshift(i); if (toEnemy) p.pop();
  return { path: p, min: D[dest] };
}

export function moveUnits(g: Game, d: number) {
  for (const u of g.units) {
    if (!u.alive || u.idx < 0 || (u.nextIdx < 0 && !u.path.length)) continue;
    if (u.delay > 0) { u.delay -= d; continue; }
    if (u.nextIdx < 0) {
      const nx = u.path[0]; let blockedBy: Unit | null = null;
      for (const e of g.units) if (e.alive && e.side !== u.side && e.idx === nx) { blockedBy = e; break; }
      if (blockedBy) {
        if (!g.seen[u.side].has(blockedBy.n)) { // 보이지 않던 적과 조우(매복)
          g.log.push({ k: "ambush", n: u.n, tid: blockedBy.n, idx: nx }); hurt(g, u, 3 + rand(g) * 4, 18); blockedBy.idUntil = g.t + 30; spotNow(g, u.side, blockedBy); spotNow(g, blockedBy.side, u);
        }
        u.path = []; if (u.order && u.order.k === "move") u.order = null; continue;
      }
      let c = hexMinutes(g, u, u.idx, nx); if (c === Infinity) { u.path = []; u.order = null; continue; }
      if (foesAdj(g, u).length) c *= 2; // 적과 접촉한 상태에서는 절반 속도
      u.nextIdx = nx; u.stepMin = c; u.prog = 0; u.path.shift(); u.ent = 0; if (u.t.emp) u.emplaced = false;
    }
    u.prog += d / u.stepMin;
    if (u.prog >= 1) {
      setIdx(g, u, u.nextIdx); u.nextIdx = -1; u.prog = 0; capture(g, u);
      let fresh = false; for (const e of foesAdj(g, u)) { if (!g.seen[u.side].has(e.n)) fresh = true; spotNow(g, u.side, e); spotNow(g, e.side, u); }
      if (fresh && !(u.order && u.order.k === "attack")) { u.path = []; u.order = null; }
      if (!u.path.length && u.order && u.order.k === "move") u.order = null;
      if (u.str <= 12) kill(g, u);
    }
  }
}

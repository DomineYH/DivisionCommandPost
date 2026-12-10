// 포병·정찰대·회복과 보급. 데모 [Demo:610–669].
import { WX } from "./data/scenarios";
import { dist } from "./hex";
import { clamp } from "./num";
import { fireCheck, orderFire } from "./orders";
import { rand } from "./rng";
import { SIDES, type Game, type Unit } from "./types";
import { foe, hurt, kill, moving, nationOf, own } from "./units";
import { hexObserved } from "./vision";

// 포착 중인 접촉을 관측한 칸 가운데 쏠 칸. 없으면 -1.
// 미식별 접촉은 칸만 안다(C2). 식별된 접촉도 장부의 사본(병과·진지 여부·이동 여부)만 읽는다(O1·O2).
function pickTarget(g: Game, u: Unit, reserve: number) {
  const m = g.map, S = u.side; let best = -1, bs = 0;
  for (const e of g.units) {
    const c = g.mem[S].get(e.n); if (!c || fireCheck(g, u, c.idx)) continue;
    let s = c.lv === 2 ? (c.br === "art" ? 1.3 : c.br === "arm" ? 0.5 : 1) * (1 - 0.1 * (c.en ? 2 : 0)) * (c.mv ? 0.7 : 1) : 0.7, adj = false;
    for (const o of g.units) if (o.alive && o.side === S && o.idx >= 0 && dist(m, o.idx, c.idx) === 1) { adj = true; break; }
    if (adj) s *= 1.8; if (m.objIdx.includes(c.idx)) s *= 1.5; if (s > bs) { bs = s; best = c.idx; }
  }
  return best >= 0 && (u.ammo >= reserve || bs >= 1.5) ? best : -1;
}

export function artyTick(g: Game) {
  for (const u of g.units) {
    if (!u.alive || u.idx < 0) continue;
    if (u.t.emp) { if (moving(u)) { u.emplaced = false; u.setupLeft = 0; } else if (!u.emplaced) { if (u.setupLeft <= 0) u.setupLeft = u.t.emp; u.setupLeft -= 1; if (u.setupLeft <= 0) u.emplaced = true; } }
    if (!u.t.rng) continue; if (u.cool > 0) u.cool--;
    const ms = u.mission;
    if (ms) {
      if (moving(u) || !u.emplaced) { u.mission = null; continue; }
      if (ms.delay > 0) { ms.delay--; continue; }
      if (!ms.started) { if (u.ammo < 1) { u.mission = null; continue; } ms.started = true; u.ammo -= 1; g.log.push({ k: "fire", n: u.n, idx: ms.idx }); }
      const obs = hexObserved(g, u.side, ms.idx); if (obs) ms.obs = true; u.firedAt = g.t; if (rand(g) < 0.06) u.revealUntil = g.t + 15;
      for (const e of g.units) {
        if (!e.alive || e.side === u.side || e.idx !== ms.idx) continue; const m = g.map;
        const cover = ([1, 0.9, 0.8, 1][m.terA[e.idx]] || 1) * (m.townA[e.idx] ? 0.85 : 1) * (1 - 0.12 * Math.floor(e.ent)) * (e.t.arm ? 0.35 : 1) * (moving(e) ? 1.15 : 1);
        const v = u.t.fp * 0.9 * 0.75 / 5 * (obs ? 1 : 0.35) * WX[g.wx.k].art * (0.7 + rand(g) * 0.6) * cover, men = hurt(g, e, v, v * 2.2); ms.men += men; ms.hit[e.n] = (ms.hit[e.n] || 0) + men;
        if (e.str <= 12) kill(g, e);
      }
      if (--ms.left <= 0) { u.mission = null; u.cool = 2; }
      continue;
    }
    if (u.auto && u.cool <= 0 && u.emplaced && !moving(u) && u.ammo >= 1) { const at = pickTarget(g, u, 3); if (at >= 0) orderFire(g, u, at); }
  }
}

export function patrolTick(g: Game) {
  for (const u of g.units) {
    const p = u.patrol; if (!p) continue; if (!u.alive) { u.patrol = null; continue; } if (g.t < p.eta) continue;
    const m = g.map, rad = u.t.t === "rec" ? 2 : 1, E = foe(u.side); let found = 0;
    for (const e of own(g, E)) { const d = dist(m, e.idx, p.idx); if (d > rad) continue; const pr = (u.t.t === "rec" ? 0.9 : 0.7) - d * 0.12 - nationOf(g, E).stealth * 0.12 - (g.night ? 0.15 : 0) - (WX[g.wx.k].spot < 0.6 ? 0.1 : 0); if (rand(g) < pr) { e.idUntil = g.t + 30; found++; } }
    if (found && rand(g) < 0.2) hurt(g, u, 4, 6); // 정찰대가 발각되었다
    u.patrol = null;
  }
}

export function recoverTick(g: Game) {
  const m = g.map, harsh = g.wx.temp <= -8 || g.wx.temp >= 33;
  for (const S of SIDES) {
    const mine = own(g, S), hq = mine.find((u) => u.t.t === "hq"), N = nationOf(g, S), engs = mine.filter((u) => u.t.t === "eng");
    for (const u of mine) {
      const fight = g.t - u.fightAt < 10 || g.t - u.hitAt < 10, mv = moving(u);
      let rec = fight ? 0 : mv ? 2 : 5; if (!fight && hq && dist(m, hq.idx, u.idx) <= 10) rec += 1; if (harsh) rec -= 1;
      u.org = clamp(u.org + rec / 60, 0, 100);
      if (!mv && !fight) { let e = u.t.t === "eng" ? 2 : 1; if (e === 1) for (const en of engs) if (dist(m, en.idx, u.idx) === 1) { e = 2; break; } u.ent = Math.min(3, u.ent + e / 180); } // 3시간에 한 단계
      if (u.t.ammo) u.ammo = Math.min(u.t.ammo, u.ammo + N.supply / 60);
    }
  }
}

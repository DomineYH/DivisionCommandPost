// 내장 AI: 30분마다 진영 전략 배정, 부대마다 10분에 한 번 전술 판단. 데모 [Demo:730–800].
// 판단 지점마다 사유 코드를 aiLog에 남긴다. 상태와 난수에는 영향이 없다.
import { estimate, type Defender } from "./combat";
import { dist, ix } from "./hex";
import { passable, pathTo } from "./move";
import { fireCheck, orderAttack, orderFire, orderMove, orderPatrol, orderStop } from "./orders";
import { rand } from "./rng";
import type { AiOrder, AiReason, Game, Side, Unit } from "./types";
import { foe, moving, nationOf, own } from "./units";

function note(g: Game, u: Unit, reason: AiReason, kind: AiOrder["kind"], to: number, ok: boolean) { if (ok) g.aiLog.push({ minute: g.minute, n: u.n, reason, kind, to }); }

// 포착 중인 적과 관측한 칸(편성 순서).
function knownEnemies(g: Game, S: Side) { const out: { n: number; idx: number }[] = []; for (const e of g.units) { const c = g.mem[S].get(e.n); if (c) out.push({ n: e.n, idx: c.idx }); } return out; }

export function freeNear(g: Game, u: Unit, i: number) {
  const m = g.map; let best = -1, bd = 1e9;
  for (let j = 0; j < m.n; j++) { const d = dist(m, i, j); if (d > 6 || d >= bd || m.terA[j] >= 3 || !passable(g, u, j)) continue; let occ = false; for (const o of g.units) if (o.alive && o !== u && o.side === u.side && !moving(o) && o.idx === j) { occ = true; break; } if (!occ) { bd = d; best = j; } }
  return best;
}

export function aiAssign(g: Game, S: Side) {
  const m = g.map, cnt = m.objs.map(() => 0), T: Record<number, number> = {};
  g.aiTgt[S] = T;
  const want = m.objs.map((o, i) => g.objOwner[i] !== S);
  for (const u of own(g, S)) {
    if (u.manual || !["inf", "arm", "eng"].includes(u.t.t)) continue; const here = m.objIdx.indexOf(u.idx);
    if (here >= 0 && g.objOwner[here] === S && !moving(u)) { T[u.n] = u.idx; continue; }
    let bo = -1, bs = -1e9;
    m.objs.forEach((o, i) => { if (!want[i] || (u.t.mv !== "foot" && !passable(g, u, m.objIdx[i]))) return; const s = o.vp * 3 - dist(m, u.idx, m.objIdx[i]) * 0.5 - cnt[i] * 2.5; if (s > bs) { bs = s; bo = i; } });
    if (bo >= 0) { cnt[bo]++; T[u.n] = m.objIdx[bo]; }
    else if (S === "defender") T[u.n] = u.post >= 0 ? u.post : u.idx;
    else { const ks = knownEnemies(g, S); if (ks.length) { ks.sort((a, b) => dist(m, u.idx, a.idx) - dist(m, u.idx, b.idx)); T[u.n] = ks[0].idx; } }
  }
}

// 식별된 접촉을 장부의 사본으로만 그린 판단용 적(O1): 그 나라 편제에서 같은 병과의 첫 항목, 대략 병력, 사기는 알 수 없으니 100, 진지는 있음(2)/없음(0).
function seenAs(g: Game, S: Side, n: number): Defender {
  const c = g.mem[S].get(n)!, t = nationOf(g, foe(S)).items.find((x) => x.t === c.br)!;
  return { t, idx: c.idx, str: Math.min(100, (c.ap! / t.men) * 100), org: 100, ent: c.en ? 2 : 0 };
}

// 목표 칸에 장부의 적이 있으면 공격, 없으면 이동(R2-F2: 실제 위치·생사 대신 장부).
function goTo(g: Game, u: Unit, tgt: number, reason: AiReason) {
  for (const e of g.units) if (g.mem[u.side].get(e.n)?.idx === tgt) { if (!(u.order && u.order.k === "attack" && u.order.tid === e.n)) note(g, u, reason, "attack", e.n, orderAttack(g, u, e, tgt, true)); return; }
  if (!(u.order && u.order.k === "move" && u.order.dest === tgt)) note(g, u, reason, "move", tgt, orderMove(g, u, tgt));
}
function fallBack(g: Game, u: Unit, rows: number, reason: AiReason) { const m = g.map, back = u.side === "attacker" ? -rows : rows, j = freeNear(g, u, ix(m, u.q, u.r + back)); if (j >= 0) note(g, u, reason, "move", j, orderMove(g, u, j)); }

export function aiThink(g: Game, u: Unit) {
  const S = u.side, m = g.map, atk = S === "attacker", N = nationOf(g, S), t = u.t.t, ks = knownEnemies(g, S), mv = moving(u);
  let ne: { idx: number } | null = null, nd = 1e9; for (const e of ks) { const d = dist(m, u.idx, e.idx); if (d < nd) { nd = d; ne = e; } }
  let thr = atk ? 0.85 : 1.25; if (g.night) thr *= N.night > 1.1 ? 0.75 : N.night < 0.85 ? 1.15 : 1; else if (N.night > 1.1) thr *= 1.15;
  thr = Math.max(0.5, thr - 0.1 * u.wait);
  if (t === "art" || t === "mor") {
    if (ne && nd <= 3) { if (!mv) fallBack(g, u, 5, "evade_artillery"); return; }
    if (u.mission || mv) return;
    if (atk) { const front = own(g, S).filter((x) => x.t.t === "inf").sort((a, b) => b.r - a.r)[0]; if (front && dist(m, u.idx, front.idx) > u.t.rng * 0.6) { const j = freeNear(g, u, ix(m, front.q, front.r - Math.min(6, Math.floor(u.t.rng / 3)))); if (j >= 0 && dist(m, j, u.idx) > 2) { note(g, u, "advance_artillery", "move", j, orderMove(g, u, j)); return; } } }
    if (u.emplaced && u.ammo >= u.t.ammo - 0.5 && rand(g) < 0.12) { const gh = g.ghosts[S].filter((x) => !fireCheck(g, u, x.idx)); if (gh.length) { const to = gh[(rand(g) * gh.length) | 0].idx; note(g, u, "fire_on_ghost", "fire", to, orderFire(g, u, to)); } }
    return;
  }
  if (t === "hq") { if (ne && nd <= 3 && !mv) fallBack(g, u, 5, "evade_hq"); return; }
  if (t === "rec") {
    if (ne && nd <= 2) { if (!mv) fallBack(g, u, 4, "evade_recon"); }
    else if (!mv && (atk || g.t > 120)) { let tg = -1, bd = 1e9; m.objIdx.forEach((oi, i) => { if (g.objOwner[i] !== S) { const d = dist(m, u.idx, oi); if (d < bd) { bd = d; tg = oi; } } }); if (tg >= 0 && bd > 5) { const r = pathTo(g, u, tg, false) || pathTo(g, u, tg, true); if (r && r.path.length > 4) { u.path = r.path.slice(0, -4); u.order = { k: "move", dest: u.path[u.path.length - 1] }; note(g, u, "advance_recon", "move", u.order.dest, true); } } }
    if (!u.patrol) {
      let tg = -1; const gh = g.ghosts[S].filter((x) => dist(m, u.idx, x.idx) <= 8 && x.idx !== u.idx); if (gh.length) tg = gh[0].idx;
      if (tg < 0) { let bd = 1e9; m.objIdx.forEach((oi, i) => { const d = dist(m, u.idx, oi); if (g.objOwner[i] !== S && d <= 8 && d >= 1 && d < bd) { bd = d; tg = oi; } }); }
      if (tg < 0) tg = ix(m, u.q + ((rand(g) * 7) | 0) - 3, u.r + (atk ? 6 : -6));
      note(g, u, "patrol", "patrol", tg, orderPatrol(g, u, tg));
    }
    return;
  }
  // 기동 부대
  // 붙은 적은 장부에서(편성 순서). 붙은 접촉은 늘 식별이다
  const adj = g.units.filter((e) => { const c = g.mem[S].get(e.n); return c && c.lv === 2 && dist(m, u.idx, c.idx) === 1; });
  if (u.order && u.order.k === "attack") { const c = g.mem[S].get(u.order.tid); if (c && dist(m, u.idx, c.idx) === 1 && estimate(g, u, seenAs(g, S, u.order.tid)).r < thr * 0.5 && u.org < 45) { orderStop(u); u.wait = 0; note(g, u, "break_off", "stop", -1, true); } return; }
  if ((u.str < 32 || u.org < 24) && ne && nd <= 2) { if (!mv) { if (!atk && u.post >= 0 && dist(m, u.post, ne.idx) > 2) note(g, u, "withdraw", "move", u.post, orderMove(g, u, u.post)); else fallBack(g, u, 3, "withdraw"); } return; }
  if (t === "at") { if (atk && !mv) { const lead = own(g, S).filter((x) => x.t.t === "inf").sort((a, b) => dist(m, u.idx, a.idx) - dist(m, u.idx, b.idx))[0]; if (lead && dist(m, u.idx, lead.idx) > 3) { const j = freeNear(g, u, lead.idx); if (j >= 0) note(g, u, "follow_infantry", "move", j, orderMove(g, u, j)); } } const ar = adj.find((e) => g.mem[S].get(e.n)!.br === "arm"); if (ar && estimate(g, u, seenAs(g, S, ar.n)).r >= 1.1) note(g, u, "attack_armor", "attack", ar.n, orderAttack(g, u, ar, g.mem[S].get(ar.n)!.idx, true)); return; }
  if (adj.length) {
    let best: Unit | null = null, br = 0; for (const e of adj) { const d = seenAs(g, S, e.n), r = estimate(g, u, d).r * (m.objIdx.includes(d.idx) ? 1.15 : 1); if (r > br) { br = r; best = e; } }
    if (best && br >= thr) { note(g, u, "attack_adjacent", "attack", best.n, orderAttack(g, u, best, g.mem[S].get(best.n)!.idx, true)); u.wait = 0; return; }
    u.wait++;
  } else u.wait = 0;
  const tgt = g.aiTgt[S][u.n];
  if (!atk) {
    const onPost = u.idx === u.post && !mv, lostObj = tgt !== undefined && tgt !== u.post && tgt !== u.idx;
    if (lostObj && u.org > 45 && dist(m, u.idx, tgt) <= 7 && !(onPost && m.objIdx.includes(u.idx))) goTo(g, u, tgt, "retake_objective");
    else if (!onPost && !mv && u.post >= 0 && u.org > 50 && !adj.length) note(g, u, "return_to_post", "move", u.post, orderMove(g, u, u.post));
    return;
  }
  if (tgt !== undefined && tgt !== u.idx && (!adj.length || u.wait >= 3)) goTo(g, u, tgt, "go_to_objective");
}

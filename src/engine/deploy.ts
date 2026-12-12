// 전투 밖 도우미: 편성(aiPick, buildRoster), 배치 구역, 자동 배치. 적·시야·난수를 읽지 않는다. 데모 [Demo:359–444].
import { NATIONS } from "./data/nations";
import { dist, ix } from "./hex";
import { clamp } from "./num";
import type { EngineMap, NationId, Side, UnitItem } from "./types";

export type Picks = Record<string, number>;
export type RosterEntry = { item: UnitItem; name: string; grp: string };

export function aiPick(nation: NationId, credits: number): Picks {
  const N = NATIONS[nation], picks: Picks = {}; let left = credits;
  for (let pass = 0; pass < 2; pass++) for (const id of N.ai) { const it = N.items.find((x) => x.id === id)!, have = picks[id] || 0, cap = pass === 0 ? Math.min(N.ai.filter((x) => x === id).length, it.max) : it.max; if (have < cap && it.cost <= left) { picks[id] = have + 1; left -= it.cost; } }
  return picks;
}

// 데모 addForce: 편제표 항목 순서대로, 본부 하나를 늘 넣는다. 연대 하나는 대대 셋이다.
export function buildRoster(nation: NationId, picks: Picks): RosterEntry[] {
  const N = NATIONS[nation], out: RosterEntry[] = []; picks = { hq: 1, ...picks };
  for (const it of N.items) {
    const k = picks[it.id] || 0;
    for (let i = 0; i < k; i++) for (let j = 0; j < it.cnt; j++) {
      let name = it.un, grp = "";
      if (it.id === "reg") { name = `${N.regs[i]} ${j + 1}대대`; grp = N.regs[i]; } else if (it.id === "hq") name = `${N.div} 본부`; else if (it.max > 1) name = `${it.un} ${i + 1}`;
      out.push({ item: it, name, grp });
    }
  }
  return out;
}

export function zone(m: EngineMap, side: Side): [number, number] { return side === "attacker" ? [0, 3] : [7, m.rows - 1]; }

export function passable(m: EngineMap, t: UnitItem, i: number) { const tr = m.terA[i]; if (tr === 4) return false; if (tr === 3) return !!m.rdA[i] || t.mv === "foot"; if (t.mv !== "foot" && tr === 2 && !m.rdA[i]) return false; return true; }

export function canPlace(m: EngineMap, side: Side, t: UnitItem, i: number, occ: ArrayLike<number>) { const z = zone(m, side), r = (i / m.cols) | 0; return r >= z[0] && r <= z[1] && !occ[i] && m.terA[i] < 3 && passable(m, t, i); }

type Slot = { t: UnitItem; idx: number };

// 데모 autoDeploy: 방어는 목표와 고지를 점령하고 포병을 후방에, 공격은 목표 축선 북쪽에 전개. 칸 번호(-1은 자리 없음)를 낸다.
export function autoDeploy(m: EngineMap, side: Side, items: UnitItem[]): number[] {
  const z = zone(m, side), us: Slot[] = items.map((t) => ({ t, idx: -1 })), occ = new Uint8Array(m.n);
  const canPut = (u: Slot, j: number) => canPlace(m, side, u.t, j, occ);
  const nearestValid = (u: Slot, i: number) => {
    i = clamp(i, 0, m.n - 1); let best = -1, bd = 1e9;
    for (let j = 0; j < m.n; j++) { if (!canPut(u, j)) continue; const d = dist(m, i, j) + (m.terA[j] === 2 && u.t.t !== "inf" && u.t.t !== "rec" ? 0.5 : 0); if (d < bd) { bd = d; best = j; } }
    return best;
  };
  const objs = m.objs.map((o, i) => ({ i, idx: m.objIdx[i], ...o })).sort((a, b) => b.vp - a.vp);
  const put = (u: Slot, i: number) => { const j = nearestValid(u, i); if (j >= 0) { u.idx = j; occ[j] = 1; } };
  const by = (t: string) => us.filter((u) => u.t.t === t);
  const cq = Math.round(objs.reduce((s, o) => s + o.q * o.vp, 0) / objs.reduce((s, o) => s + o.vp, 0)), top = objs[0];
  const roadNear = (q: number, r: number, rad: number) => { let b = -1, bd = 1e9; for (let j = 0; j < m.n; j++) if (m.rdA[j] && m.terA[j] < 3) { const rr = (j / m.cols) | 0; if (rr < z[0] || rr > z[1]) continue; const d = dist(m, ix(m, q, r), j); if (d < bd) { bd = d; b = j; } } return bd <= rad ? b : ix(m, q, r); };
  if (side === "defender") {
    const infs = by("inf").concat(by("eng")); let k = 0;
    for (const o of objs) if (k < infs.length && o.r >= z[0]) put(infs[k++], o.idx);
    for (const o of objs) {
      if (k >= infs.length || o.vp < 3) continue; let b = -1, be = -1e9;
      for (let j = 0; j < m.n; j++) { const d = dist(m, o.idx, j), r = (j / m.cols) | 0; if (d >= 2 && d <= 3 && r < o.r && r >= z[0] && !occ[j] && m.terA[j] < 3 && m.elA[j] > be) { be = m.elA[j]; b = j; } }
      if (b >= 0) put(infs[k++], b);
    }
    const rest = infs.length - k, bands = Math.max(1, rest - (rest > 3 ? 1 : 0));
    for (let bnd = 0; bnd < bands && k < infs.length; bnd++) {
      const c = Math.round((bnd + 0.5) * m.cols / bands); let b = -1, bs = -1e9;
      for (let r = z[0]; r <= z[0] + 5; r++) for (let q = Math.max(0, c - 4); q <= Math.min(m.cols - 1, c + 4); q++) {
        const j = r * m.cols + q; if (occ[j] || m.terA[j] >= 3) continue;
        let s = m.elA[j] + (m.terA[j] ? 30 : 0); for (const nb of m.nb[j]) if (m.rdA[nb]) { s += 90; break; }
        for (const u of us) if (u.idx >= 0 && dist(m, u.idx, j) < 3) s -= 200;
        if (s > bs) { bs = s; b = j; }
      }
      if (b >= 0) put(infs[k++], b);
    }
    while (k < infs.length) put(infs[k++], ix(m, top.q + (k % 2 ? 2 : -2), top.r + 3));
    by("art").forEach((u, i) => put(u, roadNear(cq + (i - (by("art").length - 1) / 2) * 5, Math.min(z[1] - 1, top.r + 8), 4)));
    by("mor").forEach((u, i) => put(u, ix(m, objs[i % objs.length].q + 1, objs[i % objs.length].r + 2)));
    by("hq").forEach((u) => put(u, roadNear(cq, Math.min(z[1], top.r + 11), 5)));
    by("rec").forEach((u, i) => { const c = Math.round((i + 0.5) * m.cols / by("rec").length); let b = ix(m, c, z[0]), be = -1e9; for (let q = Math.max(0, c - 6); q <= Math.min(m.cols - 1, c + 6); q++) for (let r = z[0]; r <= z[0] + 1; r++) { const j = r * m.cols + q; if (!occ[j] && m.terA[j] < 3 && m.elA[j] > be) { be = m.elA[j]; b = j; } } put(u, b); });
    by("arm").forEach((u, i) => put(u, roadNear(top.q, top.r + 2 + i, 6)));
    by("at").forEach((u, i) => put(u, roadNear(objs[i % objs.length].q, objs[i % objs.length].r - 1, 5)));
  } else {
    const man = by("inf").concat(by("eng")), cnt = objs.map(() => 0);
    man.forEach((u, i) => { let bo = 0, bs = -1e9; objs.forEach((o, j) => { const s = o.vp * 3 - cnt[j] * 2.6 - (i % objs.length === j ? 0 : 0.3); if (s > bs) { bs = s; bo = j; } }); const o = objs[bo], kk = cnt[bo]++; put(u, ix(m, o.q + ((kk % 2 ? 1 : -1) * Math.ceil(kk / 2) * 2), z[1] - (kk > 3 ? 1 : 0))); });
    by("rec").forEach((u, i) => put(u, ix(m, objs[i % objs.length].q + 1, z[1])));
    by("arm").forEach((u, i) => put(u, roadNear(top.q, z[1] - i, 30)));
    by("at").forEach((u, i) => put(u, ix(m, cq + i * 3 - 2, z[1] - 1)));
    by("mor").forEach((u, i) => put(u, ix(m, objs[i % objs.length].q - 1, z[1] - 1)));
    by("art").forEach((u, i) => put(u, roadNear(cq + (i - (by("art").length - 1) / 2) * 6, z[0] + 1, 5)));
    by("hq").forEach((u) => put(u, roadNear(cq, z[0], 8)));
  }
  return us.map((u) => u.idx);
}

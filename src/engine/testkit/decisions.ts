// 결정 패치: 데모와 다르게 하기로 한 규칙을 오라클(데모 HTML)에 같은 변경으로 건다.
// 이식 엔진은 이 패치를 모두 건 데모와 매 분 값이 같아야 한다. 목록이 곧 "다른 점은 결정으로 설명된다"의 기록이다.
import type { Patch } from "./demo";

export const DECISIONS: Patch[] = [
  // D3·C4: 부대별 잃은 인원 누계(와해 가산 포함). 진영 손실과 같은 식·같은 순간에 더한다. 관측 전용이라 동작은 그대로다.
  {
    id: "D3-hurt",
    decision: "D3",
    find: "g.sides[u.side].lost += u.t.men * loss / 100; return u.t.men * loss / 100; }",
    replace: "g.sides[u.side].lost += u.t.men * loss / 100; u.lost = (u.lost || 0) + u.t.men * loss / 100; return u.t.men * loss / 100; }",
  },
  {
    id: "D3-kill",
    decision: "D3",
    find: "g.sides[u.side].lost += u.t.men * Math.max(0, u.str) / 100 * 0.5;",
    replace: "const x = u.t.men * Math.max(0, u.str) / 100 * 0.5; g.sides[u.side].lost += x; u.lost = (u.lost || 0) + x;",
  },
  // D1: 포착이 끊긴 접촉은 mem에서 빼서 잔상(칸·시각)으로 옮긴다. 잔상은 90분과 그 칸의 재관측으로만 지운다.
  // 보지 못한 와해·재포착으로는 지우지 않는다. 내장 AI의 무관측 사격과 정찰대 목표는 잔상을 읽는다. mem은 연속 포착만 남으므로 U1을 함께 낳는다.
  { id: "D1-init", decision: "D1", find: "g.mem = { B: new Map(), R: new Map() };", replace: "g.mem = { B: new Map(), R: new Map() }; g.ghosts = { B: [], R: [] };" },
  {
    id: "D1-vision",
    decision: "D1",
    find: "for (const [id, gm] of mem) { if (seen.has(id)) continue; const e = g.byId[id]; if (!e.alive || g.t - gm.t > 90 || vis[gm.idx]) mem.delete(id); }",
    replace: "for (const [id, gm] of mem) { if (seen.has(id)) continue; g.ghosts[S].push({ idx: gm.idx, t: gm.t }); mem.delete(id); } g.ghosts[S] = g.ghosts[S].filter(x => g.t - x.t <= 90 && !vis[x.idx]);",
  },
  {
    id: "D1-fire",
    decision: "D1",
    find: "const gh = [...g.mem[S].entries()].filter(([id, x]) => !g.seen[S].has(+id) && !WG.fireCheck(g, u, x.idx)); if (gh.length) WG.orderFire(g, u, gh[(g.rng() * gh.length) | 0][1].idx);",
    replace: "const gh = g.ghosts[S].filter(x => !WG.fireCheck(g, u, x.idx)); if (gh.length) WG.orderFire(g, u, gh[(g.rng() * gh.length) | 0].idx);",
  },
  {
    id: "D1-patrol",
    decision: "D1",
    find: "const gh = [...g.mem[S].entries()].filter(([id, x]) => !g.seen[S].has(+id) && dist(m, u.idx, x.idx) <= 8 && x.idx !== u.idx); if (gh.length) tg = gh[0][1].idx;",
    replace: "const gh = g.ghosts[S].filter(x => dist(m, u.idx, x.idx) <= 8 && x.idx !== u.idx); if (gh.length) tg = gh[0].idx;",
  },
  // U1: 식별 수준은 연속 포착 동안만 잇는다(직전 분에 포착 중이던 접촉만). D1과 함께면 mem이 이미 연속 포착뿐이라 이식 엔진에는 따로 둔 줄이 없다.
  { id: "U1", decision: "U1", find: "if (pm && pm.idx === e.idx && pm.lv > lv) lv = pm.lv;", replace: "if (pm && g.seen[S].has(e.id) && pm.idx === e.idx && pm.lv > lv) lv = pm.lv;" },
  // D2: 공격의 추격과 접수는 진영 지식만. 대상의 실제 위치·생사는 붙어 있을 때만 읽고 그 밖에는 toward로 간다.
  // 사람·외부 AI의 명령은 aim이 toward를 고치고, 내장 AI의 명령(인자 toward 없이 부른 것)은 분마다 자기 진영 seen으로 고친다.
  {
    id: "D2-aim",
    decision: "D2",
    find: "WG.orderStop = function (g, u) {",
    replace: "function loseTarget(g, u) { const to = u.order.toward; u.order = null; u.path = []; WG.orderMove(g, u, to); } WG.aim = function (g, u, toward) { const o = u.order; if (!u.alive || !o || o.k !== 'attack') return false; if (toward === null) { loseTarget(g, u); return true; } if (o.toward === toward) return false; o.toward = toward; return true; }; WG.orderStop = function (g, u) {",
  },
  {
    id: "D2-plan",
    decision: "D2",
    find: "function planAttack(g, u, e) { if (dist(g.map, startOf(u), e.idx) <= 1) { u.path = []; return true; } const r = pathTo(g, u, e.idx, true);",
    replace: "function planAttack(g, u, to) { if (dist(g.map, startOf(u), to) <= 1) { u.path = []; return true; } const r = pathTo(g, u, to, true);",
  },
  {
    id: "D2-order",
    decision: "D2",
    find: "WG.orderAttack = function (g, u, e) { if (!u.alive || !e.alive || !WG.canAssault(u) || u.side === e.side) return false; u.order = { k: 'attack', tid: e.id, since: g.t }; if (!planAttack(g, u, e)) {",
    replace: "WG.orderAttack = function (g, u, e, toward) { const ai = toward === undefined; if (ai) toward = e.idx; if (!u.alive || !WG.canAssault(u) || u.side === e.side) return false; u.order = { k: 'attack', tid: e.id, since: g.t, toward, ai }; if (!planAttack(g, u, toward)) {",
  },
  {
    id: "D2-chase",
    decision: "D2",
    find: "      if (!e.alive) { u.order = null; u.path = []; continue; }\n      const d = dist(m, u.idx, e.idx);\n      if (d > 1 && !g.seen[u.side].has(e.id)) { u.order = null; u.path = []; logit(g, u.side, `${J(u.name, '은', '는')} 표적을 놓쳐 공격을 멈췄다.`, u.idx, 'sys'); continue; }",
    replace: "      if (o.ai) { if (!g.seen[u.side].has(e.id)) { loseTarget(g, u); continue; } o.toward = g.mem[u.side].get(e.id).idx; }\n      const d = e.alive ? dist(m, u.idx, e.idx) : 99;",
  },
  { id: "D2-replan", decision: "D2", find: "if (!planAttack(g, u, e)) u.order = null;", replace: "if (!planAttack(g, u, o.toward)) u.order = null;" },
  // D2b·U3: 후퇴 칸 점수는 진영이 포착 중인 적의 관측한 칸만 쓴다(같은 분의 다른 후퇴로 옮겨 간 실제 칸이 아니다). 적이 실제로 있는 칸은 그대로 막힌다.
  {
    id: "D2b-known",
    decision: "D2b",
    find: "const m = g.map, en = g.units.filter(e => e.alive && e.side !== d.side && e.idx >= 0); let best = -1, bs = -1e9;",
    replace: "const m = g.map, en = g.units.filter(e => e.alive && e.side !== d.side && e.idx >= 0), kn = [...g.mem[d.side]].filter(([id]) => g.seen[d.side].has(id)).map(([, x]) => x); let best = -1, bs = -1e9;",
  },
  {
    id: "D2b-score",
    decision: "D2b",
    find: "for (const e of en) { const dd = dist(m, j, e.idx); if (dd === 0) { bad = true; break; } if (dd < md) md = dd; if (dd === 1) adj++; }",
    replace: "for (const e of en) if (e.idx === j) { bad = true; break; } for (const x of kn) { const dd = dist(m, j, x.idx); if (dd < md) md = dd; if (dd === 1) adj++; }",
  },
];

// 결정 하나만 건 패치 묶음(결정별 첫 차이 표).
export const decisionOnly = (d: string) => DECISIONS.filter((p) => p.decision === d);

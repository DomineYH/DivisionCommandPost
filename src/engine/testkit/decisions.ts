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
  // C3: 진영 지식은 마지막으로 관측한 칸·수준이다(같은 순간 자료). 경로의 막힌 칸, 관측 사격 판정, 자동 사격 대상, 내장 AI의 적 목록은
  // 접촉의 실제 칸·생사가 아니라 mem의 칸을 읽는다. 같은 분의 교전으로 옮겨 간(또는 와해된) 적의 실제 자리가 새지 않는다.
  {
    id: "C3-path",
    decision: "C3",
    find: "for (const e of g.units) if (e.alive && e.side !== S && e.idx >= 0 && g.seen[S].has(e.id)) { blocked.add(e.idx); for (const nb of m.nb[e.idx]) near.add(nb); }",
    replace: "for (const [id, x] of g.mem[S]) if (g.seen[S].has(id)) { blocked.add(x.idx); for (const nb of m.nb[x.idx]) near.add(nb); }",
  },
  {
    id: "C3-observed",
    decision: "C3",
    find: "for (const e of g.units) if (e.alive && e.side !== S && e.idx === idx && g.seen[S].has(e.id)) return true;",
    replace: "for (const [id, x] of g.mem[S]) if (x.idx === idx && g.seen[S].has(id)) return true;",
  },
  {
    id: "C3-target",
    decision: "C3",
    find: "if (!e.alive || e.side === S || e.idx < 0 || !g.seen[S].has(e.id) || WG.fireCheck(g, u, e.idx)) continue;",
    replace: "if (e.side === S || !g.seen[S].has(e.id)) continue; const at = g.mem[S].get(e.id).idx; if (WG.fireCheck(g, u, at)) continue;",
  },
  { id: "C3-target-adj", decision: "C3", find: "o.idx >= 0 && dist(m, o.idx, e.idx) === 1) { adj = true; break; }", replace: "o.idx >= 0 && dist(m, o.idx, at) === 1) { adj = true; break; }" },
  {
    id: "C3-target-best",
    decision: "C3",
    find: "if (m.objIdx.includes(e.idx)) s *= 1.5; if (s > bs) { bs = s; best = e; }",
    replace: "if (m.objIdx.includes(at)) s *= 1.5; if (s > bs) { bs = s; best = at; }",
  },
  { id: "C3-target-ret", decision: "C3", find: "return best && (u.ammo >= reserve || bs >= 1.5) ? best : null;", replace: "return best !== null && (u.ammo >= reserve || bs >= 1.5) ? best : null;" },
  { id: "C3-target-fire", decision: "C3", find: "const e = pickTarget(g, u, 3); if (e) WG.orderFire(g, u, e.idx);", replace: "const at = pickTarget(g, u, 3); if (at !== null) WG.orderFire(g, u, at);" },
  {
    id: "C3-known",
    decision: "C3",
    find: "function knownEnemies(g, S) { const out = []; for (const e of own(g, foe(S))) if (g.seen[S].has(e.id)) out.push(e); return out; }",
    replace: "function knownEnemies(g, S) { const out = []; for (const e of g.units) if (e.side !== S && g.seen[S].has(e.id)) out.push({ id: e.id, idx: g.mem[S].get(e.id).idx }); return out; }",
  },
  // C2: 미식별 접촉은 접촉 수준이 허용하는 값(칸)만 판단에 쓴다. 자동 사격 점수에서 병과·진지·이동 여부는 식별된 접촉에만 넣는다.
  // (식별된 접촉의 점수는 데모 그대로: × 1을 뺀 것만 다르고 값은 같다.)
  {
    id: "C2-target",
    decision: "C2",
    find: "let s = (e.t.t === 'art' ? 1.3 : e.t.arm ? 0.5 : 1) * (g.seen[S].get(e.id) === 2 ? 1 : 0.7) * (1 - 0.1 * Math.floor(e.ent)) * (moving(e) ? 0.7 : 1), adj = false;",
    replace: "let s = g.seen[S].get(e.id) === 2 ? (e.t.t === 'art' ? 1.3 : e.t.arm ? 0.5 : 1) * (1 - 0.1 * Math.floor(e.ent)) * (moving(e) ? 0.7 : 1) : 0.7, adj = false;",
  },
  // O1(·O2): 장부 항목은 관측 순간의 사본이고, 내장 AI는 식별 수준이 허락하는 값(병과·대략 병력·진지 여부·이동 여부)만 판단에 쓴다.
  // 자동 사격 점수와 붙은 적의 판정(철수·대전차 공격·인접 공격)이 실제 부대 대신 사본을 읽는다. 원본 문장에 걸리게 C2와 따로 쓴다.
  {
    id: "O1-snap-spot",
    decision: "O1",
    find: "function spotNow(g, S, e) { if (!g.seen[S].has(e.id)) { g.seen[S].set(e.id, 2); g.mem[S].set(e.id, { idx: e.idx, t: g.t, lv: 2 });",
    replace: "function snap(g, e, lv) { return lv === 2 ? { idx: e.idx, t: g.t, lv, br: e.t.t, ap: Math.max(50, Math.round(WG.men(e) / 100) * 100), en: e.ent >= 2, mv: moving(e) } : { idx: e.idx, t: g.t, lv }; }\n  function spotNow(g, S, e) { if (!g.seen[S].has(e.id)) { g.seen[S].set(e.id, 2); g.mem[S].set(e.id, snap(g, e, 2));",
  },
  { id: "O1-snap-vision", decision: "O1", find: "mem.set(e.id, { idx: e.idx, t: g.t, lv }); }", replace: "mem.set(e.id, snap(g, e, lv)); }" },
  { id: "O1-pick-br", decision: "O1", find: "(e.t.t === 'art' ? 1.3 : e.t.arm ? 0.5 : 1)", replace: "(g.mem[S].get(e.id).br === 'art' ? 1.3 : g.mem[S].get(e.id).br === 'arm' ? 0.5 : 1)" },
  { id: "O1-pick-ent", decision: "O1", find: "(1 - 0.1 * Math.floor(e.ent))", replace: "(1 - 0.1 * (g.mem[S].get(e.id).en ? 2 : 0))" },
  { id: "O1-pick-mv", decision: "O1", find: "(moving(e) ? 0.7 : 1)", replace: "(g.mem[S].get(e.id).mv ? 0.7 : 1)" },
  {
    id: "O1-seen",
    decision: "O1",
    find: "  function goTo(g, u, tgt) {",
    replace: "  function seenAs(g, S, e) { const c = g.mem[S].get(e.id), t = g.sides[S === 'B' ? 'R' : 'B'].N.items.find(x => x.t === c.br); return { t, idx: c.idx, str: Math.min(100, c.ap / t.men * 100), org: 100, ent: c.en ? 2 : 0 }; }\n  function goTo(g, u, tgt) {",
  },
  { id: "O1-break", decision: "O1", find: "WG.estimate(g, u, e).r < thr * 0.5", replace: "WG.estimate(g, u, seenAs(g, S, e)).r < thr * 0.5" },
  { id: "O1-armor", decision: "O1", find: "WG.estimate(g, u, ar).r >= 1.1", replace: "WG.estimate(g, u, seenAs(g, S, ar)).r >= 1.1" },
  { id: "O1-adjacent", decision: "O1", find: "const r = WG.estimate(g, u, e).r * (m.objIdx", replace: "const r = WG.estimate(g, u, seenAs(g, S, e)).r * (m.objIdx" },
  // R2-F2: 내장 AI의 goTo는 목표 칸의 적을 실제 위치·생사 대신 장부로 찾는다. D1과 함께면(장부 = 연속 포착, 분 첫머리 관측 직후) 값이 같다.
  // 원본 데모에 이것만 걸면 옛 장부 항목 때문에 갈라진다(결정별 첫 차이 표: dabu 106분, baek 75분).
  {
    id: "R2F2-goTo",
    decision: "R2F2",
    find: "for (const e of g.units) if (e.alive && e.side !== u.side && e.idx === tgt && g.seen[u.side].has(e.id)) {",
    replace: "for (const e of g.units) if (g.mem[u.side].has(e.id) && g.mem[u.side].get(e.id).idx === tgt) {",
  },
];

// 결정 하나만 건 패치 묶음(결정별 첫 차이 표).
export const decisionOnly = (d: string) => DECISIONS.filter((p) => p.decision === d);

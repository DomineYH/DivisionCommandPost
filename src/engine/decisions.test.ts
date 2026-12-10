// 결정 반영(지시서 ②)의 독립 기대값: 오라클 대조와 별개로 결정의 문장을 직접 단언한다.
// 패치와 이식에 같은 잘못을 넣으면 대조는 통과하지만 이 단언은 실패한다.
import { expect, test } from "vitest";
import { createBattle, type Battle, type EngineOrder } from "./battle";
import { MAPS } from "./data/maps";
import { dist } from "./hex";
import { portSetup } from "./testkit/demo";
import type { AiOrder, Commander, Side, State } from "./types";

const COLS = 44;
const hex = (q: number, r: number) => r * COLS + q;
type Put = [side: Side, item: string, q: number, r: number];

// 백마고지(44×30)의 작은 판. 날씨는 늘 맑음, 진지는 0으로 고쳐 관측 거리를 고정한다:
// 24열에서 보병은 2칸까지 식별, 3칸은 미식별, 4칸부터 못 본다. 수색대는 6칸까지 식별.
function mini(units: Put[], commanders: Record<Side, Commander> = { attacker: "manual", defender: "manual" }): Battle {
  const b = createBattle({
    map: "baek", seed: 1,
    sides: { attacker: { nation: "rok", commander: commanders.attacker }, defender: { nation: "kpa", commander: commanders.defender } },
    units: units.map(([side, item, q, r], i) => ({ id: `u${i + 1}`, side, item, name: `u${i + 1}`, grp: "", idx: hex(q, r) })),
  });
  edit(b, (s) => { s.weather = s.weather.map((w) => ({ ...w, k: "clear" })); s.wx = s.weather[0]; for (const u of s.units) u.ent = 0; });
  return b;
}
function edit(b: Battle, f: (s: State) => void) { const s = b.save(); f(s); b.restore(s); }
function put(s: State, n: number, q: number, r: number) { const u = s.units[n - 1]; Object.assign(u, { idx: hex(q, r), q, r }); }
const steps = (b: Battle, n: number) => { for (let i = 0; i < n; i++) b.step(); };
// 양쪽 모두 판이 끝나지 않게 먼 구석에 보병 하나씩 둔다.
const KEEP: Put[] = [["attacker", "reg", 2, 2], ["defender", "reg", 40, 28]];

test("D3: 부대별 lost는 깎인 병력만큼, 와해되면 남은 인원의 절반을 더한다. 진영 손실과 합이 같고 분마다 늘어난 만큼이 그 분의 손실이다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 12], ...KEEP]); // u1·u2가 붙어 있어 분마다 접촉 교전
  edit(b, (s) => { s.units[1].str = 13; });
  const men = b.save().units[1].t.men;
  let prev = 0, killedAt = -1;
  for (let m = 1; m <= 120 && killedAt < 0; m++) {
    b.step();
    const s = b.save(), e = s.units[1];
    if (e.lost > prev) expect(e.hitAt === s.t || !e.alive).toBe(true); // 늘어난 분 = 맞은 분(또는 와해된 분)
    if (!e.alive) killedAt = m;
    prev = e.lost;
  }
  const s = b.save(), e = s.units[1], o = s.units[0];
  expect(killedAt).toBeGreaterThan(0);
  expect(e.lost).toBeCloseTo((men * (13 - e.str)) / 100 + (men * e.str) / 100 * 0.5, 9);
  expect(o.lost).toBeCloseTo((o.t.men * (100 - o.str)) / 100, 9);
  for (const side of ["attacker", "defender"] as const)
    expect(s.units.filter((u) => u.side === side).reduce((a, u) => a + u.lost, 0)).toBeCloseTo(s.sides[side].lost, 9);
});

// 진영 지식(잔상): Ghost 목록이 엔진 상태에 없으면 빈 목록으로 읽는다(지시서 ① 엔진의 빨강 기록용).
const ghostsOf = (s: State, side: Side) => (s as State & { ghosts?: Record<Side, { idx: number; t: number }[]> }).ghosts?.[side] ?? [];

test("D1: 포착이 끊긴 적은 마지막으로 본 칸·시각의 잔상이 되고, 보지 못한 와해나 다른 칸의 재포착으로는 지워지지 않는다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ...KEEP]);
  b.step();
  expect([...b.save().seen.attacker]).toEqual([[2, 2]]);
  edit(b, (s) => put(s, 1, 24, 20)); // 관측자가 물러난다: 적도 그 칸도 안 보인다
  b.step();
  let s = b.save();
  expect(s.seen.attacker.has(2)).toBe(false);
  expect(ghostsOf(s, "attacker")).toEqual([{ idx: hex(24, 11), t: 1 }]);
  edit(b, (x) => { x.units[1].alive = false; }); // 보지 못한 곳에서 와해
  steps(b, 3);
  expect(ghostsOf(b.save(), "attacker")).toEqual([{ idx: hex(24, 11), t: 1 }]);
  edit(b, (x) => { x.units[1].alive = true; put(x, 2, 24, 18); }); // 다른 칸에서 다시 보인다
  b.step();
  s = b.save();
  expect(s.seen.attacker.get(2)).toBe(2);
  expect(ghostsOf(s, "attacker")).toEqual([{ idx: hex(24, 11), t: 1 }]);
});

test("D1: 잔상은 90분이 지나거나 그 칸이 다시 시야에 들어올 때만 지운다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ...KEEP]);
  b.step();
  edit(b, (s) => { put(s, 1, 24, 20); put(s, 2, 30, 26); });
  steps(b, 90); // t = 91: 마지막으로 본 지 90분
  expect(ghostsOf(b.save(), "attacker")).toEqual([{ idx: hex(24, 11), t: 1 }]);
  b.step();
  expect(ghostsOf(b.save(), "attacker")).toEqual([]);

  const c = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ...KEEP]);
  c.step();
  edit(c, (s) => { put(s, 1, 24, 20); put(s, 2, 30, 26); });
  steps(c, 5);
  expect(ghostsOf(c.save(), "attacker")).toHaveLength(1);
  edit(c, (s) => put(s, 1, 24, 13)); // 그 칸이 다시 보인다(적은 거기 없다)
  c.step();
  const s = c.save();
  expect(s.vis.attacker[hex(24, 11)]).toBe(1);
  expect(ghostsOf(s, "attacker")).toEqual([]);
});

test("D1: 내장 AI의 정찰대는 보지 못한 와해 뒤에도 잔상 칸으로 간다", () => {
  // u1 수색대(내장 AI)는 7칸 떨어진 적 칸을 못 본다. u2 보병이 그 적을 보고 물러난다.
  const b = mini([["attacker", "rec", 24, 13], ["attacker", "reg", 24, 8], ["defender", "reg", 24, 6], ...KEEP], { attacker: "builtin", defender: "manual" });
  b.step();
  expect(b.save().seen.attacker.has(3)).toBe(true);
  expect(b.save().vis.attacker[hex(24, 6)]).toBe(1);
  edit(b, (s) => { put(s, 2, 2, 4); s.units[2].alive = false; });
  steps(b, 8); // u1은 (분 + 1) % 10 === 0인 9분에 판단한다
  const patrol = b.takeAiOrders().find((o) => o.n === 1 && o.kind === "patrol");
  expect(patrol?.to).toBe(hex(24, 6));
});

test("U1: 식별 수준은 연속 포착 동안만 잇고, 끊겼다가 같은 칸에서 다시 보이면 새 접촉의 수준이다", () => {
  const b = mini([["attacker", "reg", 24, 12], ["defender", "reg", 24, 10], ...KEEP]);
  b.step();
  expect(b.save().seen.attacker.get(2)).toBe(2); // 2칸: 식별
  edit(b, (s) => put(s, 1, 24, 13));
  b.step();
  expect(b.save().seen.attacker.get(2)).toBe(2); // 3칸이지만 연속 포착이라 식별을 잇는다
  edit(b, (s) => put(s, 1, 24, 20));
  b.step();
  expect(b.save().seen.attacker.has(2)).toBe(false);
  edit(b, (s) => put(s, 1, 24, 13));
  b.step();
  expect(b.save().seen.attacker.get(2)).toBe(1); // 같은 칸, 같은 거리지만 새 접촉: 미식별
});

// 지시서 ① 엔진에 aim이 없을 때도 빨강이 "함수 없음"으로 보이게 한다.
const aim = (b: Battle, id: string, toward: number | null) => (b as Battle & { aim: (id: string, t: number | null) => boolean }).aim(id, toward);
const attack = (target: string, toward: number) => ({ kind: "attack", target, toward }) as EngineOrder;
const near = (a: number, b: number) => dist(MAPS.baek, a, b) <= 1;

test("D2: 공격 명령은 대상의 실제 위치·생사를 보지 않고 toward로 간다. 놓친 대상을 그만두지 않고 toward 옆에서 기다린다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ...KEEP]);
  b.step();
  edit(b, (s) => put(s, 2, 40, 5)); // 장부에는 (24,11)의 접촉, 실제로는 멀리 물러났다
  expect(b.apply("attacker", "u1", attack("u2", hex(24, 11)))).toBeNull();
  steps(b, 20); // 한 칸에 13분 남짓
  const o = b.save().units[0];
  expect(o.order).toMatchObject({ k: "attack", tid: 2, toward: hex(24, 11) });
  expect(near(o.idx, hex(24, 11))).toBe(true);
});

test("D2: 접수는 자기 부대·병과·경로만 본다. 보지 못한 곳에서 와해된 대상도 받는다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ["attacker", "m2", 22, 16], ...KEEP]);
  b.step();
  edit(b, (s) => { put(s, 2, 40, 5); s.units[1].alive = false; });
  expect(b.check("attacker", "u1", attack("u2", hex(24, 11)))).toBeNull();
  expect(b.check("attacker", "u3", attack("u2", hex(24, 11)))).toBe("cannot_attack"); // 포병은 돌격하지 않는다
  expect(b.check("attacker", "u1", attack("u4", hex(24, 11)))).toBe("cannot_attack"); // 같은 편
});

test("D2: aim은 toward를 새 장부 칸으로 바꾸고(바뀌었을 때만 true), null이면 마지막 toward까지 가는 이동이 된다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 11], ...KEEP]);
  b.step();
  expect(b.apply("attacker", "u1", attack("u2", hex(24, 11)))).toBeNull();
  expect(aim(b, "u1", hex(24, 9))).toBe(true);
  expect(aim(b, "u1", hex(24, 9))).toBe(false);
  expect(b.save().units[0].order).toMatchObject({ k: "attack", toward: hex(24, 9) });
  expect(aim(b, "u1", null)).toBe(true);
  expect(b.save().units[0].order).toEqual({ k: "move", dest: hex(24, 9) });
  expect(aim(b, "u1", hex(24, 8))).toBe(false); // 공격 명령이 아니면 바꾸지 않는다
});

test("D2: 내장 AI의 공격은 분마다 자기 진영 seen으로 toward를 고치고, 놓치면 마지막으로 본 칸까지 가는 이동이 된다", () => {
  const b = mini([["attacker", "reg", 24, 13], ["defender", "reg", 24, 12], ...KEEP], { attacker: "builtin", defender: "manual" });
  edit(b, (s) => { s.units[1].str = 40; });
  steps(b, 9); // u1은 9분에 판단한다: 붙은 약한 적을 공격
  const order = b.save().units[0].order;
  expect(order).toMatchObject({ k: "attack", tid: 2, toward: hex(24, 12), ai: true });
  edit(b, (s) => { put(s, 2, 40, 5); s.units[1].idUntil = -1; }); // 보이지 않는 곳으로 사라진다(접촉 뒤 3분 추적도 끝)
  b.step();
  expect(b.save().units[0].order).toEqual({ k: "move", dest: hex(24, 12) });
});

test("D2b·U3: 후퇴 방향은 진영이 아는 적으로만 정한다. 보이지 않는 적의 자리만 다른 두 판에서 같은 칸으로 물러난다", () => {
  const retreatTo = (hidden: [number, number]) => {
    // 안개(관측 1칸): 방어측 u2는 붙은 u1만 보고 2칸 뒤의 u3은 못 본다
    const b = mini([["attacker", "reg", 24, 10], ["defender", "reg", 24, 11], ["attacker", "reg", ...hidden], ...KEEP]);
    edit(b, (s) => { s.weather = s.weather.map((w) => ({ ...w, k: "fog" })); s.wx = s.weather[0]; s.units[1].org = 10; });
    b.step();
    expect(b.save().seen.defender.has(3)).toBe(false);
    expect(b.apply("attacker", "u1", attack("u2", hex(24, 11)))).toBeNull();
    b.step();
    const d = b.save().units[1];
    expect(d.retreatAt).toBe(2);
    return d.idx;
  };
  expect(retreatTo([24, 13])).toBe(retreatTo([2, 4]));
});

// ── C3: 시야 계산 → 교전 → 후퇴 순서에서 진영 지식은 마지막으로 관측한 칸·수준(같은 순간 자료)이다 ──
// 안개(관측 1칸)에서 공격측 u1이 u2를 친다. u4는 자동 사격 포병, u5는 수동 지정 포병, u6은 이동을 시험할 보병.
const C3_UNITS: Put[] = [
  ["attacker", "reg", 24, 10], ["defender", "reg", 24, 11], ["attacker", "reg", 2, 4], ["attacker", "m2", 24, 3], ["attacker", "m2", 30, 3], ["attacker", "reg", 21, 12], ...KEEP,
];
function c3World(org: number): Battle {
  const b = mini(C3_UNITS, { attacker: "external", defender: "manual" });
  b.setManual("u5", true);
  edit(b, (s) => { s.weather = s.weather.map((w) => ({ ...w, k: "fog" })); s.wx = s.weather[0]; s.units[1].org = org; s.units[3].cool = 2; });
  b.step();
  expect(b.apply("attacker", "u1", attack("u2", hex(24, 11)))).toBeNull();
  b.step(); // 2분: 돌격 → (사기가 낮으면) 후퇴 → 자동 사격 대상 선택
  return b;
}
// 공격측이 내린 판단만: 부대의 명령·경로·사격 임무(대상 칸·지연·관측 여부)와 진영 지식. 실제 피해(임무의 men·hit, 병력)는 결과라 뺀다.
function attackerView(b: Battle) {
  const s = b.save();
  return {
    seen: [...s.seen.attacker], mem: [...s.mem.attacker], ghosts: s.ghosts.attacker, vis: s.vis.attacker,
    units: s.units.filter((u) => u.side === "attacker").map((u) => ({
      n: u.n, idx: u.idx, nextIdx: u.nextIdx, path: u.path, order: u.order,
      mission: u.mission && { idx: u.mission.idx, delay: u.mission.delay, left: u.mission.left, started: u.mission.started, obs: u.mission.obs },
    })),
  };
}

test("C3 두 세계: 같은 분에 후퇴해 보이지 않는 칸으로 간 적과 버틴 적에게, 자동 사격은 둘 다 마지막으로 본 칸을 고른다", () => {
  const fled = c3World(10), held = c3World(60);
  const d = fled.save().units[1];
  expect(d.retreatAt).toBe(2);
  expect(d.idx).not.toBe(hex(24, 11));
  expect(held.save().units[1].idx).toBe(hex(24, 11));
  const m = (b: Battle) => attackerView(b).units.find((u) => u.n === 4)!.mission;
  expect(m(fled)).toEqual(m(held));
  expect(m(fled)?.idx).toBe(hex(24, 11));
});

test("C3 두 세계: 후퇴한 적이 간 보이지 않는 칸이나 생사만 다른 판에서, 같은 명령의 접수·경로·사격 지연이 재접촉 전까지 같다", () => {
  const s = c3World(10).save(), y = s.units[1].idx;
  expect(s.seen.attacker.get(2)).toBe(2); // 분 첫머리의 관측: (24,11)
  // 규칙상 재관측(붙었던 적을 3분 더 쫓는 idUntil, 교전 직후 10분 노출 firedAt)을 끈 판끼리 비교한다: 그 규칙이 켜지면 재접촉이다
  Object.assign(s.units[1], { idUntil: -1, firedAt: -99 });
  const worlds = [() => {}, (x: State) => put(x, 2, 24, 14), (x: State) => { x.units[1].alive = false; }].map((f) => {
    const b = mini(C3_UNITS, { attacker: "external", defender: "manual" });
    const t = structuredClone(s); f(t); b.restore(t);
    return b;
  });
  const probe = (b: Battle) => [
    b.check("attacker", "u5", { kind: "fire", to: y }), b.apply("attacker", "u5", { kind: "fire", to: y }),
    b.check("attacker", "u6", { kind: "move", to: hex(27, 12) }), b.apply("attacker", "u6", { kind: "move", to: hex(27, 12) }),
    attackerView(b),
  ];
  const first = worlds.map(probe);
  expect(first[1]).toEqual(first[0]);
  expect(first[2]).toEqual(first[0]);
  let compared = 0;
  for (let m = 0; m < 30; m++) {
    for (const b of worlds) b.step();
    const v = worlds.map(attackerView);
    if (v.some((x) => JSON.stringify(x.seen) !== JSON.stringify(v[0].seen))) break; // 재접촉: 여기부터는 실제로 본 것이 다르다
    expect(v[1]).toEqual(v[0]);
    expect(v[2]).toEqual(v[0]);
    compared++;
  }
  expect(compared).toBeGreaterThan(3);
});

test("C2 두 세계: 미식별 접촉 둘 가운데 하나의 병과만 다른 두 판에서 자동 사격 대상과 내장 AI의 명령·사유가 같다", () => {
  // u1·u2 보병이 3칸 앞의 u4·u5를 미식별로 본다. u3 포병(내장 AI, 자동 사격)이 둘 가운데 하나를 고른다.
  const world = (hidden: string) => {
    const b = mini([["attacker", "reg", 24, 13], ["attacker", "reg", 27, 13], ["attacker", "m2", 24, 16], ["defender", "reg", 24, 10], ["defender", hidden, 27, 10], ...KEEP], { attacker: "builtin", defender: "manual" });
    const log: unknown[] = [];
    for (let m = 1; m <= 8; m++) { b.step(); log.push(attackerView(b), b.takeAiOrders()); }
    return { b, log };
  };
  const inf = world("reg"), art = world("a76");
  for (const { b } of [inf, art]) expect([...b.save().seen.attacker]).toEqual([[4, 1], [5, 1]]);
  expect(art.log).toEqual(inf.log);
  expect(attackerView(inf.b).units.find((u) => u.n === 3)?.mission?.idx).toBe(hex(24, 10)); // 같은 점수면 편성 순서가 앞선 접촉
});

test("D5: 양 진영이 각자 지휘 방식을 고른다. 내장 AI는 builtin 진영의 수동 지정 아닌 부대만, 자동 사격은 수동이 아닌 진영의 수동 지정 아닌 포병만", () => {
  const run = (commanders: Record<Side, Commander>, manual: string[] = []) => {
    const b = createBattle(portSetup({ map: "dabu", attacker: "rok", defender: "kpa", seed: 12345, credits: 100, commanders, minutes: 0 }));
    for (const id of manual) b.setManual(id, true);
    const orders: AiOrder[] = [];
    for (let m = 0; m < 30; m++) { b.step(); orders.push(...b.takeAiOrders()); }
    const s = b.save(), side = (n: number) => s.units[n - 1].side;
    const auto = (x: Side) => s.units.filter((u) => u.side === x && u.t.rng).map((u) => u.auto);
    return { by: (x: Side) => orders.filter((o) => side(o.n) === x), units: orders.map((o) => o.n), auto, s };
  };
  const a = run({ attacker: "manual", defender: "builtin" });
  expect(a.by("attacker")).toEqual([]);
  expect(a.by("defender").length).toBeGreaterThan(0);
  expect(a.auto("attacker").every((x) => !x)).toBe(true);
  expect(a.auto("defender").every((x) => x)).toBe(true);

  const b = run({ attacker: "builtin", defender: "external" });
  expect(b.by("attacker").length).toBeGreaterThan(0);
  expect(b.by("defender")).toEqual([]); // 외부 AI 진영에서 내장 AI는 쉰다
  expect(b.auto("defender").every((x) => x)).toBe(true);

  const firstAtk = b.by("attacker")[0].n;
  const c = run({ attacker: "builtin", defender: "external" }, [`u${firstAtk}`, "u11"]);
  expect(c.units).not.toContain(firstAtk);
  expect(c.s.units[10].t.rng && c.s.units[10].auto).toBe(false); // 수동 지정 포병은 자동 사격을 끈다
});

// 엔진 → 가짜 서버 경계의 안개(검토 WO-wf24-rev-r3 F-1·F-2). 접촉·aim·교전 사건은 엔진 장부(관측 순간의 사본)만 쓰고,
// 손실은 그 분에 그 부대를 관측하던 진영에만 귀속한다(C3·C4·O2).
import { expect, test } from "vitest";
import type { BattleSync, CommandId, MatchId, Side, UnitId, UserId } from "@/api/types";
import { EngineSim } from "@/api/fake/engineSim";
import { FromTruth } from "@/api/fake/fromTruth";
import { seedDemoMatch } from "@/api/fake/seed";
import { FakeServer } from "@/api/fake/server";
import { ManualClock } from "@/api/fake/clock";
import { POINTS, RecordingSim, START } from "@/api/fake/testkit";
import type { State } from "@/engine";

const COLS = 44;
const at = (q: number, r: number) => r * COLS + q;
const hexOf = (i: number) => ({ q: i % COLS, r: Math.floor(i / COLS) });
type Put = [side: Side, item: string, q: number, r: number];

// 백마고지의 작은 판, 안개 날씨(보병 시야 1칸), 지연 0. edit로 엔진 상태를 고친다.
function world(units: Put[], edit: (s: State) => void) {
  const sim0 = new EngineSim({
    map: "baek", seed: 11,
    sides: { attacker: { nation: "rok", commander: "manual" }, defender: { nation: "kpa", commander: "manual" } },
    units: units.map(([side, item, q, r], i) => ({ id: `u${i + 1}`, side, item, name: `부대 ${i + 1}`, grp: "", idx: at(q, r) })),
  });
  change(sim0, (s) => {
    s.weather = s.weather.map((w) => ({ ...w, k: "fog" }));
    s.wx = s.weather[0];
    edit(s);
  });
  const filter = new FromTruth(sim0, POINTS), sim = new RecordingSim(filter);
  const clock = new ManualClock(START);
  const srv = new FakeServer({ clock, delaySec: 0 });
  const matchId = seedDemoMatch(srv, { id: "w" as MatchId, kind: "friendly", attacker: "a" as UserId, defender: "d" as UserId, sim });
  const atk = srv.clientFor("a" as UserId);
  const next = async () => {
    clock.advance(1000);
    return (await atk.sync(matchId)) as BattleSync;
  };
  return { sim0, filter, sim, matchId, atk, next };
}
function change(sim: EngineSim, f: (s: State) => void) {
  const p = sim.save();
  f(p.state);
  sim.restore(p);
}
const KEEP: Put[] = [["attacker", "reg", 2, 2], ["defender", "reg", 40, 28]]; // 판이 끝나지 않게 먼 구석에 하나씩

test("F-1: an enemy that retreats out of sight in the minute of the assault is shown, aimed at and reported where it was observed", async () => {
  // 공격 u1(24,10)·u3(22,10), 방어 u2(24,11) 진지 3·사기 10: 1분 돌격에 시야 밖 (25,11)로 물러난다
  const w = world([["attacker", "reg", 24, 10], ["defender", "reg", 24, 11], ["attacker", "reg", 22, 10], ...KEEP], (s) => {
    Object.assign(s.units[1], { org: 10, ent: 3 });
  });
  const first = (await w.atk.sync(w.matchId)) as BattleSync;
  const c = first.contacts[0];
  expect(c).toMatchObject({ hex: { q: 24, r: 11 }, entrenched: true });
  await w.atk.sync(w.matchId, {
    commands: ["u1", "u3"].map((u) => ({ id: `a-${u}` as CommandId, unitId: u as UnitId, type: "attack", target: c.contactId })),
  } as never);

  const b = await w.next();
  const s = w.sim0.save().state, u2 = s.units[1], mem = s.mem.attacker.get(2)!;
  // 헛돌지 않음: 그 분에 실제로 물러나 보이지 않는 칸에 있고, 장부는 관측 칸(24,11)·진지를 갖고 있다
  expect(u2.idx).not.toBe(at(24, 11));
  expect(b.visibleHexes).not.toContain(u2.idx);
  expect(mem).toMatchObject({ idx: at(24, 11), en: true });

  expect(b.contacts).toEqual([{ level: "identified", contactId: c.contactId, hex: { q: 24, r: 11 }, branch: mem.br, strengthApprox: mem.ap, entrenched: true, moving: mem.mv }]);
  expect(JSON.stringify(b)).not.toContain(JSON.stringify(hexOf(u2.idx)));
  expect(w.sim.truth().units[2].order).toMatchObject({ type: "attack", toward: { q: 24, r: 11 } }); // u3의 aim은 장부 칸
  expect(b.events.filter((e) => e.kind === "engagement")).toEqual([expect.objectContaining({ at: 1, hex: { q: 24, r: 11 }, unitId: "u1" })]);
});

// C4 799+1 짝: 적 손실 799명을 이미 본 상태에서 1명이 점수 1점을 가른다.
const preset = (w: ReturnType<typeof world>) => {
  const fog = w.filter.fogs.attacker;
  fog.seenLoss = fog.enemyLoss = 799;
};

test("F-2 (C4): a hit on an enemy that left my sight this minute does not reach my score", async () => {
  // 0분에 u1이 옆의 u2를 본다. 1분 앞에 u2를 시야 밖 (24,13)으로 옮기고, 공격측 포병 u3이 그 칸을 관측 없이 친다.
  const w = world([["attacker", "reg", 24, 10], ["defender", "reg", 24, 11], ["attacker", "m3", 24, 5], ...KEEP], () => {});
  const b0 = (await w.atk.sync(w.matchId)) as BattleSync;
  expect(b0.contacts).toHaveLength(1);
  preset(w);
  change(w.sim0, (s) => {
    Object.assign(s.units[1], { idx: at(24, 13), q: 24, r: 13 });
    Object.assign(s.units[2], { emplaced: true, mission: { idx: at(24, 13), delay: 0, left: 5, started: false, fpf: false, men: 0, obs: false, hit: [] } });
  });
  const lostBefore = w.sim0.save().state.units[1].lost;

  const b = await w.next();
  const s = w.sim0.save().state;
  expect(s.units[1].lost).toBeGreaterThan(lostBefore); // 헛돌지 않음: 그 분에 맞았다
  expect(s.seen.attacker.has(2)).toBe(false); // 그 분에는 보지 못했다
  expect(b.score.mine.enemyLosses).toBe(0);
});

test("F-2 (C4): an enemy first spotted and broken in the same minute counts toward my score", async () => {
  // 0분에 u2는 시야 밖 (24,13). 1분 앞에 u1 옆 (24,11)로 옮기고 병력을 와해 직전으로, u1에 그 부대 공격 명령을 건다.
  const w = world([["attacker", "reg", 24, 10], ["defender", "reg", 24, 13], ...KEEP], () => {});
  const b0 = (await w.atk.sync(w.matchId)) as BattleSync;
  expect(b0.contacts).toHaveLength(0);
  preset(w);
  change(w.sim0, (s) => {
    Object.assign(s.units[1], { idx: at(24, 11), q: 24, r: 11, str: 12.01, org: 30, ent: 0 });
    s.units[0].order = { k: "attack", tid: 2, since: 0, toward: at(24, 11), ai: false };
  });

  const b = await w.next();
  const s = w.sim0.save().state;
  expect(s.units[1].alive).toBe(false); // 헛돌지 않음: 그 분에 와해됐다
  expect(s.seen.attacker.has(2)).toBe(true); // 그 분 첫머리에 포착했다
  expect(b.contacts).toHaveLength(0); // 와해된 부대는 접촉에서 빠진다(F8)
  expect(b.score.mine.enemyLosses).toBe(1);
});

// 24 (WO-wf24-rev-r4 PROBE 1b): 내장 AI가 공격한 적이 그 분에 물러나도, AI 기록의 칸은 그 적의 실제 칸이 아니라
// 공격 목표로 삼은 장부 칸이거나(공격 중) 없음(null)이다. 변이 M-NEW2(기록 칸 = 대상의 실제 칸)를 잡는다.
test("a built-in AI attack is logged at the ledger hex it aimed at (or none), never at where the target really went", () => {
  const sim = new EngineSim({
    map: "baek", seed: 11,
    sides: { attacker: { nation: "rok", commander: "builtin" }, defender: { nation: "kpa", commander: "manual" } },
    units: ([["attacker", "reg", 24, 10], ["defender", "reg", 24, 11], ["attacker", "reg", 22, 10], ...KEEP] as Put[])
      .map(([side, item, q, r], i) => ({ id: `u${i + 1}`, side, item, name: `부대 ${i + 1}`, grp: "", idx: at(q, r) })),
  });
  change(sim, (s) => {
    s.weather = s.weather.map((w) => ({ ...w, k: "fog" }));
    s.wx = s.weather[0];
    Object.assign(s.units[1], { org: 10, ent: 3 });
  });
  const attacks = [];
  for (let m = 0; m < 20; m++) {
    sim.step();
    const s = sim.save().state;
    for (const o of sim.takeAiOrders()) if (o.command === "attack") attacks.push({ o, real: hexOf(s.units[Number(o.target!.slice(1)) - 1].idx) });
  }
  // 헛돌지 않음: u1이 u2를 공격했고, 기록할 때 u2는 이미 공격받은 칸(24,11)을 떠나 있었다
  expect(attacks.map(({ o }) => [o.unitId, o.target])).toEqual([["u1", "u2"]]);
  const [{ o, real }] = attacks;
  expect(real).not.toEqual({ q: 24, r: 11 });
  expect([null, { q: 24, r: 11 }]).toContainEqual(o.hex);
});

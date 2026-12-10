// 엔진 → 가짜 서버 경계의 안개(검토 WO-wf24-rev-r3 F-1). 접촉·aim·교전 사건은 엔진 장부(관측 순간의 사본)만 쓴다(C3·O2).
import { expect, test } from "vitest";
import type { BattleSync, CommandId, MatchId, Side, UnitId, UserId } from "@/api/types";
import { EngineSim } from "@/api/fake/engineSim";
import { seedDemoMatch } from "@/api/fake/seed";
import { FakeServer } from "@/api/fake/server";
import { ManualClock } from "@/api/fake/clock";
import { RecordingSim, START } from "@/api/fake/testkit";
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
  const sim = new RecordingSim(sim0);
  const clock = new ManualClock(START);
  const srv = new FakeServer({ clock, delaySec: 0 });
  const matchId = seedDemoMatch(srv, { id: "w" as MatchId, kind: "friendly", attacker: "a" as UserId, defender: "d" as UserId, sim });
  const atk = srv.clientFor("a" as UserId);
  const next = async () => {
    clock.advance(1000);
    return (await atk.sync(matchId)) as BattleSync;
  };
  return { sim0, sim, srv, matchId, atk, next };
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

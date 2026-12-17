// 엔진 위의 안개 검사(계획 7장 K2): 불변식, 두 세계, 추격. 각본 대역 테스트(fog.e2e·leaks)는 서버의 걸러내기를, 이 파일은 실제 규칙 위에서 같은 성질을 본다.
import { expect, test, vi } from "vitest";
import type { BattleSync, CommandId, EnemyContact, GameApi, MatchId, Side, SyncResponse, UnitId, UserId } from "@/api/types";
import { EngineSim } from "@/api/fake/engineSim";
import { FromTruth } from "@/api/fake/fromTruth";
import { seedDemoMatch } from "@/api/fake/seed";
import { FakeServer } from "@/api/fake/server";
import { ManualClock } from "@/api/fake/clock";
import { line, POINTS, RecordingSim, roomMatch, START } from "@/api/fake/testkit";
import type { BattleSetup } from "@/engine";

vi.setConfig({ testTimeout: 120_000 });

const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");

test.each([0, 1] as const)("invariants: a 300-minute engine battle (built-in vs built-in) shows each side only what it may see (L=%i)", async (L) => {
  const { srv, clock, atk, def, matchId } = await roomMatch("friendly", L);
  await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 2), line("kpa-a76", 1), line("kpa-rec", 1)], command: { mode: "builtin" } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 2), line("rok-m3", 1), line("rok-rec", 1)], command: { mode: "builtin" } });
  clock.advance(600_000);
  expect(await atk.sync(matchId)).toMatchObject({ phase: "battle", gameTime: 0 });
  const m = srv.matches.get(matchId)!;
  const sim = new RecordingSim(m.sim as FromTruth);
  m.sim = sim;
  const api: Record<Side, GameApi> = { attacker: atk, defender: def };
  const units = sim.truth().units;
  const seenAny: Record<Side, boolean> = { attacker: false, defender: false };
  const contactsAt: Record<Side, Map<number, string[]>> = { attacker: new Map(), defender: new Map() }; // 갱신 경계(asOf)별 접촉 칸
  let ghostsChecked = 0;
  const check = (side: Side, res: SyncResponse) => {
    const text = JSON.stringify(res);
    const ownNames = new Set(units.filter((u) => u.side === side).map((u) => u.name));
    for (const u of units.filter((x) => x.side === other(side))) {
      expect(text).not.toContain(`"${u.id}"`);
      expect(text).not.toContain(u.typeId);
      if (!ownNames.has(u.name)) expect(text).not.toContain(u.name); // 같은 이름(수색중대 등)은 내 부대 이름이기도 하다
    }
    if (res.phase !== "battle") return;
    const t = sim.history[res.enemy.asOf], now = sim.truth();
    expect(res.contacts).toHaveLength(t.seen[side].size);
    for (const c of res.contacts) {
      // 접촉은 그 경계의 진영 장부(관측 순간의 칸·값)와 같다. 실제 부대의 지금 칸·병력이 아니다(C3·O2)
      // (장부의 두 사본이 한 칸일 수 있다: 옛 사본과 새 사본. 값까지 같은 것을 찾는다)
      const shown: Partial<EnemyContact> = { ...c };
      delete shown.contactId;
      delete shown.level;
      const [id] = [...t.ledger[side]].find(([, x]) => JSON.stringify(x) === JSON.stringify(shown)) ?? [];
      expect(id, `contact at ${c.hex.q},${c.hex.r} (${res.enemy.asOf})`).toBeDefined();
      expect(t.seen[side].get(id!)).toBe(c.level === "unidentified" ? 1 : 2);
      expect(Object.keys(c).sort()).toEqual(
        c.level === "unidentified" ? ["contactId", "hex", "level"] : ["branch", "contactId", "entrenched", "hex", "level", "moving", "strengthApprox"],
      );
      seenAny[side] = true;
    }
    contactsAt[side].set(res.enemy.asOf, res.contacts.map((c) => JSON.stringify(c.hex)));
    for (const g of res.ghosts) {
      expect(Object.keys(g).sort()).toEqual(["hex", "lastSeenAt"]);
      const then = contactsAt[side].get(g.lastSeenAt); // 잔상 칸은 그 접촉을 마지막으로 본 경계의 칸이다
      if (then) {
        expect(then).toContain(JSON.stringify(g.hex));
        ghostsChecked++;
      }
    }
    expect(res.visibleHexes).toEqual([...now.visible[side]].sort((a, b) => a - b));
    for (const e of res.events) {
      if (e.kind === "engagement" || (e.kind === "retreat" && e.who === "mine")) expect(units.find((u) => u.id === e.unitId)!.side).toBe(side);
      if (e.kind === "retreat" && e.who === "enemy") expect("unitId" in e).toBe(false);
    }
  };
  for (let b = (await atk.sync(matchId)) as BattleSync; b.phase === "battle" && b.gameTime < 300; ) {
    clock.advance(1000);
    for (const side of ["attacker", "defender"] as const) {
      const res = await api[side].sync(matchId);
      check(side, res);
      if (side === "attacker") b = res as BattleSync;
    }
  }
  expect(seenAny).toEqual({ attacker: true, defender: true }); // 헛돌지 않음: 양쪽 모두 접촉을 봤다
  expect(ghostsChecked).toBeGreaterThan(0);
});

// 백마고지(44×30) 위의 작은 판을 가짜 서버 전투로. 마지막 부대(u7)는 상대가 끝까지 보지 못하는 먼 구석에 둔다.
type Put = [side: Side, item: string, q: number, r: number];
const COLS = 44;
function smallBattle(hidden: Put, target = "reg") {
  const units: Put[] = [
    ["attacker", "reg", 24, 8], ["attacker", "m3", 24, 3], ["attacker", "rec", 12, 6],
    ["defender", target, 24, 10], ["defender", "reg", 30, 14], ["defender", "hq", 20, 20], hidden,
  ];
  const setup: BattleSetup = {
    map: "baek", seed: 11,
    sides: { attacker: { nation: "rok", commander: "manual" }, defender: { nation: "kpa", commander: "manual" } },
    units: units.map(([side, item, q, r], i) => ({ id: `u${i + 1}`, side, item, name: `부대 ${i + 1}`, grp: "", idx: r * COLS + q })),
  };
  const clock = new ManualClock(START);
  const srv = new FakeServer({ clock, delaySec: 1 });
  const sim = new RecordingSim(new FromTruth(new EngineSim(setup), POINTS));
  const matchId = seedDemoMatch(srv, { id: "w" as MatchId, kind: "friendly", attacker: "a" as UserId, defender: "d" as UserId, sim });
  return { clock, sim, matchId, atk: srv.clientFor("a" as UserId), def: srv.clientFor("d" as UserId) };
}
const cmd = (id: string, unitId: string, c: object) => ({ commands: [{ id: id as CommandId, unitId: unitId as UnitId, ...c }] }) as never;

// 공격측이 각본대로 명령을 내며 minutes분까지 간다. 공격측 응답 전부를 낸다(rev 제외).
type Script = (b: BattleSync) => object | undefined;
async function attackerRun(w: ReturnType<typeof smallBattle>, minutes: number, attacker: Script, defenderAt: (min: number) => object | null = () => null) {
  const out: string[] = [];
  for (let b = (await w.atk.sync(w.matchId)) as BattleSync; b.gameTime < minutes; ) {
    w.clock.advance(1000);
    const d = defenderAt(b.gameTime);
    if (d) await w.def.sync(w.matchId, d as never);
    const res = await w.atk.sync(w.matchId, attacker(b) as never);
    out.push(JSON.stringify({ ...res, rev: 0 }));
    b = res as BattleSync;
  }
  return out;
}
const busy: Script = (b) => {
  const c = b.contacts[0];
  return b.gameTime === 3 && c ? cmd("f", "u2", { type: "fire", at: c.hex })
    : b.gameTime === 5 ? cmd("r", "u3", { type: "move", to: { q: 18, r: 9 } })
      : b.gameTime === 8 && c ? cmd("a", "u1", { type: "attack", target: c.contactId }) : undefined;
};

test("two worlds: a far enemy unit the attacker never sees differs in branch, strength and place; every attacker response is the same", async () => {
  const a = smallBattle(["defender", "reg", 40, 28]);
  const b = smallBattle(["defender", "a76", 3, 27]);
  expect(a.sim.truth().units[6]).not.toMatchObject({ branch: b.sim.truth().units[6].branch }); // 두 세계가 실제로 다르다
  expect(a.sim.truth().units[6].strengthMax).not.toBe(b.sim.truth().units[6].strengthMax);
  const [ra, rb] = [await attackerRun(a, 120, busy), await attackerRun(b, 120, busy)];
  expect(ra.length).toBeGreaterThan(100);
  expect(rb).toEqual(ra);
  for (const w of [a, b]) expect(w.sim.history.some((t) => t?.seen.attacker.has("u7" as UnitId))).toBe(false);
  // 헛돌지 않음: 공격측은 다른 적을 보고 사격·공격 명령이 받아들여졌다
  expect(a.sim.applied.map((x) => [x.unitId, x.order.type])).toEqual(expect.arrayContaining([["u2", "fire"], ["u1", "attack"]]));
});

test("chase: once the attack target leaves the ledger, where it goes next and whether it lives do not reach the attacker", async () => {
  // 방어 u4(전차, 보병보다 빠르다)가 먼저 동쪽으로 빠지고, 공격측 u1이 3분에 그 접촉을 공격한다. 시야를 벗어난 뒤(60분) 세계 A는 북동으로, 세계 B는 남쪽으로 간다.
  const escape = (dest: { q: number; r: number }) => (min: number) =>
    min === 1 ? cmd("e1", "u4", { type: "move", to: { q: 38, r: 10 } }) : min === 60 ? cmd("e2", "u4", { type: "move", to: dest }) : null;
  const chase: Script = (b) => (b.gameTime === 3 && b.contacts[0] ? cmd("a", "u1", { type: "attack", target: b.contacts[0].contactId }) : undefined);
  const a = smallBattle(["defender", "reg", 40, 28], "t34");
  const b = smallBattle(["defender", "reg", 40, 28], "t34");
  const [ra, rb] = [await attackerRun(a, 120, chase, escape({ q: 42, r: 3 })), await attackerRun(b, 120, chase, escape({ q: 34, r: 26 }))];
  expect(a.sim.applied.map((x) => [x.unitId, x.order.type])).toEqual(expect.arrayContaining([["u1", "attack"], ["u4", "move"]]));
  expect(rb).toEqual(ra);
  const t = a.sim.truth(), tb = b.sim.truth();
  expect(t.units[3].hex).not.toEqual(tb.units[3].hex); // 두 세계에서 대상의 끝 자리가 다르다
  const lost = a.sim.history.findIndex((h, i) => i > 3 && h && !h.seen.attacker.has("u4" as UnitId));
  expect(lost).toBeGreaterThan(0);
  expect(lost).toBeLessThan(60); // 갈림(60분)은 대상이 장부에서 빠진 뒤다
  expect(a.sim.history.slice(60).every((h) => !h?.seen.attacker.has("u4" as UnitId))).toBe(true);
  const chaser = t.units[0];
  expect(chaser.order.type).not.toBe("attack"); // 마지막 칸까지 가서 멈췄다
});

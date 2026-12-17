// 실제 규칙(WasmSim) 위의 안개 검사(계획 7장 K2): 불변식, 두 세계, 추격, 갱신 경계. 각본 대역 테스트(fog.e2e·leaks·delay)는 서버의 걸러내기를, 이 파일은 실제 전투에서 같은 성질을 본다.
import { expect, test, vi } from "vitest";
import type { BattleSync, CommandId, EnemyContact, GameApi, GameMinute, Hex, MapId, MatchId, Side, SyncResponse, UnitId, UserId } from "@/api/types";
import { ManualClock } from "@/api/fake/clock";
import { seedDemoMatch } from "@/api/fake/seed";
import { FakeServer } from "@/api/fake/server";
import type { AllView, BattleSim, SimCommand } from "@/api/fake/sim";
import { line, placedSide, roomMatch, START } from "@/api/fake/testkit";
import { WasmSim } from "@/api/fake/wasmSim";

vi.setConfig({ testTimeout: 120_000 });

const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");
const SIDES: Side[] = ["attacker", "defender"];

// 전투를 지켜본다: 분마다 양측 전체(all), 갱신 경계마다 굳은 표(접촉과 그 번호가 가리키는 부대), 받아들여진 명령.
type Frozen = { contacts: EnemyContact[]; ids: UnitId[] };
function watch(sim: BattleSim) {
  const history: AllView[] = [sim.all()], applied: { unitId: UnitId; order: SimCommand }[] = [];
  const frozen: Record<Side, Map<GameMinute, Frozen>> = { attacker: new Map(), defender: new Map() };
  const freeze = (side: Side) => {
    const { contacts } = sim.view(side, new Map());
    frozen[side].set(sim.time, { contacts, ids: contacts.map((c) => sim.resolve(side, c.contactId)!.unitId) });
  };
  SIDES.forEach(freeze);
  const step = sim.step.bind(sim), refresh = sim.refresh.bind(sim), apply = sim.apply.bind(sim);
  sim.step = () => {
    step();
    history[sim.time] = sim.all();
  };
  sim.refresh = (side, links) => {
    const r = refresh(side, links);
    freeze(side);
    return r;
  };
  sim.apply = (side, unitId, order) => {
    const reason = apply(side, unitId, order);
    if (!reason) applied.push({ unitId, order });
    return reason;
  };
  return { sim, history, frozen, applied, unit: (id: string, at = sim.time) => history[at].units.find((u) => u.id === id)! };
}

test.each([0, 1] as const)("invariants: a 300-minute battle (built-in vs built-in) shows each side only what it may see (L=%i)", async (L) => {
  const { srv, clock, atk, def, matchId } = await roomMatch("friendly", L);
  await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 2), line("kpa-a76", 1), line("kpa-rec", 1)], command: { mode: "builtin" } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 2), line("rok-m3", 1), line("rok-rec", 1)], command: { mode: "builtin" } });
  clock.advance(600_000);
  expect(await atk.sync(matchId)).toMatchObject({ phase: "battle", gameTime: 0 });
  const w = watch(srv.matches.get(matchId)!.sim!);
  const api: Record<Side, GameApi> = { attacker: atk, defender: def };
  const { units } = w.history[0];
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
    // 접촉은 그 경계에 굳은 표 그대로다(L = 1이면 경계 사이의 분에도)
    const { contacts, ids } = w.frozen[side].get(res.enemy.asOf)!;
    expect(res.contacts).toEqual(contacts);
    expect(new Set(ids).size).toBe(ids.length);
    res.contacts.forEach((c, k) => {
      // 번호가 가리키는 것은 그때 살아 있던 상대 부대이고, 칸은 그 부대가 그때까지 있었던 칸이다(관측 순간의 사본, C3·O2)
      const enemy = w.unit(ids[k], res.enemy.asOf);
      expect([enemy.side, enemy.status === "destroyed"]).toEqual([other(side), false]);
      expect(w.history.slice(0, res.enemy.asOf + 1).some((h) => JSON.stringify(h.units.find((u) => u.id === ids[k])!.hex) === JSON.stringify(c.hex))).toBe(true);
      if (c.level === "identified") expect(c.branch).toBe(enemy.branch);
      expect(Object.keys(c).sort()).toEqual(
        c.level === "unidentified" ? ["contactId", "hex", "level"] : ["branch", "contactId", "entrenched", "hex", "level", "moving", "strengthApprox"],
      );
      seenAny[side] = true;
    });
    contactsAt[side].set(res.enemy.asOf, res.contacts.map((c) => JSON.stringify(c.hex)));
    for (const g of res.ghosts) {
      expect(Object.keys(g).sort()).toEqual(["hex", "lastSeenAt"]);
      const then = contactsAt[side].get(g.lastSeenAt); // 잔상 칸은 그 접촉을 마지막으로 본 경계의 칸이다
      if (then) {
        expect(then).toContain(JSON.stringify(g.hex));
        ghostsChecked++;
      }
    }
    // 시야는 지금 것이다: 살아 있는 내 부대의 칸은 모두 보이고, 잔상은 보이는 칸에 남지 않는다
    for (const u of res.myUnits) if (u.status !== "destroyed") expect(res.visibleHexes).toContain(u.hex.r * res.mapWidth + u.hex.q);
    if (res.enemy.asOf === res.gameTime) for (const g of res.ghosts) expect(res.visibleHexes).not.toContain(g.hex.r * res.mapWidth + g.hex.q);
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

// 백마고지(44×30) 위의 작은 판을 가짜 서버 전투로. 공격측은 보병 A, 포병 GUN, 수색 REC.
// 방어측은 보병연대 하나와 병과 하나(extra)를 사고, 놓을 부대만 칸을 적는다. 나머지는 시작과 함께 빠진다.
const [A, GUN, REC] = ["attacker-2", "attacker-5", "attacker-6"];
const h = (q: number, r: number): Hex => ({ q, r });
function smallBattle(extra: "kpa-a76" | "kpa-t34", defenders: Record<string, Hex>) {
  const mapId = "baek" as MapId, clock = new ManualClock(START), srv = new FakeServer({ clock, delaySec: 1 });
  const w = watch(new WasmSim({
    mapId, seed: 11, commanders: { attacker: "manual", defender: "manual" },
    sides: {
      attacker: placedSide(mapId, "attacker", "rok", [line("rok-reg", 1), line("rok-m3", 1), line("rok-rec", 1)], { [A]: h(24, 8), [GUN]: h(24, 3), [REC]: h(12, 6) }),
      defender: placedSide(mapId, "defender", "kpa", [line("kpa-reg", 1), line(extra, 1)], { "defender-1": h(20, 20), ...defenders }),
    },
  }));
  expect([A, GUN, REC].map((id) => w.unit(id).branch)).toEqual(["inf", "art", "rec"]);
  const matchId = seedDemoMatch(srv, { id: "w" as MatchId, kind: "friendly", attacker: "a" as UserId, defender: "d" as UserId, sim: w.sim });
  return { ...w, clock, srv, matchId, atk: srv.clientFor("a" as UserId), def: srv.clientFor("d" as UserId) };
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
  return b.gameTime === 3 && c ? cmd("f", GUN, { type: "fire", at: c.hex })
    : b.gameTime === 5 ? cmd("r", REC, { type: "move", to: { q: 18, r: 9 } })
      : b.gameTime === 8 && c ? cmd("a", A, { type: "attack", target: c.contactId }) : undefined;
};

test("two worlds: a far enemy unit the attacker never sees differs in branch, strength and place; every attacker response is the same", async () => {
  const near = { "defender-2": h(24, 10), "defender-3": h(30, 14) };
  const a = smallBattle("kpa-a76", { ...near, "defender-4": h(40, 28) });
  const b = smallBattle("kpa-a76", { ...near, "defender-5": h(3, 27) });
  const hidden = [a.unit("defender-4"), b.unit("defender-5")];
  expect(hidden.map((u) => [u.branch, u.status])).toEqual([["inf", "ok"], ["art", "ok"]]); // 두 세계가 실제로 다르다
  expect(hidden[0].strengthMax).not.toBe(hidden[1].strengthMax);
  const [ra, rb] = [await attackerRun(a, 120, busy), await attackerRun(b, 120, busy)];
  expect(ra.length).toBeGreaterThan(100);
  expect(rb).toEqual(ra);
  [a, b].forEach((w, k) => expect([...w.frozen.attacker.values()].some((f) => f.ids.includes(hidden[k].id))).toBe(false));
  // 헛돌지 않음: 공격측은 다른 적을 보고 사격·공격 명령이 받아들여졌다
  expect(a.applied.map((x) => [x.unitId, x.order.type])).toEqual(expect.arrayContaining([[GUN, "fire"], [A, "attack"]]));
});

// 방어측 전차(보병보다 빠르다). 먼저 동쪽으로 빠지고 60분에 dest로 간다.
const TANK = "defender-5" as UnitId;
const tankBattle = () => smallBattle("kpa-t34", { "defender-2": h(30, 14), "defender-3": h(40, 28), [TANK]: h(24, 10) });
const escape = (dest: Hex) => (min: number) =>
  min === 1 ? cmd("e1", TANK, { type: "move", to: h(38, 10) }) : min === 60 ? cmd("e2", TANK, { type: "move", to: dest }) : null;

test("chase: once the attack target leaves the ledger, where it goes next and whether it lives do not reach the attacker", async () => {
  // 공격측 A가 3분에 전차의 접촉을 공격한다. 시야를 벗어난 뒤(60분) 세계 A는 북동으로, 세계 B는 남쪽으로 간다.
  const chase: Script = (b) => (b.gameTime === 3 && b.contacts[0] ? cmd("a", A, { type: "attack", target: b.contacts[0].contactId }) : undefined);
  const a = tankBattle(), b = tankBattle();
  const [ra, rb] = [await attackerRun(a, 120, chase, escape(h(42, 3))), await attackerRun(b, 120, chase, escape(h(34, 26)))];
  expect(a.applied.map((x) => [x.unitId, x.order.type])).toEqual(expect.arrayContaining([[A, "attack"], [TANK, "move"]]));
  expect(a.applied.find((x) => x.unitId === A)!.order).toMatchObject({ target: TANK });
  expect(rb).toEqual(ra);
  expect(a.unit(TANK).hex).not.toEqual(b.unit(TANK).hex); // 두 세계에서 대상의 끝 자리가 다르다
  const shown = [...a.frozen.attacker].filter(([, f]) => f.ids.includes(TANK)).map(([at]) => at);
  expect(shown.length).toBeGreaterThan(0);
  expect(Math.max(...shown)).toBeLessThan(60); // 갈림(60분)은 대상이 장부에서 빠진 뒤다
  expect(a.unit(A).order.type).not.toBe("attack"); // 마지막 칸까지 가서 멈췄다
});

// delay.test.ts의 5·8과 같은 단언을 실제 전투에 건다. 전차가 움직이므로 얼어 있는 그림과 지금이 실제로 다르다.
test("delay: the enemy picture changes only at refresh boundaries, and a new L starts a new boundary at that moment", async () => {
  const w = tankBattle();
  const at = async (ms: number) => {
    w.clock.advance(ms);
    return (await w.atk.sync(w.matchId)) as BattleSync;
  };
  await at(1000);
  await w.def.sync(w.matchId, escape(h(42, 3))(1) as never); // 2분에 떠나 갱신(짝수 분) 사이인 홀수 분에 칸을 넘는다
  let last: BattleSync | null = null, stale = 0, changed = 0;
  for (let ms = 1500; ms <= 20_000; ms += 500) {
    const r = await at(500), boundary = Math.floor(ms / 2000) * 2000;
    expect([r.gameTime, r.enemy]).toEqual([Math.floor(ms / 1000), { asOf: boundary / 1000, ageMs: ms - boundary, refreshMs: 2000 }]);
    if (last?.enemy.asOf === r.enemy.asOf) {
      expect([r.contacts, r.ghosts]).toEqual([last.contacts, last.ghosts]);
      const c = r.contacts[0];
      if (c && JSON.stringify(c.hex) !== JSON.stringify(w.unit(TANK).hex)) stale++;
    } else if (last && JSON.stringify(last.contacts) !== JSON.stringify(r.contacts)) changed++;
    last = r;
  }
  expect([stale > 0, changed > 0]).toEqual([true, true]); // 헛돌지 않음

  await at(1500); // 21.5초: 마지막 경계는 20초
  w.srv.setDelay(3);
  expect((await at(0)).enemy).toEqual({ asOf: 21, ageMs: 0, refreshMs: 6000 });
  expect((await at(5000)).enemy).toEqual({ asOf: 21, ageMs: 5000, refreshMs: 6000 });
  expect((await at(1000)).enemy).toEqual({ asOf: 27, ageMs: 0, refreshMs: 6000 });
  w.srv.setDelay(0);
  expect((await at(1000)).enemy).toEqual({ asOf: 28, ageMs: 0, refreshMs: 0 });
});

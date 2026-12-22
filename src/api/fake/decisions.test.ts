// host 결정(wf23-host-decisions.md) 수정 2·3·4·5·10의 추가 검사.
import { expect, test } from "vitest";
import type { BattleEvent, BattleSync, CommandId, ContactId, GameApi, Side, SyncRequest, SyncResponse, UnitId } from "@/api/types";
import { jsonCopy } from "@/api/fake/client";
import { demoBattle, line, roomMatch } from "@/api/fake/testkit";

const battle = (r: SyncResponse) => r as BattleSync;
const move = (id: string, unitId = "atk-1") => ({ id: id as CommandId, unitId: unitId as UnitId, type: "move" as const, to: { q: 10, r: 17 } });

test("수정 2: a battle that ends during catch-up answers the request's commands with match_ended", async () => {
  const { clock, atk, matchId } = demoBattle(1);
  clock.advance(181_000);
  const r = await atk.sync(matchId, { commands: [move("late")] });
  expect(r.phase).toBe("ended");
  expect(r.acks).toEqual([{ id: "late", accepted: false, reason: "match_ended" }]);
});

test("수정 2: commands sent before the battle get wrong_phase in the same sync", async () => {
  const { atk, matchId } = await roomMatch();
  const r = await atk.sync(matchId, { commands: [move("early")] });
  expect(r.phase).toBe("loadout");
  expect(r.acks).toEqual([{ id: "early", accepted: false, reason: "wrong_phase" }]);
});

test("수정 3: rev rises per side on every response", async () => {
  const { clock, atk, def, matchId } = demoBattle(1);
  const revs: Record<Side, number[]> = { attacker: [], defender: [] };
  for (let i = 0; i < 4; i++) {
    clock.advance(300);
    revs.attacker.push((await atk.sync(matchId)).rev);
    if (i % 2) revs.defender.push((await def.sync(matchId)).rev);
  }
  expect(revs).toEqual({ attacker: [1, 2, 3, 4], defender: [1, 2] });
});

test("수정 3: at L=1 a resend 900 ms later is applied once with appliesInMs 100", async () => {
  const { clock, sim, atk, matchId } = demoBattle(1);
  clock.advance(10_250);
  await atk.sync(matchId, { commands: [move("m1")] });
  clock.advance(900);
  expect((await atk.sync(matchId, { commands: [move("m1")] })).acks).toEqual([{ id: "m1", accepted: true, appliesInMs: 100 }]);
  clock.advance(5000);
  await atk.sync(matchId);
  expect(sim.applied.filter((a) => a.unitId === "atk-1")).toHaveLength(1);
});

// 같은 경과 시간·명령으로 (a) 500 ms마다 (b) 드문드문 sync한다. 공개된 접촉·잔상·번호는 갱신 경계마다 같아야 한다.
async function run(pollMs: number) {
  const { clock, atk, def, matchId } = demoBattle(1);
  const api: Record<Side, GameApi> = { attacker: atk, defender: def };
  const seen: Record<Side, Map<number, Pick<BattleSync, "contacts" | "ghosts">>> = { attacker: new Map(), defender: new Map() };
  const commandAt: Record<number, Partial<Record<Side, SyncRequest>>> = {
    30_500: { defender: { commands: [{ id: "d1" as CommandId, unitId: "def-3" as UnitId, type: "move", to: { q: 41, r: 3 } }] } },
    45_500: { attacker: { commands: [{ id: "a1" as CommandId, unitId: "atk-4" as UnitId, type: "fire", at: { q: 8, r: 25 } }] } },
    52_500: { attacker: { commands: [{ id: "a2" as CommandId, unitId: "atk-3" as UnitId, type: "attack", target: "c4" as ContactId }] } },
  };
  for (let ms = 500; ms <= 120_000; ms += 500) {
    clock.advance(500);
    if (ms % pollMs !== 0 && !commandAt[ms]) continue;
    for (const side of ["attacker", "defender"] as const) {
      const r = battle(await api[side].sync(matchId, commandAt[ms]?.[side]));
      seen[side].set(r.enemy.asOf, { contacts: r.contacts, ghosts: r.ghosts });
    }
  }
  return seen;
}

test("수정 4: what a side learns does not depend on how often it polls", async () => {
  const often = await run(500);
  const rarely = await run(7_500);
  for (const side of ["attacker", "defender"] as const) {
    expect(rarely[side].size).toBeGreaterThan(10);
    for (const [asOf, view] of rarely[side]) expect(view, `${side} @${asOf}`).toEqual(often[side].get(asOf));
  }
  expect([...often.attacker.values()].some((v) => v.contacts.some((c) => c.contactId === "c4"))).toBe(true);
});

async function eventsOf(withDefenderOnlyEvent: boolean) {
  const { clock, atk, def, matchId } = demoBattle(1);
  const all: Record<Side, BattleEvent[]> = { attacker: [], defender: [] };
  const cursor: Partial<Record<Side, string>> = {};
  // 2.5초마다 폴링한다(사건 번호는 폴링 빈도와 무관하다). 명령을 보내는 30.5초는 꼭 들른다. 각본의 마지막 사건이 70분이라 80초에서 멈춘다
  const times = [...Array.from({ length: 32 }, (_, i) => (i + 1) * 2500), 30_500].sort((a, b) => a - b);
  let last = 0;
  for (const ms of times) {
    clock.advance(ms - last);
    last = ms;
    for (const [side, api] of [["attacker", atk], ["defender", def]] as const) {
      const req: SyncRequest = { since: cursor[side] as never };
      if (side === "defender" && withDefenderOnlyEvent && ms === 30_500)
        req.commands = [{ id: "d-fire" as CommandId, unitId: "def-3" as UnitId, type: "fire", at: { q: 40, r: 8 } }];
      const r = await api.sync(matchId, req);
      if (r.phase !== "battle") continue;
      all[side].push(...r.events);
      cursor[side] = r.cursor;
    }
  }
  return all;
}

test("수정 5: event numbers are per side; an event only the enemy saw does not shift mine", async () => {
  const plain = await eventsOf(false);
  const extra = await eventsOf(true);
  for (const run of [plain, extra])
    for (const side of ["attacker", "defender"] as const) expect(run[side].map((e) => e.seq)).toEqual(run[side].map((_, i) => i + 1));
  expect(extra.attacker).toEqual(plain.attacker);
  expect(extra.defender.length).toBe(plain.defender.length + 1);
  expect(extra.defender.some((e) => e.kind === "shelling" && e.by === "mine")).toBe(true);
});

test("수정 10: sample responses of every phase survive a JSON round trip unchanged", async () => {
  const { clock, atk, def, matchId } = await roomMatch();
  const samples: unknown[] = [await atk.sync(matchId), await atk.catalog(), await atk.map("dabu" as never), await atk.keyStatus()];
  await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1)], command: { mode: "manual" } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "builtin" } });
  samples.push(await def.sync(matchId));
  await def.submitDeploy(matchId, { placements: [] });
  await atk.submitDeploy(matchId, { placements: [] });
  clock.advance(5000);
  samples.push(await atk.sync(matchId), await def.sync(matchId));
  await def.resign(matchId);
  samples.push(await atk.sync(matchId), await atk.replay(matchId), await atk.aiLog(matchId));
  expect(samples.map((s) => (s as { phase?: string }).phase)).toEqual([
    "loadout", undefined, undefined, undefined, "deploy", "battle", "battle", "ended", undefined, undefined,
  ]);
  for (const s of samples) expect(JSON.parse(JSON.stringify(s))).toStrictEqual(s);
});

test("수정 10: the client boundary refuses values that JSON would change", () => {
  expect(() => jsonCopy({ a: undefined })).toThrow("$.a");
  expect(() => jsonCopy({ n: Number.NaN })).toThrow("$.n");
  expect(() => jsonCopy({ d: new Date(0) })).toThrow("$.d");
  expect(() => jsonCopy([new Map()])).toThrow("$[0]");
  expect(jsonCopy({ a: [1, "x", null, { b: true }] })).toEqual({ a: [1, "x", null, { b: true }] });
});

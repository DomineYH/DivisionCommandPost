// 지연 테스트(이슈 #23 수용 기준 3, 계획 5장 1~7): 지연 L을 바꾸면 명령 반영과 적 갱신 시점이 그만큼 바뀐다.
import { describe, expect, test } from "vitest";
import type { BattleSync, CommandId, GameApi, MatchId, SyncResponse, UnitId } from "@/api/types";
import { demoBattle, START } from "@/api/fake/testkit";

const A1 = "atk-1" as UnitId;
const battle = (r: SyncResponse) => {
  if (r.phase !== "battle") throw new Error(`phase ${r.phase}`);
  return r as BattleSync;
};
const orderOf = (r: SyncResponse) => battle(r).myUnits.find((u) => u.id === A1)!.order;
const move = (id: string) => ({ id: id as CommandId, unitId: A1, type: "move" as const, to: { q: 10, r: 17 } });
const at = (api: GameApi, matchId: MatchId) => api.sync(matchId);

describe.each([0, 1, 3])("L=%i", (L) => {
  test("1–3. a command applies L s after it was sent, with one notification at that moment", async () => {
    const { clock, atk, matchId } = demoBattle(L);
    let notes = 0;
    atk.onNotify({ kind: "match", matchId }, () => notes++);
    clock.advance(10_250);
    const r = await atk.sync(matchId, { commands: [move("m1")] });
    expect(r.acks).toEqual([{ id: "m1", accepted: true, appliesInMs: L * 1000 }]);
    if (L > 0) {
      clock.advance(L * 1000 - 1);
      const before = await at(atk, matchId);
      expect(orderOf(before)).toEqual({ type: "hold" });
      expect(battle(before).pending).toEqual([{ command: move("m1"), appliesInMs: 1 }]);
    }
    const seen = notes;
    clock.advance(L > 0 ? 1 : 0);
    expect(notes).toBe(seen + 1);
    const after = await at(atk, matchId);
    expect(orderOf(after)).toEqual({ type: "move", to: { q: 10, r: 17 } });
    expect(battle(after).pending).toEqual([]);
  });

  test("4. sending the same CommandId again applies it once and keeps its due time", async () => {
    const { clock, sim, atk, matchId } = demoBattle(L);
    clock.advance(10_250);
    await atk.sync(matchId, { commands: [move("m1")] });
    if (L > 0) {
      clock.advance(1000);
      const again = await atk.sync(matchId, { commands: [move("m1")] });
      expect(again.acks).toEqual([{ id: "m1", accepted: true, appliesInMs: (L - 1) * 1000 }]);
    }
    clock.advance(L * 1000 + 500);
    const late = await atk.sync(matchId, { commands: [move("m1")] });
    expect(late.acks).toEqual([{ id: "m1", accepted: true, appliesInMs: 0 }]);
    expect(sim.applied.filter((a) => a.unitId === A1)).toHaveLength(1);
  });

  test("5. the enemy picture changes only at fixed refresh boundaries; own units are always current", async () => {
    const { clock, atk, matchId } = demoBattle(L);
    let last: BattleSync | null = null;
    for (let ms = 500; ms <= 60_000; ms += 500) {
      clock.advance(500);
      const r = battle(await at(atk, matchId));
      expect(r.gameTime).toBe(Math.floor(ms / 1000));
      if (L === 0) {
        expect(r.enemy.ageMs).toBe(0);
        expect(r.enemy.asOf).toBe(r.gameTime);
      } else {
        const boundary = Math.floor(ms / (2000 * L)) * 2000 * L;
        expect(r.enemy.asOf).toBe(boundary / 1000);
        expect(r.enemy.ageMs).toBe(ms - boundary);
        expect(r.enemy.refreshMs).toBe(2000 * L);
        if (last && last.enemy.asOf === r.enemy.asOf) {
          expect(r.contacts).toEqual(last.contacts);
          expect(r.ghosts).toEqual(last.ghosts);
        }
      }
      last = r;
    }
  });

  test("6. a command-mode change shows after L s; speed and pause show at once", async () => {
    const { clock, atk, matchId } = demoBattle(L, "solo");
    clock.advance(10_250);
    const ack = await atk.control(matchId, { id: "c1" as CommandId, kind: "setup", setup: { mode: "builtin" } });
    expect(ack).toEqual({ id: "c1", accepted: true, appliesInMs: L * 1000 });
    if (L > 0) {
      clock.advance(L * 1000 - 1);
      expect(battle(await at(atk, matchId)).command.setup).toEqual({ mode: "manual" });
      clock.advance(1);
    }
    expect(battle(await at(atk, matchId)).command.setup).toEqual({ mode: "builtin" });

    const t0 = battle(await at(atk, matchId)).gameTime;
    expect(await atk.control(matchId, { id: "p1" as CommandId, kind: "pace", speed: 2 })).toEqual({ id: "p1", accepted: true, appliesInMs: 0 });
    expect(battle(await at(atk, matchId)).pace).toEqual({ speed: 2, paused: false, fixed: false });
    clock.advance(3000);
    const t1 = battle(await at(atk, matchId)).gameTime;
    expect(t1 - t0).toBeGreaterThanOrEqual(5);
    await atk.control(matchId, { id: "p2" as CommandId, kind: "pace", paused: true });
    clock.advance(5000);
    expect(battle(await at(atk, matchId)).gameTime).toBe(battle(await at(atk, matchId)).gameTime);
    expect(battle(await at(atk, matchId)).gameTime).toBeLessThanOrEqual(t1 + 1);
  });
});

test("7. changing L from 1 to 3 delays only commands sent afterwards", async () => {
  const { clock, srv, atk, matchId } = demoBattle(1);
  clock.advance(10_250);
  const first = await atk.sync(matchId, { commands: [move("m1")] });
  expect(first.acks[0]).toMatchObject({ appliesInMs: 1000 });
  clock.advance(200);
  srv.setDelay(3);
  clock.advance(100);
  const second = await atk.sync(matchId, {
    commands: [{ id: "m2" as CommandId, unitId: "atk-2" as UnitId, type: "move", to: { q: 9, r: 25 } }],
  });
  expect(second.acks[0]).toMatchObject({ appliesInMs: 3000 });
  expect(battle(second).pending.map((p) => [p.command.id, p.appliesInMs])).toEqual([
    ["m1", 700],
    ["m2", 3000],
  ]);
  clock.advance(700);
  const r = battle(await at(atk, matchId));
  expect(orderOf(r)).toEqual({ type: "move", to: { q: 10, r: 17 } });
  expect(r.pending.map((p) => p.command.id)).toEqual(["m2"]);
  expect(clock.now() - START).toBe(11_250);
});

test("8. changing L mid-battle starts a new refresh boundary at that moment (F-8)", async () => {
  const down = demoBattle(3);
  down.clock.advance(11_000);
  down.srv.setDelay(0);
  expect(battle(await at(down.atk, down.matchId)).enemy).toEqual({ asOf: 11, ageMs: 0, refreshMs: 0 });

  const up = demoBattle(1);
  up.clock.advance(3_500);
  up.srv.setDelay(3);
  expect(battle(await at(up.atk, up.matchId)).enemy).toEqual({ asOf: 3, ageMs: 0, refreshMs: 6000 });
  up.clock.advance(5_000);
  expect(battle(await at(up.atk, up.matchId)).enemy).toEqual({ asOf: 3, ageMs: 5000, refreshMs: 6000 });
  up.clock.advance(1_000);
  expect(battle(await at(up.atk, up.matchId)).enemy).toEqual({ asOf: 9, ageMs: 0, refreshMs: 6000 });
});

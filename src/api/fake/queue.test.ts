// 자동 매칭의 다음 판: 끝난 경기는 대기열을 막지 않고, 진행 중인 경기는 그대로 돌려준다.
import { expect, test, vi } from "vitest";
import type { GameApi, MapId, MatchId, UserId } from "@/api/types";
import { ManualClock } from "@/api/fake/clock";
import { FakeServer } from "@/api/fake/server";
import { line, START } from "@/api/fake/testkit";

const DEPLOY_LIMIT = 600_000; // 두 진영의 배치 제한 시간 5분씩
const BATTLE_LIMIT = 1_080_000; // 36시간을 ×2(현실 1초 = 2분)로

const newServer = () => {
  const clock = new ManualClock(START), srv = new FakeServer({ clock, delaySec: 1 });
  return { clock, srv, a: srv.clientFor("user-a" as UserId), b: srv.clientFor("user-b" as UserId) };
};

async function pair(a: GameApi, b: GameApi): Promise<MatchId> {
  expect((await a.enterQueue()).state).toBe("waiting");
  const s = await b.enterQueue();
  if (s.state !== "matched") throw new Error(`성사되지 않음: ${s.state}`);
  expect(await a.queueStatus()).toEqual(s);
  return s.matchId;
}

async function submitBoth(matchId: MatchId, a: GameApi, b: GameApi) {
  await a.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });
  await b.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1)], command: { mode: "manual" } });
}

async function queueBattle() {
  const s = newServer(), matchId = await pair(s.a, s.b);
  await submitBoth(matchId, s.a, s.b);
  s.clock.advance(DEPLOY_LIMIT);
  expect((await s.a.sync(matchId)).phase).toBe("battle");
  return { ...s, matchId };
}
type Battle = Awaited<ReturnType<typeof queueBattle>>;

const endings: [string, (s: Battle) => Promise<unknown>][] = [
  ["resign", ({ a, matchId }) => a.resign(matchId)],
  ["time", async ({ clock }) => clock.advance(BATTLE_LIMIT)],
  ["annihilation", async ({ srv, clock, matchId }) => {
    vi.spyOn(srv.matches.get(matchId)!.sim!, "ended").mockReturnValue("annihilation");
    clock.advance(1000);
  }],
];

test.each(endings)("after a queue match ends by %s, both players are idle and can be matched again", async (reason, end) => {
  const s = await queueBattle();
  await end(s);
  for (const api of [s.a, s.b]) expect(await api.sync(s.matchId)).toMatchObject({ phase: "ended", result: { endReason: reason } });
  for (const api of [s.a, s.b]) expect(await api.queueStatus()).toEqual({ state: "idle" });
  expect(await pair(s.a, s.b)).not.toBe(s.matchId);
});

test("a match past its time limit that nobody has synced counts as ended", async () => {
  const entering = await queueBattle();
  entering.clock.advance(BATTLE_LIMIT);
  expect(await pair(entering.a, entering.b)).not.toBe(entering.matchId);

  const reading = await queueBattle();
  reading.clock.advance(BATTLE_LIMIT);
  for (const api of [reading.a, reading.b]) expect(await api.queueStatus()).toEqual({ state: "idle" });
});

test("entering the queue again during loadout, deploy or battle returns the same match", async () => {
  const { clock, a, b } = newServer(), matchId = await pair(a, b);
  const same = async (phase: string) => {
    for (const api of [a, b]) {
      expect(await api.enterQueue()).toEqual({ state: "matched", matchId });
      expect(await api.queueStatus()).toEqual({ state: "matched", matchId });
      expect((await api.sync(matchId)).phase).toBe(phase);
    }
  };
  await same("loadout");
  await submitBoth(matchId, a, b);
  await same("deploy");
  clock.advance(DEPLOY_LIMIT);
  await same("battle");
});

test("the opponent still reads the finished match after the other player starts a new one", async () => {
  const { srv, a, b, matchId } = await queueBattle();
  await a.resign(matchId);
  expect(await pair(a, srv.clientFor("user-c" as UserId))).not.toBe(matchId);
  expect(await b.sync(matchId)).toMatchObject({ phase: "ended", result: { endReason: "resign", verdict: "win" } });
  expect(await b.replay(matchId)).toMatchObject({ matchId, end: { reason: "resign" } });
  expect(await b.queueStatus()).toEqual({ state: "idle" });
});

test("another match of the same player ending leaves the running queue match in place", async () => {
  const { clock, srv, a, matchId } = await queueBattle(), c = srv.clientFor("user-c" as UserId);
  const room = await a.createRoom({
    kind: "friendly", mapId: "dabu" as MapId, season: "summer", speed: 1, credits: 100, sides: "host_attacker", public: true,
  });
  await c.joinRoom({ code: room.code });
  await a.setReady(room.id, true);
  const friendly = (await c.setReady(room.id, true)).matchId!;
  await submitBoth(friendly, a, c);
  clock.advance(DEPLOY_LIMIT);
  await c.resign(friendly);
  expect((await a.sync(friendly)).phase).toBe("ended");
  expect(await a.queueStatus()).toEqual({ state: "matched", matchId });
});

// 시계를 읽을 때마다 1ms가 간다
function tickOnRead(clock: ManualClock) {
  const now = clock.now.bind(clock);
  let reads = 0;
  clock.now = () => now() + reads++;
}

test("one enterQueue call decides at one moment: never idle while the battle ends, and a new entry has waited 0ms", async () => {
  for (const left of [1, 2, 3, 4, 5]) {
    const { clock, a } = await queueBattle();
    clock.advance(BATTLE_LIMIT - left); // 읽기 left번 뒤에 전투가 끝난다
    tickOnRead(clock);
    expect(["matched", "waiting"], `${left}ms before the end`).toContain((await a.enterQueue()).state);
  }
  const { clock, a } = newServer();
  tickOnRead(clock);
  expect(await a.enterQueue()).toEqual({ state: "waiting", waitedMs: 0 });
});

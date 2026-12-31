// 편성 단계의 제한 시간과 나가기(#66): 두 사람의 경기는 5분을 넘기거나 한쪽이 나가면 무효로 끝나고, 혼자 하는 경기에는 제한 시간이 없다.
import { expect, test } from "vitest";
import type { DeploySync, GameApi, MapId, MatchId, MatchKind, UserId } from "@/api/types";
import { ApiError } from "@/api/errors";
import { ManualClock } from "@/api/fake/clock";
import { FakeServer } from "@/api/fake/server";
import { line, roomMatch, START } from "@/api/fake/testkit";

const LIMIT = 300_000;
const WEEK = 7 * 24 * 3_600_000;
const NO_SCORE = { objectives: 0, enemyLosses: 0 }, NO_LOSS = { strengthLost: 0, unitsDestroyed: 0 };
const VOID = {
  phase: "ended",
  result: { endReason: "void", voidReason: "setup", standing: null, score: { mine: NO_SCORE, enemy: NO_SCORE }, losses: { mine: NO_LOSS, enemy: NO_LOSS } },
};

const code = (p: Promise<unknown>) => p.then(() => "resolved", (e) => (e instanceof ApiError ? e.code : e));
const submit = (api: GameApi, matchId: MatchId, faction: "rok" | "kpa") =>
  api.submitLoadout(matchId, { faction, units: [line(`${faction}-reg`, 1)], command: { mode: "manual" } });

async function pair(a: GameApi, b: GameApi): Promise<MatchId> {
  expect((await a.enterQueue()).state).toBe("waiting");
  const s = await b.enterQueue();
  if (s.state !== "matched") throw new Error(`성사되지 않음: ${s.state}`);
  return s.matchId;
}

async function queueMatch() {
  const clock = new ManualClock(START), srv = new FakeServer({ clock, delaySec: 1 });
  const a = srv.clientFor("user-a" as UserId), b = srv.clientFor("user-b" as UserId);
  return { clock, a, b, matchId: await pair(a, b) };
}

async function onePlayerMatch(kind: "solo" | "practice") {
  const clock = new ManualClock(START), api = new FakeServer({ clock, delaySec: 1 }).clientFor("user-a" as UserId);
  const room = await api.createRoom({ kind, mapId: "dabu" as MapId, season: "summer", speed: 1, credits: 100, sides: "host_attacker", public: false });
  return { clock, api, matchId: (await api.setReady(room.id, true)).matchId! };
}

test.each([["one side", true], ["neither side", false]])("a queue match in which %s submits is void after five minutes, and both can be matched again", async (_, one) => {
  const { clock, a, b, matchId } = await queueMatch();
  if (one) await submit(a, matchId, "rok");
  clock.advance(LIMIT);
  for (const api of [a, b]) expect(await api.sync(matchId)).toMatchObject(VOID);
  for (const api of [a, b]) expect(await api.queueStatus()).toEqual({ state: "idle" });
  expect(await pair(a, b)).not.toBe(matchId);
});

test("a match past the loadout limit that nobody has synced does not hold the queue", async () => {
  const entering = await queueMatch();
  entering.clock.advance(LIMIT);
  expect(await pair(entering.a, entering.b)).not.toBe(entering.matchId);

  const reading = await queueMatch();
  reading.clock.advance(LIMIT);
  for (const api of [reading.a, reading.b]) expect(await api.queueStatus()).toEqual({ state: "idle" });
});

test("at 4:59 the match is still in loadout with one second left for both sides, and the queue returns it", async () => {
  const { clock, a, b, matchId } = await queueMatch();
  expect(await a.sync(matchId)).toMatchObject({ phase: "loadout", remainingMs: LIMIT });
  await submit(a, matchId, "rok");
  clock.advance(LIMIT - 1000);
  for (const api of [a, b]) {
    expect(await api.sync(matchId)).toMatchObject({ phase: "loadout", remainingMs: 1000 });
    expect(await api.enterQueue()).toEqual({ state: "matched", matchId });
  }
});

test("when both submit in time the match goes on to deploy, whose five minutes start then", async () => {
  const { clock, a, b, matchId } = await queueMatch();
  clock.advance(LIMIT - 1000);
  await submit(a, matchId, "rok");
  await submit(b, matchId, "kpa");
  expect(await a.sync(matchId)).toMatchObject({ phase: "deploy", turn: "defender", remainingMs: LIMIT });
  clock.advance(LIMIT - 1);
  expect((await a.sync(matchId)) as DeploySync).toMatchObject({ phase: "deploy", turn: "defender", remainingMs: 1 });
});

test.each([["the first", 0], ["the second", 1]])("when %s player leaves during loadout the match is void at once, a loss for nobody, and both can be matched again", async (_, leaver) => {
  const { clock, a, b, matchId } = await queueMatch(), players = [a, b];
  const heard: number[] = [];
  players.forEach((api, i) => api.onNotify({ kind: "match", matchId }, () => heard.push(i)));
  await submit(players[1 - leaver], matchId, "rok");
  clock.advance(0);
  heard.length = 0;
  await players[leaver].resign(matchId);
  clock.advance(0);
  expect(heard).toContain(1 - leaver); // 남은 쪽은 알림을 받고 다시 읽는다
  for (const api of players) {
    const s = await api.sync(matchId);
    expect(s).toMatchObject({ ...VOID, opponent: { faction: null } }); // 배치에 가지 못했으니 상대가 고른 진영은 끝까지 모른다
    expect(s.phase === "ended" && s.result.verdict).toBe("draw");
    expect(await api.queueStatus()).toEqual({ state: "idle" });
  }
  expect(await pair(a, b)).not.toBe(matchId);
});

test.each<MatchKind>(["friendly", "ranked", "league"])("a %s match from a room follows the same limit and leaving rule", async (kind) => {
  const late = await roomMatch(kind);
  late.clock.advance(LIMIT - 1);
  expect(await late.atk.sync(late.matchId)).toMatchObject({ phase: "loadout", remainingMs: 1 });
  late.clock.advance(1);
  for (const api of [late.atk, late.def]) expect(await api.sync(late.matchId)).toMatchObject(VOID);

  const left = await roomMatch(kind);
  await left.def.resign(left.matchId);
  for (const api of [left.atk, left.def]) expect(await api.sync(left.matchId)).toMatchObject(VOID);
});

test.each(["solo", "practice"] as const)("a %s match has no loadout limit, and leaving it is void", async (kind) => {
  const { clock, api, matchId } = await onePlayerMatch(kind);
  clock.advance(WEEK);
  expect(await api.sync(matchId)).toMatchObject({ phase: "loadout", remainingMs: null });
  await api.resign(matchId);
  expect(await api.sync(matchId)).toMatchObject(VOID);
});

test("a void match answers every read and refuses the rest with an ApiError", async () => {
  const { clock, a, matchId } = await queueMatch();
  clock.advance(LIMIT);
  expect(await code(submit(a, matchId, "rok"))).toBe("match_ended");
  expect(await code(a.resign(matchId))).toBe("match_ended");
  expect(await code(a.control(matchId, { id: "c1", kind: "pace", paused: true } as Parameters<GameApi["control"]>[1]))).toBe("match_ended");
  expect(await code(a.replay(matchId))).toBe("match_ended"); // 전투가 없었으니 리플레이도 없다
  expect(await a.aiLog(matchId)).toEqual({ entries: [], summary: { calls: 0, avgResponseMs: null, fallbacks: 0, tokens: 0 } });
});

test("resigning during deploy is still refused, and in battle it is still the caller's loss", async () => {
  const { clock, a, b, matchId } = await queueMatch();
  await submit(a, matchId, "rok");
  await submit(b, matchId, "kpa");
  expect(await code(a.resign(matchId))).toBe("wrong_phase");
  clock.advance(2 * LIMIT);
  await a.resign(matchId);
  expect(await a.sync(matchId)).toMatchObject({ phase: "ended", result: { endReason: "resign", voidReason: null, verdict: "loss" } });
});

// 상대의 두 번째 제출과 나가기의 경합: 화면은 아직 편성 단계로 알고 있다
test("leaving the loadout just after the opponent's submission started a league battle is refused, and the battle goes on with nobody's record touched", async () => {
  const { clock, atk, def, matchId } = await roomMatch("league");
  const standard = (await atk.catalog()).standardLoadouts;
  const command = { mode: "external", provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium", intervalMin: 30, callCap: 72, tokenCap: 400_000 } as const;
  const enter = async (api: GameApi, faction: "rok" | "kpa") => {
    await api.putKey("anthropic", "test-key-0123456789");
    await api.submitLoadout(matchId, { faction, units: standard.find((l) => l.faction === faction)!.units, command });
  };
  const records = () => Promise.all([atk.myRecord(), def.myRecord(), atk.leaderboard("ai_league")]);
  const before = await records();
  await enter(atk, "rok");
  clock.advance(0);
  let heard = 0;
  atk.onNotify({ kind: "match", matchId }, () => heard++);
  await enter(def, "kpa");

  expect(await code(atk.resign(matchId, { during: "loadout" }))).toBe("wrong_phase");
  expect(heard).toBe(0); // 알림이 오기 전이다
  clock.advance(60_000);
  for (const api of [atk, def]) expect(await api.sync(matchId)).toMatchObject({ phase: "battle", gameTime: 60 });
  expect(await records()).toEqual(before);
});

test("leaving the loadout just after the opponent's submission opened a ranked deploy is refused, and the deploy stays", async () => {
  const { a, b, matchId } = await queueMatch();
  await submit(a, matchId, "rok");
  await submit(b, matchId, "kpa");
  expect(await code(a.resign(matchId, { during: "loadout" }))).toBe("wrong_phase");
  for (const api of [a, b]) expect(await api.sync(matchId)).toMatchObject({ phase: "deploy", turn: "defender", remainingMs: LIMIT });
});

test("leaving the loadout while it is still open is void, and once the match has ended it is match_ended", async () => {
  const { a, b, matchId } = await queueMatch();
  await submit(b, matchId, "kpa");
  await a.resign(matchId, { during: "loadout" });
  for (const api of [a, b]) expect(await api.sync(matchId)).toMatchObject(VOID);
  expect(await code(b.resign(matchId, { during: "loadout" }))).toBe("match_ended");
});

test("a match without a room is of the real server only", async () => {
  const api = new FakeServer({ clock: new ManualClock(START), delaySec: 0 }).clientFor("user-a" as UserId);
  const settings = { mapId: "dabu" as MapId, season: "summer", speed: 1, credits: 100, sides: "host_attacker" } as const;
  expect(await code(api.createSolo(settings))).toBe("unavailable");
});

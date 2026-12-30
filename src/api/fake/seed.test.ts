import { expect, test, vi } from "vitest";
import type { MatchId } from "@/api/types";
import { ManualClock } from "@/api/fake/clock";
import { aiLoadout } from "@/api/fake/data";
import { FakeServer } from "@/api/fake/server";
import { DEV_USER, devClient, liveServer, seed, seedDemoMatch } from "@/api/fake/seed";

vi.setConfig({ testTimeout: 60_000 });

// 지난 전투(past-1)는 seed 때 돌리지 않는다: 개발 서버는 화면을 열 때마다 seed하므로, 처음 읽을 때 끝까지 따라잡는다.
test("past-1 is played out on first read, not at seed time, and ends as the dev user's win", async () => {
  const srv = new FakeServer({ clock: new ManualClock(1_000_000), delaySec: 0 });
  seed(srv);
  const m = srv.matches.get("past-1" as MatchId)!;
  expect(m.sim!.time).toBe(0);

  const sync = await srv.clientFor(DEV_USER).sync("past-1" as MatchId);
  expect(sync.phase).toBe("ended");
  if (sync.phase !== "ended") return;
  expect(sync.result.verdict).toBe("win");
  expect([sync.result.score.mine, sync.result.score.enemy]).toEqual([{ objectives: 6, enemyLosses: 1, bonus: 0 }, { objectives: 4, enemyLosses: 0, bonus: 0 }]);
  expect([sync.result.losses.mine.strengthLost, sync.result.losses.enemy.strengthLost]).toEqual([287, 1098]);
});

test("#88: the built-in AI that defends with the Japanese army buys for 115 credits", () => {
  const srv = new FakeServer({ clock: new ManualClock(1_000_000), delaySec: 0 });
  const id = seedDemoMatch(srv, { id: "ija" as MatchId, kind: "solo", attacker: DEV_USER, defender: null, factions: { attacker: "ija", defender: "ija" } });
  const { attacker, defender } = srv.matches.get(id)!.sides;
  expect(defender.loadout).toEqual(aiLoadout("ija", 115));
  expect(defender.loadout).not.toEqual(aiLoadout("ija", 100));
  expect(attacker.loadout).toEqual(aiLoadout("ija", 130));
});

// 지휘 방식 창(#28)이 쓰는 경기 종류별 전투. 리그전은 외부 AI 기록에 넷째 호출 실패의 대체 행까지 있다
test("ranked, practice and league battles are live, and the league log already has external and fallback rows", async () => {
  const srv = new FakeServer({ clock: new ManualClock(1_000_000), delaySec: 0 });
  seed(srv);
  const api = srv.clientFor(DEV_USER);
  for (const [id, kind] of [["ranked", "ranked"], ["practice", "practice"], ["league", "league"]] as const) {
    const s = await api.sync(id as MatchId);
    expect([s.phase, s.kind]).toEqual(["battle", kind]);
  }
  const defender = await api.sync("practice" as MatchId, { as: "defender" });
  expect(defender.phase === "battle" && defender.command.setup.mode).toBe("external");
  const log = await api.aiLog("league" as MatchId);
  const commanders = new Set(log.entries.map((e) => e.commander));
  expect(commanders).toEqual(new Set(["external", "builtin_fallback"]));
  expect(log.summary.fallbacks).toBe(1);
});

test("a seed that fails halfway leaves no server behind: the next call starts over", async () => {
  const next = vi.spyOn(FakeServer.prototype, "nextSeq");
  for (let i = 1; i <= 5; i++) next.mockReturnValueOnce(i);
  next.mockImplementationOnce(() => {
    throw new Error("seed");
  });
  expect(() => devClient(0, true)).toThrow("seed");
  expect(liveServer()).toBeNull();
  next.mockRestore();
  const api = devClient(0, true);
  expect(await api.openRooms()).toHaveLength(4);
  expect((await api.sync("duel" as MatchId)).phase).toBe("loadout"); // seed의 마지막 전투
});

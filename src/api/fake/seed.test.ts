import { expect, test, vi } from "vitest";
import type { MatchId } from "@/api/types";
import { ManualClock } from "@/api/fake/clock";
import { FakeServer } from "@/api/fake/server";
import { DEV_USER, seed } from "@/api/fake/seed";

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
  expect([sync.result.score.mine, sync.result.score.enemy]).toEqual([{ objectives: 8, enemyLosses: 0 }, { objectives: 3, enemyLosses: 0 }]);
  expect([sync.result.losses.mine.strengthLost, sync.result.losses.enemy.strengthLost]).toEqual([555, 723]);
});

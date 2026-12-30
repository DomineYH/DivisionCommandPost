// F-1: 리플레이의 진영 시야 점수는 그 진영이 본 값이다(전투 중 점수와 같은 규칙). 전체 시야는 실제 값이다.
// 고정 기록(백마고지, 내장 AI끼리 36시간): 152분에 방어측 손실이 800명을 넘지만 그 가운데 공격측이 보지 못한 몫이 있다.
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import type { MatchId, Replay } from "@/api/types";
import { openReplay, scoreTotal } from "@/api";
import { ManualClock } from "@/api/fake/clock";
import { seedDemoMatch } from "@/api/fake/seed";
import { FakeServer } from "@/api/fake/server";
import { ATTACKER, DEFENDER, START } from "@/api/fake/testkit";

vi.setConfig({ testTimeout: 60_000 });

const replay: Replay = JSON.parse(readFileSync("crates/replay/fixtures/replay-baek-core-4.json", "utf8"));

test("F-1: a side's view scores only the enemy losses it observed; the full view scores them all; seeking back past a save point gives the same", async () => {
  const player = await openReplay(replay);
  const score = (at: number, view: "attacker" | "defender" | "all") => player.frame(at, view).score;
  const all = score(160, "all"), seen = score(160, "attacker");
  expect([score(150, "all").attacker.enemyLosses, all.attacker.enemyLosses]).toEqual([0, 1]);
  expect(seen.attacker).toEqual({ objectives: all.attacker.objectives, enemyLosses: 0, bonus: 0 });
  // 목표 점수와 상대 몫(상대가 잃은 내 병력은 내가 안다)은 실제 값과 같다
  expect(seen.defender).toEqual(all.defender);
  expect(score(160, "defender").attacker).toEqual(all.attacker);
  // 방어측도 같다: 1566분에는 공격측 손실 넷 가운데 셋만 봤다
  const late = score(1566, "all");
  expect(late.defender.enemyLosses).toBe(4);
  expect(score(1566, "defender")).toEqual({ attacker: late.attacker, defender: { ...late.defender, enemyLosses: 3 } });
  // 끝까지 갔다가 저장점(120분)을 넘겨 앞뒤로 가도 같은 값
  player.frame(replay.duration, "attacker");
  expect(score(160, "attacker")).toEqual(seen);
  player.frame(3, "attacker");
  expect(score(160, "attacker")).toEqual(seen);
  expect(score(160, "all")).toEqual(all);
});

test("#88: the six points of an attacking Chinese army are the same in the battle, in the result and in the replay, and the parts add up", async () => {
  const clock = new ManualClock(START), srv = new FakeServer({ clock, delaySec: 0 });
  const id = seedDemoMatch(srv, { id: "pva" as MatchId, kind: "friendly", attacker: ATTACKER, defender: DEFENDER, factions: { attacker: "pva", defender: "rok" } });
  const [atk, def] = [ATTACKER, DEFENDER].map((user) => srv.clientFor(user));
  clock.advance(60_000);
  for (const [api, mine, enemy] of [[atk, 6, 0], [def, 0, 6]] as const) {
    const s = await api.sync(id);
    if (s.phase !== "battle") throw new Error(s.phase);
    expect([s.score.mine.bonus, s.score.enemy.bonus]).toEqual([mine, enemy]);
  }
  clock.advance(180 * 60_000);
  const s = await atk.sync(id);
  if (s.phase !== "ended") throw new Error(s.phase);
  const { mine, enemy } = s.result.score;
  expect([mine.bonus, enemy.bonus]).toEqual([6, 0]);
  expect(scoreTotal(mine)).toBe(mine.objectives + mine.enemyLosses + 6);
  const lead = scoreTotal(mine) - scoreTotal(enemy);
  expect(s.result.verdict).toBe(lead >= 7 ? "decisive_win" : lead >= 2 ? "win" : lead > -2 ? "draw" : lead > -7 ? "loss" : "decisive_loss");

  const record = await atk.replay(id), player = await openReplay(record);
  expect(player.frame(record.duration, "all").score).toEqual({ attacker: mine, defender: enemy });
  for (const view of ["attacker", "defender"] as const) {
    const { attacker, defender } = player.frame(0, view).score;
    expect([attacker.bonus, defender.bonus]).toEqual([6, 0]);
  }
});

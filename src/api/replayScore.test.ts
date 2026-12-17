// F-1: 리플레이의 진영 시야 점수는 그 진영이 본 값이다(전투 중 점수와 같은 규칙). 전체 시야는 실제 값이다.
// 고정 기록(백마고지, 내장 AI끼리 36시간): 87분에 방어측 손실이 800명을 넘지만 그 가운데 공격측이 보지 못한 몫이 있다.
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import type { Replay } from "@/api/types";
import { openReplay } from "@/api";

vi.setConfig({ testTimeout: 60_000 });

const replay: Replay = JSON.parse(readFileSync("crates/replay/fixtures/replay-baek-core-2.json", "utf8"));

test("F-1: a side's view scores only the enemy losses it observed; the full view scores them all; seeking back past a save point gives the same", async () => {
  const player = await openReplay(replay);
  const score = (at: number, view: "attacker" | "defender" | "all") => player.frame(at, view).score;
  const all = score(90, "all"), seen = score(90, "attacker");
  expect([score(60, "all").attacker.enemyLosses, all.attacker.enemyLosses]).toEqual([0, 1]);
  expect(seen.attacker).toEqual({ objectives: all.attacker.objectives, enemyLosses: 0 });
  // 목표 점수와 상대 몫(상대가 잃은 내 병력은 내가 안다)은 실제 값과 같다
  expect(seen.defender).toEqual(all.defender);
  expect(score(90, "defender").attacker).toEqual(all.attacker);
  // 방어측도 같다: 1230분에는 공격측 손실 셋 가운데 둘만 봤다
  const late = score(1230, "all");
  expect(late.defender.enemyLosses).toBe(3);
  expect(score(1230, "defender")).toEqual({ attacker: late.attacker, defender: { ...late.defender, enemyLosses: 2 } });
  // 끝까지 갔다가 저장점(60분)을 넘겨 앞뒤로 가도 같은 값
  player.frame(replay.duration, "attacker");
  expect(score(90, "attacker")).toEqual(seen);
  player.frame(3, "attacker");
  expect(score(90, "attacker")).toEqual(seen);
  expect(score(90, "all")).toEqual(all);
});

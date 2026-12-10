// 전 구간 대조: 전장 3곳 × 시드 3개 × 2,160분, 내장 AI 대 내장 AI. PARITY_LONG=1일 때만 돈다(CI 밖).
import { describe, expect, test } from "vitest";
import { DECISIONS } from "./testkit/decisions";
import { firstDiff, loadDemo, runDemo, runPort } from "./testkit/demo";
import type { MapId, NationId } from "./types";

const MATCHUPS: [MapId, NationId, NationId][] = [["dabu", "rok", "kpa"], ["baek", "rok", "pva"], ["hoeng", "pva", "rok"]];

describe.skipIf(!process.env.PARITY_LONG)("전 구간 대조", () => {
  const demo = loadDemo(DECISIONS);
  test.each(MATCHUPS.flatMap(([map, a, d]) => [12345, 2024, 77].map((seed) => [map, a, d, seed] as const)))(
    "%s %s:%s 시드 %i",
    (map, attacker, defender, seed) => {
      const script = { map, attacker, defender, seed, credits: 100, commanders: { attacker: "builtin", defender: "builtin" }, minutes: 2160 } as const;
      const t0 = performance.now(), d = runDemo(script, demo), t1 = performance.now(), p = runPort(script), t2 = performance.now();
      const diff = firstDiff(d, p), last = p.at(-1)!;
      console.log(`${map} ${attacker}:${defender} 시드 ${seed} | 비교한 분 ${d.length - 1} | 종료 ${last.phase} | 점수 ${last.score.attacker}:${last.score.defender} | 손실 ${last.sides.attacker.lost.toFixed(1)}/${last.sides.defender.lost.toFixed(1)} | 데모 ${(t1 - t0).toFixed(0)}ms 이식 ${(t2 - t1).toFixed(0)}ms | 불일치 ${diff ?? "없음"}`);
      expect(diff).toBeNull();
    },
    600_000,
  );
});

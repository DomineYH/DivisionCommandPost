import type { EndReason, MatchKind, MatchResult, Side, Verdict } from "@/api/types";
import { scoreTotal } from "@/api/score";
import type { AllView } from "@/api/fake/sim";

const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");
const BOARD: Partial<Record<MatchKind, "pvp" | "ai_league" | "vs_builtin">> = { ranked: "pvp", league: "ai_league", solo: "vs_builtin" };

// 전투 없이 무효로 끝난 경기의 결과. 판정은 뜻이 없어 무승부로 둔다(화면은 그리지 않는다)
export function voidResult(): MatchResult {
  const score = { objectives: 0, enemyLosses: 0, bonus: 0 }, losses = { strengthLost: 0, unitsDestroyed: 0 };
  return { verdict: "draw", endReason: "void", voidReason: "setup", score: { mine: score, enemy: score }, losses: { mine: losses, enemy: losses }, standing: null };
}

// 끝난 전투의 결과. 끝난 뒤에는 양측이 공개되므로 손실을 양쪽 다 준다.
export function matchResult(all: AllView, side: Side, reason: EndReason, kind: MatchKind, resigned: Side | null): MatchResult {
  const mine = all.score[side], enemy = all.score[other(side)];
  const diff = scoreTotal(mine) - scoreTotal(enemy);
  const verdict: Verdict = resigned
    ? resigned === side ? "loss" : "win"
    : diff >= 7 ? "decisive_win" : diff >= 2 ? "win" : diff > -2 ? "draw" : diff > -7 ? "loss" : "decisive_loss";
  const board = BOARD[kind];
  return {
    verdict,
    endReason: reason,
    voidReason: null,
    score: { mine, enemy },
    losses: { mine: all.losses[side], enemy: all.losses[other(side)] },
    standing: board
      ? { board, pointsGained: verdict.endsWith("win") ? 3 : verdict === "draw" ? 1 : 0, rankBefore: null, rankAfter: null, counted: true }
      : null,
  };
}

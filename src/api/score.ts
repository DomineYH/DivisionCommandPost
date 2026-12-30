import type { ScoreParts } from "@/api/types";

// 점수의 합. 화면과 판정이 같은 셈을 쓴다
export const scoreTotal = (p: ScoreParts) => p.objectives + p.enemyLosses + p.bonus;

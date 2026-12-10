// 결정 패치: 데모와 다르게 하기로 한 규칙을 오라클(데모 HTML)에 같은 변경으로 건다.
// 이식 엔진은 이 패치를 모두 건 데모와 매 분 값이 같아야 한다. 목록이 곧 "다른 점은 결정으로 설명된다"의 기록이다.
import type { Patch } from "./demo";

export const DECISIONS: Patch[] = [
  // D3·C4: 부대별 잃은 인원 누계(와해 가산 포함). 진영 손실과 같은 식·같은 순간에 더한다. 관측 전용이라 동작은 그대로다.
  {
    id: "D3-hurt",
    decision: "D3",
    find: "g.sides[u.side].lost += u.t.men * loss / 100; return u.t.men * loss / 100; }",
    replace: "g.sides[u.side].lost += u.t.men * loss / 100; u.lost = (u.lost || 0) + u.t.men * loss / 100; return u.t.men * loss / 100; }",
  },
  {
    id: "D3-kill",
    decision: "D3",
    find: "g.sides[u.side].lost += u.t.men * Math.max(0, u.str) / 100 * 0.5;",
    replace: "const x = u.t.men * Math.max(0, u.str) / 100 * 0.5; g.sides[u.side].lost += x; u.lost = (u.lost || 0) + x;",
  },
];

// 결정 하나만 건 패치 묶음(결정별 첫 차이 표).
export const decisionOnly = (d: string) => DECISIONS.filter((p) => p.decision === d);

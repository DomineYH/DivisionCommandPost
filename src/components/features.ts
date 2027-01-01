import type { MatchKind, SideCommandSetup } from "@/api";

// 지금 쓸 수 있는 경기 종류와 기능(ADR 0002 결정 7). 화면은 이것만 보고, 꺼진 자리는 「준비 중」이며 요청을 보내지 않는다.
// 개발용 가짜 서버에는 M4~M6의 것도 있다
type Features = { kinds: readonly MatchKind[]; modes: readonly SideCommandSetup["mode"][]; rooms: boolean; queue: boolean; keys: boolean };

export const features: Features =
  process.env.NEXT_PUBLIC_GAME_API === "fake"
    ? { kinds: ["ranked", "friendly", "practice", "league", "solo"], modes: ["manual", "builtin", "external"], rooms: true, queue: true, keys: true }
    : { kinds: ["solo"], modes: ["manual", "builtin"], rooms: false, queue: false, keys: false };

import type { GameApi, Replay, ReplayPlayer } from "@/api/types";
import { getAutoSignIn, getDelay } from "@/api/dev";
import { devClient } from "@/api/fake/seed";
import { replayPlayer } from "@/api/replayPlayer";

export type * from "@/api/types";
export { ApiError } from "@/api/errors";

let api: GameApi | null = null;

// 화면은 이 접근자로만 GameApi를 얻는다. 브라우저 전용: 서버 렌더링에서 부르면 요청들이 가짜 서버 하나를 같이 쓰게 된다.
export function getGameApi(): GameApi {
  if (typeof window === "undefined") throw new Error("getGameApi()는 브라우저(클라이언트 컴포넌트)에서만 부른다");
  api ??= devClient(getDelay(), getAutoSignIn());
  return api;
}

// 예외 접근자: 리플레이 재생은 서버 끝점이 아니라 브라우저의 결정론 코어가 한다(M1 TS 엔진, M2 WASM). 자료는 GameApi.replay()로 받는다.
// 판이 다르거나 기록이 맞지 않으면 ApiError("unavailable")로 거부된다.
export async function openReplay(replay: Replay): Promise<ReplayPlayer> {
  return replayPlayer(replay);
}

import type { GameApi, Replay, ReplayPlayer } from "@/api/types";
import { ready } from "@/api/core";
import { fakeApi } from "@/api/fakeApi";
import { replayPlayer } from "@/api/replayPlayer";
import { serverApi } from "@/api/server";

export type * from "@/api/types";
export { ApiError } from "@/api/errors";
export { scoreTotal } from "@/api/score";

let api: GameApi | null = null;

// 화면은 이 접근자로만 GameApi를 얻는다. 브라우저 전용: 서버 렌더링에서 부르면 요청들이 가짜 서버 하나를 같이 쓰게 된다.
export function getGameApi(): GameApi {
  if (typeof window === "undefined") throw new Error("getGameApi()는 브라우저(클라이언트 컴포넌트)에서만 부른다");
  api ??= process.env.NEXT_PUBLIC_GAME_API === "fake" ? fakeApi() : serverApi();
  return api;
}

// 예외 접근자: 리플레이 재생은 서버 끝점이 아니라 브라우저의 결정론 코어가 한다(규칙 코어의 WASM 빌드). 자료는 GameApi.replay()로 받는다.
// 판이 다르거나 기록이 맞지 않으면, 또는 코어를 싣지 못하면 ApiError("unavailable")로 거부된다.
export async function openReplay(replay: Replay): Promise<ReplayPlayer> {
  const asked = structuredClone(replay);
  await ready();
  return replayPlayer(asked);
}

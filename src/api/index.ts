import type { GameApi } from "@/api/types";
import { getAutoSignIn, getDelay } from "@/api/dev";
import { devClient } from "@/api/fake/seed";

export type * from "@/api/types";
export { ApiError } from "@/api/errors";

let api: GameApi | null = null;

// 화면은 이 접근자로만 GameApi를 얻는다. 브라우저 전용: 서버 렌더링에서 부르면 요청들이 가짜 서버 하나를 같이 쓰게 된다.
export function getGameApi(): GameApi {
  if (typeof window === "undefined") throw new Error("getGameApi()는 브라우저(클라이언트 컴포넌트)에서만 부른다");
  api ??= devClient(getDelay(), getAutoSignIn());
  return api;
}

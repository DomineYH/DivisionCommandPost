import type { GameApi, Replay, ReplayPlayer, Unsubscribe } from "@/api/types";
import { ready } from "@/api/core";
import { getAutoSignIn, getDelay } from "@/api/dev";
import { devClient } from "@/api/fake/seed";
import { replayPlayer } from "@/api/replayPlayer";

export type * from "@/api/types";
export { ApiError } from "@/api/errors";
export { scoreTotal } from "@/api/score";

let api: GameApi | null = null;

// 화면은 이 접근자로만 GameApi를 얻는다. 브라우저 전용: 서버 렌더링에서 부르면 요청들이 가짜 서버 하나를 같이 쓰게 된다.
export function getGameApi(): GameApi {
  if (typeof window === "undefined") throw new Error("getGameApi()는 브라우저(클라이언트 컴포넌트)에서만 부른다");
  api ??= afterCore(getAutoSignIn());
  return api;
}

// 코어가 실린 뒤에 가짜 서버를 만들어 넘기는 대리 객체. 가짜 서버와 함께 사라진다(M3).
function afterCore(signedIn: boolean): GameApi {
  let client: GameApi | null = null;
  const waiting = new Set<(c: GameApi) => void>(); // 서버가 생기기 전의 구독

  async function connect(): Promise<GameApi> {
    await ready();
    if (!client) {
      client = devClient(getDelay(), signedIn);
      for (const subscribe of waiting) subscribe(client);
      waiting.clear();
    }
    return client;
  }

  const onNotify: GameApi["onNotify"] = (channel, cb) => {
    if (client) return client.onNotify(channel, cb);
    const asked = structuredClone(channel);
    let off: Unsubscribe = () => void waiting.delete(subscribe);
    const subscribe = (c: GameApi) => {
      off = c.onNotify(asked, cb);
    };
    waiting.add(subscribe);
    connect().catch(() => {}); // 실패는 요청이 알린다. 구독은 남아 다음 시도에 걸린다
    return () => off();
  };

  return new Proxy({ onNotify } as GameApi, {
    get(own, name: keyof GameApi | "then") {
      if (name === "onNotify") return own.onNotify;
      if (name === "then") return undefined; // await해도 Promise로 보이지 않게
      return async (...args: unknown[]) => {
        const asked = structuredClone(args); // 기다리는 동안 화면이 고쳐도 부른 때의 값이 간다
        const c = await connect();
        return (c[name] as (...a: unknown[]) => unknown)(...asked);
      };
    },
  });
}

// 예외 접근자: 리플레이 재생은 서버 끝점이 아니라 브라우저의 결정론 코어가 한다(규칙 코어의 WASM 빌드). 자료는 GameApi.replay()로 받는다.
// 판이 다르거나 기록이 맞지 않으면, 또는 코어를 싣지 못하면 ApiError("unavailable")로 거부된다.
export async function openReplay(replay: Replay): Promise<ReplayPlayer> {
  const asked = structuredClone(replay);
  await ready();
  return replayPlayer(asked);
}

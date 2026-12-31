import { ready } from "@/api/core";
import { ApiError } from "@/api/errors";
import type { GameApi, Unsubscribe } from "@/api/types";

// 코어가 실린 뒤에 가짜 서버를 만들어 넘기는 대리 객체. 가짜 서버와 함께 사라진다.
export function fakeApi(): GameApi {
  let client: GameApi | null = null;
  const waiting = new Set<(c: GameApi) => void>(); // 서버가 생기기 전의 구독

  async function connect(): Promise<GameApi> {
    // 비교와 import가 한 식 안에 있어야 한다. if로 먼저 던지면 다른 값의 빌드에도 가짜 서버가 남는다(scripts/check-bundle.sh)
    const load = process.env.NEXT_PUBLIC_GAME_API === "fake" ? () => Promise.all([import("@/api/fake/seed"), import("@/api/dev"), ready()]) : null;
    if (!load) throw new ApiError("unavailable");
    const [{ devClient }, dev] = await load();
    if (!client) {
      client = devClient(dev.getDelay(), dev.getAutoSignIn());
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

// 지휘 방식 적용은 정확히 한 번(#26 outbox와 같은 규칙): 응답을 잃은 뒤 창의 탭을 바꿔(폼 상태가 사라져) 같은 초안을 다시 적용해도
// 같은 id로 가서 서버가 한 번만 반영한다. 개발용 GameApi를 그대로 쓰고 control을 감싸 응답만 버린다(outbox.test.ts와 같은 방식)
import { afterEach, expect, test, vi } from "vitest";
import type { CommandId, ControlRequest, GameApi, MatchId, SideCommandSetup } from "@/api";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
});

const VERSUS = "versus" as MatchId;
const manual: SideCommandSetup = { mode: "manual" };

// 지연 3초로 시작한 브라우저 클라이언트(친선전 versus). 매 적용의 id를 적어 둔다
async function start() {
  vi.useFakeTimers();
  const data = new Map([["dcp.dev.signIn", "1"], ["dcp.dev.delaySec", "3"]]);
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
  const api: GameApi = (await import("@/api")).getGameApi();
  // box도 같은 모듈 묶음에서 읽는다(resetModules 뒤 ApiError 클래스가 하나가 되게)
  const { createSetupBox } = await import("@/components/battle/command/setupBox");
  vi.advanceTimersByTime(5_250);
  expect((await api.sync(VERSUS)).phase).toBe("battle");
  const sent: CommandId[] = [];
  const send = (req: ControlRequest) => (sent.push(req.id), api.control(VERSUS, req));
  let n = 0;
  return { box: createSetupBox(() => `setup-${++n}` as CommandId), send, sent };
}

test("a lost response, a tab switch and applying the same draft again send the same id, and the server applies it once", async () => {
  const { box, send, sent } = await start();
  const lossy = async (req: ControlRequest) => {
    await send(req); // 서버는 받았다
    throw new Error("response lost");
  };
  await expect(box.apply(lossy, manual)).rejects.toThrow("response lost");
  // 탭 전환: 폼은 언마운트되고 남은 것은 전투 화면이 가진 box뿐이다
  vi.advanceTimersByTime(500);
  const again = await box.apply(send, manual);
  expect(sent).toEqual(["setup-1", "setup-1"]);
  // 서버가 처음 접수한 것을 돌려준다: 반영 시각이 그대로라 남은 시간이 500ms 줄었다(새 접수라면 3000)
  expect(again).toEqual({ id: "setup-1", accepted: true, appliesInMs: 2500 });

  // 응답을 받은 뒤의 적용은 새 id다
  await box.apply(send, manual);
  expect(sent.at(-1)).toBe("setup-2");
});

test("a different draft after a lost response gets a new id; a refusal from the server is not kept", async () => {
  const { box, send, sent } = await start();
  await expect(box.apply(() => Promise.reject(new Error("request failed")), manual)).rejects.toThrow();
  await box.apply(send, { mode: "builtin" });
  expect(sent).toEqual(["setup-2"]);

  // 키가 없어 서버가 거절한 초안은 남기지 않는다: 다시 적용하면 새 id다
  const external: SideCommandSetup = { mode: "external", provider: "anthropic", model: "claude-opus-5-5", effort: "medium", intervalMin: 30, callCap: 72, tokenCap: 400_000 };
  await expect(box.apply(send, external)).rejects.toMatchObject({ name: "ApiError", code: "key_missing" });
  await expect(box.apply(send, external)).rejects.toMatchObject({ name: "ApiError", code: "key_missing" });
  expect(sent).toEqual(["setup-2", "setup-3", "setup-4"]);
});

// 수용 기준 4: 지연 3초에서도 명령이 사라지거나 두 번 반영되지 않는다. 화면의 보낸 함 규칙(settle)을 개발용 GameApi에 물려 확인한다.
import { afterEach, expect, test, vi } from "vitest";
import type { BattleSync, Command, CommandId, GameApi, MatchId } from "@/api";
import { settle } from "@/components/battle/orders";
import { neighbors } from "@/components/map/hex";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
});

const DEMO = "demo" as MatchId;

// 개발 설정의 지연 3초(localStorage dcp.dev.delaySec)로 시작한 브라우저 클라이언트
async function api3(): Promise<GameApi> {
  vi.useFakeTimers();
  const data = new Map([["dcp.dev.signIn", "1"], ["dcp.dev.delaySec", "3"]]);
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
  return (await import("@/api")).getGameApi();
}

test.each([
  ["the first response is lost", "lost"],
  ["the first request never reaches the server", "failed"],
] as const)("with a 3 s delay a command applies exactly once when %s", async (_, trouble) => {
  const api = await api3();
  vi.advanceTimersByTime(5_250);
  const first = (await api.sync(DEMO)) as BattleSync;
  const map = await api.map(first.mapId);
  const unit = first.myUnits.find((u) => u.branch === "inf" && u.status === "ok" && u.order.type === "hold")!;
  const to = neighbors(unit.hex, map.width, map.height).find((h) => ["plain", "hill"].includes(map.terrain[h.r * map.width + h.q]))!;
  const move: Command = { id: "cmd-1" as CommandId, unitId: unit.id, type: "move", to };
  let outbox: Command[] = [move];
  // 화면의 폴링과 같다: 1초마다 sync에 보낸 함에 남은 명령을 싣고, 응답의 acks로만 지운다
  const poll = async (trouble?: "lost" | "failed") => {
    if (trouble === "failed") return null;
    const r = (await api.sync(DEMO, { commands: outbox })) as BattleSync;
    if (trouble !== "lost") outbox = settle(outbox, r.acks).left;
    return r;
  };
  await poll(trouble);
  expect(outbox).toEqual([move]);
  vi.advanceTimersByTime(1000);
  const second = (await poll())!;
  expect(outbox).toEqual([]);
  // 다시 보낸 같은 id는 처음 접수의 반영 시각을 지킨다: 새 명령이었다면 3000이다
  expect(second.acks).toEqual([{ id: move.id, accepted: true, appliesInMs: trouble === "lost" ? 2000 : 3000 }]);
  expect(second.pending.map((p) => p.command.id)).toEqual([move.id]);
  expect(second.myUnits.find((u) => u.id === unit.id)!.order).toEqual({ type: "hold" });
  vi.advanceTimersByTime(3000);
  const last = (await poll())!;
  expect(last.pending).toEqual([]);
  expect(last.events.filter((e) => e.kind === "command_failed")).toEqual([]);
  expect(last.myUnits.find((u) => u.id === unit.id)!.order).toEqual({ type: "move", to });
});

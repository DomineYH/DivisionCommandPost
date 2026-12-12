// 수용 기준 4: 지연 1초·3초에서 명령이 사라지거나 두 번 반영되지 않는다. 화면이 쓰는 보낸 함(outbox.ts)을 개발용 GameApi에 물려 돌린다.
import { afterEach, expect, test, vi } from "vitest";
import type { BattleSync, Command, CommandId, GameApi, MatchId, PendingCommand, SyncRequest } from "@/api";
import { createOutbox, queueOf } from "@/components/battle/outbox";
import { neighbors } from "@/components/map/hex";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
});

const DEMO = "demo" as MatchId;

// 개발 설정의 지연(localStorage dcp.dev.delaySec)으로 시작한 브라우저 클라이언트와 demo 전투의 쉬는 보병 하나
async function start(delaySec: 1 | 3) {
  vi.useFakeTimers();
  const data = new Map([["dcp.dev.signIn", "1"], ["dcp.dev.delaySec", String(delaySec)]]);
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
  const api: GameApi = (await import("@/api")).getGameApi();
  vi.advanceTimersByTime(5_250);
  const first = (await api.sync(DEMO)) as BattleSync;
  const map = await api.map(first.mapId);
  const unit = first.myUnits.find((u) => u.branch === "inf" && u.status === "ok" && u.order.type === "hold")!;
  const to = neighbors(unit.hex, map.width, map.height).find((h) => ["plain", "hill"].includes(map.terrain[h.r * map.width + h.q]))!;
  const send = (req?: SyncRequest) => api.sync(DEMO, req);
  return { api, unit, to, send };
}

test.each([
  [1, "the first response is lost"],
  [1, "the first request never reaches the server"],
  [3, "the first response is lost"],
  [3, "the first request never reaches the server"],
] as const)("with a %i s delay a command applies exactly once when %s", async (delaySec, trouble) => {
  const { unit, to, send } = await start(delaySec);
  const lost = trouble === "the first response is lost";
  const box = createOutbox();
  const move: Command = { id: "cmd-1" as CommandId, unitId: unit.id, type: "move", to };
  box.add([move]);

  const broken = async (req?: SyncRequest) => {
    if (lost) await send(req);
    throw new Error("network");
  };
  await expect(box.sync(broken)).rejects.toThrow("network");
  expect(box.commands).toEqual([move]);

  vi.advanceTimersByTime(500);
  const { response, rejected } = await box.sync(send);
  const second = response as BattleSync;
  expect(box.commands).toEqual([]);
  expect(rejected).toEqual([]);
  // 다시 보낸 같은 id는 처음 접수의 반영 시각을 지킨다: 서버가 처음 본 것이 이번이면 지연 전체다
  const ms = delaySec * 1000;
  expect(second.acks).toEqual([{ id: move.id, accepted: true, appliesInMs: lost ? ms - 500 : ms }]);
  expect(second.pending.map((p) => p.command.id)).toEqual([move.id]);
  expect(second.myUnits.find((u) => u.id === unit.id)!.order).toEqual({ type: "hold" });

  vi.advanceTimersByTime(ms);
  const last = (await box.sync(send)).response as BattleSync;
  expect(last.pending).toEqual([]);
  expect(last.events.filter((e) => e.kind === "command_failed")).toEqual([]);
  expect(last.myUnits.find((u) => u.id === unit.id)!.order).toEqual({ type: "move", to });
});

test("overlapping syncs report a rejected command once and keep later commands", async () => {
  const { unit, to, send } = await start(3);
  const box = createOutbox();
  const bad: Command = { id: "cmd-bad" as CommandId, unitId: unit.id, type: "fire", at: to };
  box.add([bad]);
  // 알림과 폴링이 겹쳐 두 sync가 같은 명령을 싣고 간다: 두 응답 모두 같은 거부 ack를 가져온다
  const [a, b] = await Promise.all([box.sync(send), box.sync(send)]);
  expect(a.response.acks).toEqual([{ id: bad.id, accepted: false, reason: "wrong_branch" }]);
  expect(b.response.acks).toEqual(a.response.acks);
  expect([...a.rejected, ...b.rejected]).toEqual([{ command: bad, reason: "wrong_branch" }]);
  expect(box.commands).toEqual([]);

  // 응답을 기다리는 동안 더한 명령은 그 응답에 ack가 없으니 남는다
  const move: Command = { id: "cmd-2" as CommandId, unitId: unit.id, type: "move", to };
  const pendingSync = box.sync(send);
  box.add([move]);
  await pendingSync;
  expect(box.commands).toEqual([move]);
});

test("the queue counts a command once when the server already holds it", () => {
  const cmd = (id: string): Command => ({ id: id as CommandId, unitId: "u1" as Command["unitId"], type: "stop" });
  const held: PendingCommand[] = [{ command: cmd("a"), appliesInMs: 2000 }];
  expect(queueOf([cmd("a"), cmd("b")], held)).toEqual({ sending: [cmd("b")], pending: held, count: 2 });
  expect(queueOf([], [])).toEqual({ sending: [], pending: [], count: 0 });
});

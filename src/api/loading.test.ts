// getGameApi()는 동기다. 코어가 실리는 동안의 호출과 구독이 어떻게 되는지 본다 (#49).
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/api/errors";
import type { Channel, GameApi, MatchId, Replay, SyncRequest } from "@/api/types";

const DEMO = "demo" as MatchId;
const channel: Channel = { kind: "match", matchId: DEMO };

let load: { done: () => void; fail: () => void }[]; // ready()를 부른 차례대로
let subscribers: (() => void)[];
const server = { sync: vi.fn(), session: vi.fn() };
const devClient = vi.fn();
const setServerDelay = vi.fn();

beforeEach(() => {
  load = [];
  subscribers = [];
  vi.clearAllMocks();
  server.sync.mockImplementation(async (_: MatchId, req: SyncRequest) => structuredClone(req));
  server.session.mockResolvedValue(null);
  devClient.mockImplementation(() => ({
    ...server,
    onNotify: (_: Channel, cb: () => void) => {
      subscribers.push(cb);
      return () => void (subscribers = subscribers.filter((x) => x !== cb));
    },
  }));
  let loaded = false;
  vi.doMock("@/api/core", () => ({
    ready: () =>
      loaded
        ? Promise.resolve()
        : new Promise<void>((resolve, reject) => {
            load.push({ done: () => resolve(void (loaded = true)), fail: () => reject(new ApiError("unavailable")) });
          }),
  }));
  vi.doMock("@/api/fake/seed", () => ({ devClient, liveServer: () => (devClient.mock.calls.length ? { setDelay: setServerDelay } : null) }));
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("@/api/core");
  vi.doUnmock("@/api/fake/seed");
  vi.resetModules();
});

const open = async (): Promise<GameApi> => (await import("@/api")).getGameApi();
const settle = () => new Promise((r) => setTimeout(r));
const finishLoading = () => load.forEach((l) => l.done());

test("calls made while the core loads wait for it and share one server", async () => {
  const api = await open();
  const calls = [api.session(), api.sync(DEMO, { since: "1" as never }), api.session()];
  await settle();
  expect(devClient).not.toHaveBeenCalled();
  finishLoading();
  expect(await Promise.all(calls)).toEqual([null, { since: "1" }, null]);
  await api.session();
  expect(devClient).toHaveBeenCalledTimes(1);
});

test("a request is sent as it was when the call was made", async () => {
  const api = await open();
  const req = { since: "1" };
  const call = api.sync(DEMO, req as never);
  req.since = "2";
  finishLoading();
  expect(await call).toEqual({ since: "1" });
});

test("subscribe, unsubscribe and subscribe again while the core loads: one subscription is left, and it can be ended", async () => {
  const api = await open();
  const [first, second] = [vi.fn(), vi.fn()];
  const offFirst = api.onNotify(channel, first);
  offFirst();
  const offSecond = api.onNotify(channel, second);
  finishLoading();
  await settle();
  expect(subscribers).toEqual([second]);
  offFirst();
  expect(subscribers).toEqual([second]);
  offSecond();
  expect(subscribers).toEqual([]);
});

test("after the core is loaded a subscription starts and ends at once", async () => {
  const api = await open();
  const call = api.session();
  finishLoading();
  await call;
  const off = api.onNotify(channel, vi.fn());
  expect(subscribers).toHaveLength(1);
  off();
  expect(subscribers).toEqual([]);
});

test("a failed load rejects the waiting calls as unavailable; the next call loads again and keeps the subscription, once", async () => {
  const api = await open();
  const cb = vi.fn();
  api.onNotify(channel, cb);
  const calls = [api.session(), api.sync(DEMO)];
  load.forEach((l) => l.fail());
  for (const r of await Promise.allSettled(calls)) expect(r).toMatchObject({ status: "rejected", reason: { code: "unavailable" } });
  expect(devClient).not.toHaveBeenCalled();
  const retry = api.session();
  finishLoading();
  expect(await retry).toBeNull();
  await settle();
  expect(devClient).toHaveBeenCalledTimes(1);
  expect(subscribers).toEqual([cb]);
});

test("a delay chosen before the server exists is only stored, and the server starts with it", async () => {
  const api = await open();
  const dev = await import("@/api/dev");
  dev.setDelay(3);
  expect(setServerDelay).not.toHaveBeenCalled();
  const call = api.session();
  finishLoading();
  await call;
  expect(devClient).toHaveBeenCalledExactlyOnceWith(3, false);
  dev.setDelay(0);
  expect(setServerDelay).toHaveBeenCalledExactlyOnceWith(0);
});

test("openReplay waits for the core too and rejects as unavailable when it does not load", async () => {
  const { openReplay } = await import("@/api");
  const opened = openReplay({ ruleVersion: "none" } as Replay);
  await settle();
  expect(load).toHaveLength(1);
  load[0].fail();
  await expect(opened).rejects.toMatchObject({ code: "unavailable", detail: undefined });
});

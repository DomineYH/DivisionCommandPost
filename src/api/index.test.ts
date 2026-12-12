import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
});

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

test("getGameApi throws when called during server rendering", async () => {
  const { getGameApi } = await import("@/api");
  expect(() => getGameApi()).toThrow();
});

test("by default the browser client starts signed out", async () => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", memoryStorage());
  const { getGameApi } = await import("@/api");
  const api = getGameApi();
  expect(await api.session()).toBeNull();
  await expect(api.sync("demo" as never)).rejects.toMatchObject({ code: "unauthenticated" });
});

test("with the dev sign-in switch on it starts as the dev user, who already has a display name", async () => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", memoryStorage());
  const dev = await import("@/api/dev");
  expect(dev.getAutoSignIn()).toBe(false);
  dev.setAutoSignIn(true);
  expect(dev.getAutoSignIn()).toBe(true);
  const api = (await import("@/api")).getGameApi();
  expect(await api.session()).toEqual({ userId: expect.any(String), displayName: expect.any(String) });
  dev.setAutoSignIn(false);
  expect(dev.getAutoSignIn()).toBe(false);
});

test("in the browser it returns one seeded client: the demo battle syncs straight away", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", memoryStorage({ "dcp.dev.signIn": "1" }));
  const { getGameApi } = await import("@/api");
  const api = getGameApi();
  expect(getGameApi()).toBe(api);
  const r = await api.sync("demo" as never);
  expect(r).toMatchObject({ matchId: "demo", phase: "battle", mySide: "attacker", kind: "solo" });
  expect((await api.openRooms()).length).toBeGreaterThan(0);
  expect((await api.catalog()).factions).toHaveLength(4);
});

// 시간 대부분은 setDelay가 시드된 경기 전부를 옛 지연으로 따라잡는 데 쓴다(past-1의 180분 전투 등). 부하 때를 위해 한도를 넉넉히 준다
test("the dev delay setting is stored and changes the live server; bad stored values fall back to 1 s", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {});
  const storage = memoryStorage({ "dcp.dev.delaySec": "7", "dcp.dev.signIn": "1" });
  vi.stubGlobal("localStorage", storage);
  const { getGameApi } = await import("@/api");
  const dev = await import("@/api/dev");
  expect(dev.getDelay()).toBe(1);
  const api = getGameApi();
  vi.advanceTimersByTime(5_250);
  const ack = async (id: string) =>
    (await api.sync("demo" as never, { commands: [{ id: id as never, unitId: "attacker-1" as never, type: "stop" }] })).acks[0];
  expect(await ack("a")).toMatchObject({ appliesInMs: 1000 });
  dev.setDelay(3);
  expect(storage.data.get("dcp.dev.delaySec")).toBe("3");
  expect(dev.getDelay()).toBe(3);
  expect(await ack("b")).toMatchObject({ appliesInMs: 3000 });
}, 30_000);

test("dev.ts exposes only the delay and sign-in settings, not the fake server (F-7)", async () => {
  expect(Object.keys(await import("@/api/dev")).sort()).toEqual(["DELAYS", "getAutoSignIn", "getDelay", "setAutoSignIn", "setDelay"]);
});

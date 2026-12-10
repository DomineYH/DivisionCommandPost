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

test("in the browser it returns one seeded client: the demo battle syncs straight away", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", memoryStorage());
  const { getGameApi } = await import("@/api");
  const api = getGameApi();
  expect(getGameApi()).toBe(api);
  const r = await api.sync("demo" as never);
  expect(r).toMatchObject({ matchId: "demo", phase: "battle", mySide: "attacker", kind: "solo" });
  expect((await api.openRooms()).length).toBeGreaterThan(0);
  expect((await api.catalog()).factions).toHaveLength(4);
});

test("the dev delay setting is stored and changes the live server; bad stored values fall back to 1 s", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {});
  const storage = memoryStorage({ "dcp.dev.delaySec": "7" });
  vi.stubGlobal("localStorage", storage);
  const { getGameApi } = await import("@/api");
  const dev = await import("@/api/dev");
  expect(dev.getDelay()).toBe(1);
  const api = getGameApi();
  vi.advanceTimersByTime(5_250);
  const ack = async (id: string) =>
    (await api.sync("demo" as never, { commands: [{ id: id as never, unitId: "atk-1" as never, type: "stop" }] })).acks[0];
  expect(await ack("a")).toMatchObject({ appliesInMs: 1000 });
  dev.setDelay(3);
  expect(storage.data.get("dcp.dev.delaySec")).toBe("3");
  expect(dev.getDelay()).toBe(3);
  expect(await ack("b")).toMatchObject({ appliesInMs: 3000 });
});

test("dev.ts exposes only the delay setting, not the fake server (F-7)", async () => {
  expect(Object.keys(await import("@/api/dev")).sort()).toEqual(["DELAYS", "getDelay", "setDelay"]);
});

import { afterEach, expect, test, vi } from "vitest";

const read = async (build: string) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_GAME_API", build);
  return (await import("@/components/features")).features;
};
afterEach(() => vi.unstubAllEnvs());

test("the real server has solo matches against the built-in AI, and nothing else yet", async () => {
  expect(await read("")).toEqual({ kinds: ["solo"], modes: ["manual", "builtin"], rooms: false, queue: false, keys: false });
});

test("the fake server has everything", async () => {
  expect(await read("fake")).toEqual({
    kinds: ["ranked", "friendly", "practice", "league", "solo"], modes: ["manual", "builtin", "external"], rooms: true, queue: true, keys: true,
  });
});

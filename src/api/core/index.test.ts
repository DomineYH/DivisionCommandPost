import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { versions } from "@/api/core";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("@/api/core/pkg/rules_wasm");
  vi.resetModules();
});

test("the setup file loads the WASM build: its versions are those of the rules core", () => {
  expect(versions()).toEqual({ rule: "core-2", data: expect.stringMatching(/^[0-9a-f]{64}$/), stateFormat: 2 });
});

// 아직 싣지 않은 글루를 새로 얻는다. 나머지는 실제 글루 그대로다
let copies = 0;
async function unloadedCore() {
  const glue = new URL(`./pkg/rules_wasm.js?copy=${copies++}`, import.meta.url).href;
  vi.resetModules();
  vi.doMock("@/api/core/pkg/rules_wasm", () => import(/* @vite-ignore */ glue));
  return import("@/api/core");
}
const wasm = () => new Response(readFileSync(new URL("./pkg/rules_wasm_bg.wasm", import.meta.url)), { headers: { "Content-Type": "application/wasm" } });

test("ready() fetches the .wasm once, however many calls wait for it", async () => {
  const fetch = vi.fn(async () => wasm());
  vi.stubGlobal("fetch", fetch);
  const core = await unloadedCore();
  expect(() => core.versions()).toThrow();
  await Promise.all([core.ready(), core.ready()]);
  await core.ready();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(core.versions().rule).toBe("core-2");
});

test("a failed load rejects as unavailable and the next call tries again (H10)", async () => {
  const fetch = vi.fn(async () => wasm()).mockRejectedValueOnce(new TypeError("network"));
  vi.stubGlobal("fetch", fetch);
  const core = await unloadedCore();
  await expect(core.ready()).rejects.toMatchObject({ name: "ApiError", code: "unavailable" });
  await core.ready();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(core.versions().rule).toBe("core-2");
});

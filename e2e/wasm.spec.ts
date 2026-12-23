import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ko } from "@/messages/ko";

const pkg = (file: string) => readFileSync(`src/api/core/pkg/${file}`);

test("the app loads the WASM build of the rules core and shows its screens as before (#49)", async ({ page }) => {
  const loaded = page.waitForResponse((r) => r.url().endsWith(".wasm"));
  await page.goto("/settings");
  const response = await loaded;
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/wasm");
  const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  expect(sha256(await response.body())).toBe(sha256(pkg("rules_wasm_bg.wasm")));
  await expect(page.getByRole("textbox", { name: ko.account.name.label })).toHaveValue("칠곡의밤"); // 가짜 서버의 응답

});

// 앱이 실제로 코어로 싸우고 재생하는지: 끝난 전투의 리플레이 기록을 본다. 가짜 서버는 응답을 JSON.stringify로 건네므로 그 자리에서 읽는다.
test("an ended battle's record is the core's: its rule version and its 64-digit state hash (#49)", async ({ page }) => {
  await page.addInitScript(() => {
    const stringify = JSON.stringify;
    JSON.stringify = function (this: JSON, v: unknown, ...rest: never[]) {
      const text = stringify.call(this, v, ...rest);
      if (v && typeof v === "object" && "endHash" in v) document.documentElement.dataset.record ??= text;
      return text;
    } as typeof JSON.stringify;
  });
  await page.goto("/replay?match=past-1");
  await expect(page.locator("output").filter({ hasText: ko.replay.clock(0, 180) })).toBeVisible();
  const record = JSON.parse((await page.locator("html").getAttribute("data-record"))!);
  expect(record).toMatchObject({ matchId: "past-1", ruleVersion: "core-3", duration: 180, endHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
});

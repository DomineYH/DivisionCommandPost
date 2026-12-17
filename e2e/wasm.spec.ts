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

  // 이 브라우저가 앱이 준 그 파일에서 판을 읽는다. 앱은 전역을 열지 않으므로 글루를 시험이 따로 들고 간다
  const glue = `data:text/javascript;base64,${pkg("rules_wasm.js").toString("base64")}`;
  const versions = await page.evaluate(`import(${JSON.stringify(glue)}).then(async (core) => {
    await core.default({ module_or_path: ${JSON.stringify(response.url())} });
    return JSON.parse(core.versions());
  })`);
  expect(versions).toMatchObject({ rule: "core-2", stateFormat: 2 });
});

import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.replay;
// 기대값은 가짜 서버의 고정 자료다(src/api/fake/seed.ts의 past-1): 개발 사용자가 방어측(국군), 양측 내장 AI의 180분 전투, 시간 종료.
const clock = (page: Page) => page.locator("output").filter({ hasText: /분 \/ 180분$/ });
const minute = async (page: Page) => Number((await clock(page).textContent())!.split("분")[0]);
const canvas = (page: Page) => page.getByRole("img", { name: ko.map.label }).locator("canvas");

test("RK-3: an ended battle opens from its result and replays from its record, with play, pause, speed, seek and the three views", async ({ page }) => {
  test.slow(); // 여러 단계를 도는 긴 흐름: 부하가 큰 기계에서 시간 한도만 늘린다(단언·기대 범위는 그대로)
  await page.goto("/result?match=past-1");
  await page.getByRole("link", { name: ko.result.replay }).click();
  await expect(page).toHaveURL("/replay?match=past-1");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t.title);
  await expect(canvas(page)).toBeVisible({ timeout: 20_000 });
  await expect(clock(page)).toHaveText(t.clock(0, 180));

  const speeds = page.getByRole("group", { name: t.speed });
  await speeds.getByRole("button", { name: t.speedLabel(60) }).click();
  await expect(speeds.getByRole("button", { name: t.speedLabel(60) })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: t.play }).click();
  await expect.poll(() => minute(page)).toBeGreaterThan(5);
  await page.getByRole("button", { name: t.pause }).click();
  const paused = await minute(page);
  await page.waitForTimeout(500);
  expect(await minute(page)).toBe(paused);

  // 시간 막대로 옮겨 가기: 앞으로, 뒤로
  const bar = page.getByRole("slider", { name: t.timeline });
  await bar.fill("150");
  await expect(clock(page)).toHaveText(t.clock(150, 180));
  await bar.fill("40");
  await expect(clock(page)).toHaveText(t.clock(40, 180));

  // AI 명령 기록: 내 진영(방어측 내장 AI)이 40분까지 낸 명령만
  const log = page.getByRole("table", { name: t.aiLog });
  await expect(log.getByRole("row").nth(1)).toBeVisible();
  const ats = (await log.getByRole("row").locator("td:first-child").allTextContents()).map(Number);
  expect(ats.length).toBeGreaterThan(0);
  expect(Math.max(...ats)).toBeLessThanOrEqual(40);
  await expect(log.getByRole("cell", { name: ko.replay.commanders.builtin }).first()).toBeVisible();

  // 시야 전환: 세 시야가 서로 다른 그림이다(진영 시야는 안개와 접촉, 전체는 양측 부대)
  const views = page.getByRole("group", { name: t.view });
  const shots: Buffer[] = [];
  for (const v of [t.views.all, t.views.mine, t.views.theirs]) {
    await views.getByRole("button", { name: v }).click();
    await expect(views.getByRole("button", { name: v })).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(300);
    shots.push(await canvas(page).screenshot());
  }
  expect(shots[0].equals(shots[1])).toBe(false);
  expect(shots[1].equals(shots[2])).toBe(false);

  // 끝까지 가면 끝난 까닭과 점수. 진영 시야의 점수는 그 진영이 본 값이고, 전체 시야는 결과 화면과 같은 7 : 4(F-1)
  await bar.fill("180");
  await expect(page.getByText(t.ended(ko.result.endReasons.time))).toBeVisible();
  await expect(page.getByText(t.endDiffers)).toHaveCount(0); // 끝 해시가 같은 기록에는 경고가 없다(#78)
  const score = page.getByRole("region", { name: t.score });
  await expect(score.getByText(t.scoreSeen)).toBeVisible();
  await views.getByRole("button", { name: t.views.all }).click();
  await expect(score.getByRole("definition")).toHaveText(["4", "7"]);
  await expect(score.getByText(t.scoreSeen)).toHaveCount(0);
});

test("F-2: playing to the end stops, and moving the bar back afterwards does not start playing again", async ({ page }) => {
  await page.goto("/replay?match=past-1");
  await expect(canvas(page)).toBeVisible({ timeout: 20_000 });
  const bar = page.getByRole("slider", { name: t.timeline });
  await bar.fill("170");
  await page.getByRole("group", { name: t.speed }).getByRole("button", { name: t.speedLabel(60) }).click();
  await page.getByRole("button", { name: t.play }).click();
  await expect(clock(page)).toHaveText(t.clock(180, 180));
  // 끝에서는 재생이 꺼진다: 늦게 처리된 클릭이 0분부터 다시 돌리지 않는다(F-1)
  await expect(page.getByRole("button", { name: t.play })).toBeDisabled();
  await bar.fill("100");
  // 다시 돌기 시작했다면 1.5초 안에 ×60으로 시각이 움직이거나 버튼이 '멈춤'으로 바뀐다
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(300);
    expect(await clock(page).textContent()).toBe(t.clock(100, 180));
    expect(await page.getByRole("button", { name: t.pause }).count()).toBe(0);
  }
});

// rev-r2 F-1: 재생 중에 막대로 끝까지 가도(End 키, 끝까지 끌어 놓기) 재생이 끝나고, 뒤로 옮겨도 다시 돌지 않는다
for (const how of ["End key", "drag"] as const)
  test(`F-2: moving the bar to the end while playing (${how}) stops, and moving it back stays stopped`, async ({ page }) => {
    await page.goto("/replay?match=past-1");
    await expect(canvas(page)).toBeVisible({ timeout: 20_000 });
    const bar = page.getByRole("slider", { name: t.timeline });
    await page.getByRole("group", { name: t.speed }).getByRole("button", { name: t.speedLabel(5) }).click();
    await page.getByRole("button", { name: t.play }).click();
    await expect.poll(() => minute(page)).toBeGreaterThan(0);
    if (how === "End key") await bar.press("End");
    else {
      const box = (await bar.boundingBox())!;
      await page.mouse.move(box.x + 4, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width + 20, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
    }
    await expect(clock(page)).toHaveText(t.clock(180, 180));
    await expect(page.getByRole("button", { name: t.play })).toBeDisabled();
    await bar.fill("100");
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(300);
      expect(await clock(page).textContent()).toBe(t.clock(100, 180));
      expect(await page.getByRole("button", { name: t.pause }).count()).toBe(0);
    }
  });

test("a battle still in progress has no replay yet", async ({ page }) => {
  await page.goto("/replay?match=demo");
  await expect(page.getByRole("alert").filter({ hasText: t.notReady })).toBeVisible();
});

test("C7: a record of the old TypeScript engine does not play; the screen says why (#49)", async ({ page }) => {
  // 가짜 서버는 응답을 JSON.stringify로 건넨다. 리플레이 기록의 판만 예전 것으로 바꾼다
  await page.addInitScript(() => {
    const stringify = JSON.stringify;
    JSON.stringify = function (this: JSON, v: unknown, ...rest: never[]) {
      return stringify.call(this, v && typeof v === "object" && "endHash" in v ? { ...v, ruleVersion: "demo-engine-1" } : v, ...rest);
    } as typeof JSON.stringify;
  });
  await page.goto("/replay?match=past-1");
  await expect(page.getByRole("alert").filter({ hasText: t.unavailable })).toBeVisible();
  await expect(clock(page)).toHaveCount(0);
});

test("#78: a record whose end hash differs plays to the end with a warning that stays, and the bar still moves", async ({ page }) => {
  // 위와 같은 길로 리플레이 기록의 끝 해시만 바꾼다
  await page.addInitScript(() => {
    const stringify = JSON.stringify;
    JSON.stringify = function (this: JSON, v: unknown, ...rest: never[]) {
      return stringify.call(this, v && typeof v === "object" && "endHash" in v ? { ...v, endHash: "0".repeat(64) } : v, ...rest);
    } as typeof JSON.stringify;
  });
  await page.goto("/replay?match=past-1");
  await expect(canvas(page)).toBeVisible({ timeout: 20_000 });
  const warning = page.getByRole("alert").filter({ hasText: t.endDiffers });
  const bar = page.getByRole("slider", { name: t.timeline });
  await bar.fill("170");
  await expect(clock(page)).toHaveText(t.clock(170, 180));
  await expect(warning).toHaveCount(0);
  await page.getByRole("group", { name: t.speed }).getByRole("button", { name: t.speedLabel(60) }).click();
  await page.getByRole("button", { name: t.play }).click();
  await expect(clock(page)).toHaveText(t.clock(180, 180));
  await expect(warning).toBeVisible();
  await bar.fill("100");
  await expect(clock(page)).toHaveText(t.clock(100, 180));
  await expect(page.getByText(t.ended(ko.result.endReasons.time))).toHaveCount(0);
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: t.play }).click();
  await expect.poll(() => minute(page)).toBeGreaterThan(100);
});

test("at 375px wide the replay can be watched without sideways overflow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/replay?match=past-1");
  await expect(canvas(page)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: t.play }).click();
  await expect.poll(() => minute(page)).toBeGreaterThan(0);
  await page.getByRole("button", { name: t.pause }).click();
  await expect(page.getByRole("slider", { name: t.timeline })).toBeVisible();
  for (const el of [page.locator("html"), page.getByRole("main")])
    expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  // 지도는 화면 높이의 60%를 지키고, 점수와 AI 명령 기록은 그 아래로 쌓여 페이지 스크롤로 본다
  expect((await page.getByRole("img", { name: ko.map.label }).boundingBox())!.height).toBeGreaterThanOrEqual(480);
  await page.getByRole("slider", { name: t.timeline }).fill("180");
  const log = page.getByRole("region", { name: t.aiLog });
  await log.scrollIntoViewIfNeeded();
  await expect(log).toBeInViewport();
  await expect(page.getByRole("region", { name: t.score })).toBeVisible();
});

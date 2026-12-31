import { expect, test } from "@playwright/test";
import { ko } from "@/messages/ko";
import { routes } from "@/routes";

const menu = routes.filter((r) => !r.hidden);

test("first screen loads", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ko.home.title);
});

test("common navigation reaches all nine screens", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: ko.nav.label });
  for (const r of [...menu.slice(1), menu[0]]) {
    const title = ko[r.titleKey].title;
    await nav.getByRole("link", { name: title, exact: true }).click();
    await expect(page).toHaveURL(r.path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  }
});

// 2: 375px에서 공통 셸(제목·메뉴·로그인 자리)이 옆으로 넘치지 않고 메뉴 항목이 모두 화면 안에 있다
test("at 375px wide the common shell does not overflow sideways and every menu link stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  const links = page.getByRole("navigation", { name: ko.nav.label }).getByRole("link");
  await expect(links).toHaveCount(menu.length);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // 메뉴가 줄을 바꿔도 상단 띠 안에 있고, 띠 아래 본문을 덮지 않는다
  const bar = (await page.getByRole("banner").boundingBox())!;
  for (const box of await Promise.all((await links.all()).map((l) => l.boundingBox()))) {
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    expect(box!.y + box!.height).toBeLessThanOrEqual(bar.y + bar.height);
  }
  const main = (await page.getByRole("main").boundingBox())!;
  expect(main.y).toBeGreaterThanOrEqual(bar.y + bar.height);
});

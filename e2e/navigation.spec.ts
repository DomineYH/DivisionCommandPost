import { expect, test } from "@playwright/test";
import { ko } from "@/messages/ko";
import { routes } from "@/routes";

test("first screen loads", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ko.home.title);
});

test("common navigation reaches all nine screens", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: ko.nav.label });
  for (const r of [...routes.slice(1), routes[0]]) {
    const title = ko[r.titleKey].title;
    await nav.getByRole("link", { name: title, exact: true }).click();
    await expect(page).toHaveURL(r.path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  }
});

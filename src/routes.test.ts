import { expect, test } from "vitest";
import { ko } from "@/messages/ko";
import { routes } from "@/routes";

// 배치는 /battle?match=의 한 단계다(19): 따로 된 /deploy 화면은 없다
test("the menu shows the nine screens at their fixed paths", () => {
  expect(routes.filter((r) => !r.hidden).map((r) => r.path)).toEqual([
    "/",
    "/lobby",
    "/army",
    "/battle",
    "/result",
    "/leaderboard",
    "/replay",
    "/units",
    "/settings",
  ]);
});

test("the screen of the e-mail link is outside the menu", () => {
  expect(routes.filter((r) => r.hidden).map((r) => r.path)).toEqual(["/auth/confirm"]);
});

test("every route has its own Korean title", () => {
  const titles = routes.map((r) => ko[r.titleKey].title);
  expect(new Set(titles).size).toBe(routes.length);
  for (const t of titles) expect(t).toMatch(/[가-힣]/);
});

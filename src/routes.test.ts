import { expect, test } from "vitest";
import { ko } from "@/messages/ko";
import { routes } from "@/routes";

test("routes cover the ten screens at their fixed paths", () => {
  expect(routes.map((r) => r.path)).toEqual([
    "/",
    "/lobby",
    "/army",
    "/deploy",
    "/battle",
    "/result",
    "/leaderboard",
    "/replay",
    "/units",
    "/settings",
  ]);
});

test("every route has its own Korean title", () => {
  const titles = routes.map((r) => ko[r.titleKey].title);
  expect(new Set(titles).size).toBe(routes.length);
  for (const t of titles) expect(t).toMatch(/[가-힣]/);
});

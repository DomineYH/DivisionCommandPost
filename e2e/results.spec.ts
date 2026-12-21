import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const r = ko.result;
const l = ko.leaderboard;
const signedOut = { storageState: { cookies: [], origins: [] } };

// 기대값은 가짜 서버의 고정 자료다(src/api/fake/seed.ts의 past-1, data.ts의 순위표·내 전적).
// past-1: 개발 사용자가 방어측으로 이긴 순위전(규칙 코어, 내장 AI 대 내장 AI 백마고지 180분, 시드 2). 목표 vp 7 + ⌊1043 ÷ 800⌋ = 8, 상대 3 + ⌊416 ÷ 800⌋ = 3.
const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const row = (page: Page, table: string, header: string) =>
  page.getByRole("table", { name: table }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: header, exact: true }) });

test("BT-6: the result shows score with breakdown, verdict, losses, point change and a replay link", async ({ page }) => {
  await page.goto("/result?match=past-1");
  await expect(h1(page)).toHaveText(r.title);
  await expect(page.getByText(`다부동 · ${ko.lobby.kinds.ranked} · ${r.board(l.boards.pvp)} · ${r.endReasons.time}`)).toBeVisible(); // 10: 로비 이름 + 순위표
  await expect(page.getByText(/^나 8\s*:\s*상대 3$/)).toBeVisible();
  await expect(page.getByRole("list", { name: r.verdictScale }).locator("[aria-current]")).toContainText(r.verdicts.win);

  const breakdown = page.getByRole("region", { name: r.breakdown });
  const cells = async (name: string) => breakdown.getByRole("row").filter({ hasText: name }).getByRole("cell").allTextContents();
  expect(await cells(r.objectives)).toEqual(["7", "3"]);
  expect(await cells(r.enemyLosses)).toEqual(["1", "0"]);
  expect(await cells(r.total)).toEqual(["8", "3"]);

  const losses = page.getByRole("region", { name: r.losses });
  expect(await losses.getByRole("row").filter({ hasText: r.me }).getByRole("cell").allTextContents()).toEqual(["416", "0"]);
  expect(await losses.getByRole("row").filter({ hasText: r.opponent }).getByRole("cell").allTextContents()).toEqual(["1,043", "0"]);

  const standing = page.getByRole("region", { name: r.standing });
  await expect(standing).toContainText("+3");
  await expect(standing).toContainText(l.boards.pvp);
  await expect(standing).toContainText(`${r.unranked} → ${r.unranked}`);

  await page.getByRole("link", { name: r.replay }).click();
  await expect(page).toHaveURL("/replay?match=past-1");
});

test("a battle still in progress has no result yet", async ({ page }) => {
  await page.goto("/result?match=demo");
  await expect(page.getByRole("status")).toHaveText(r.notEnded);
});

test.describe("signed out", () => {
  test.use(signedOut);

  test("RK-1, RK-2: three leaderboards with points, W·D·L and the ranking rules, without signing in", async ({ page }) => {
    await page.goto("/leaderboard");
    await expect(h1(page)).toHaveText(l.title);
    await expect(page.getByLabel(l.season)).toHaveValue("2026-4");

    const tabs = page.getByRole("tablist", { name: l.tabsLabel });
    await expect(tabs.getByRole("tab")).toHaveText([l.boards.pvp, l.boards.ai_league, l.boards.vs_builtin]);

    const first = (board: string) => page.getByRole("table", { name: board }).getByRole("row").nth(1).getByRole("cell");
    await expect(first(l.boards.pvp)).toHaveText(["1", /^백마고지/, "34", "11·1·3", "국군"]);

    await tabs.getByRole("tab", { name: l.boards.ai_league }).click();
    await expect(first(l.boards.ai_league)).toHaveText(["1", /^백마고지/, "31", "10·1·2", "국군", "Anthropic", "claude-opus-5-5", "높음", "72"]);
    await expect(page.getByText(l.leagueNote)).toBeVisible();

    await tabs.getByRole("tab", { name: l.boards.vs_builtin }).click();
    await expect(first(l.boards.vs_builtin)).toHaveText(["1", /^백마고지/, "34", "11·1·3", "국군"]);

    const rules = page.getByRole("region", { name: l.rules });
    for (const text of ["승 3 · 무 1 · 패 0", "10판 미만은 순위표에 오르지 않는다", "3개월", "하루 3판까지만 반영", "표시 이름만"])
      await expect(rules).toContainText(text);

    await page.getByLabel(l.season).selectOption("2026-3");
    await expect(page.getByLabel(l.season)).toHaveValue("2026-3");
    await expect(page.getByRole("table", { name: l.boards.vs_builtin })).toBeVisible();

    await expect(page.getByRole("region", { name: l.mine })).toContainText(l.signInForMine);
  });

  test("at 375px wide the leaderboards do not overflow sideways", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto("/leaderboard");
    const tabs = page.getByRole("tablist", { name: l.tabsLabel });
    for (const board of [l.boards.pvp, l.boards.ai_league, l.boards.vs_builtin]) {
      await tabs.getByRole("tab", { name: board }).click();
      const table = page.getByRole("table", { name: board });
      await expect(table).toBeVisible();
      for (const el of [table, page.getByRole("tabpanel"), page.getByRole("main")])
        expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    }
    // 접힌 AI 정보는 이름 아래 한 줄로 남는다
    await expect(page.getByRole("table", { name: l.boards.vs_builtin })).toBeVisible();
    await tabs.getByRole("tab", { name: l.boards.ai_league }).click();
    await expect(page.getByText(`국군 · Anthropic · claude-opus-5-5 · 높음 · ${l.columns.avgCalls} 72`, { exact: true })).toBeVisible(); // 8: 판당 평균 호출도 접힌 줄에
  });
});

test("AC-4: my record shows each board's standing and past battles that open their result", async ({ page }) => {
  await page.goto("/leaderboard");
  const mine = page.getByRole("region", { name: l.mine });
  await expect(row(page, l.mine, l.boards.pvp).getByRole("cell")).toHaveText(["7", "2·1·1", l.notListed(4)]);
  await expect(row(page, l.mine, l.boards.vs_builtin).getByRole("cell")).toHaveText(["3", "1·0·0", l.notListed(1)]);

  const past = mine.getByRole("table", { name: l.pastMatches }).getByRole("row").filter({ hasText: "다부동" });
  await expect(past).toContainText(r.verdicts.win);
  await expect(past).toContainText(l.vs(l.factions.rok, l.factions.kpa));
  await past.getByRole("link", { name: l.open }).click();
  await expect(page).toHaveURL("/result?match=past-1");
  await expect(page.getByRole("list", { name: r.verdictScale }).locator("[aria-current]")).toContainText(r.verdicts.win);
});

test("a failed start-up session read keeps the leaderboards and offers a retry instead of my record", async ({ page }) => {
  // 가짜 API는 응답을 JSON으로 왕복한다. 첫 세션 응답({userId, displayName})의 직렬화를 한 번 실패시켜 세션 읽기 실패를 만든다
  await page.addInitScript(() => {
    const stringify = JSON.stringify;
    let failed = false;
    JSON.stringify = function (this: JSON, v: unknown, ...rest: never[]) {
      const keys = v && typeof v === "object" ? Object.keys(v).sort().join() : "";
      if (!failed && keys === "displayName,userId") {
        failed = true;
        throw new Error("e2e: session read failed");
      }
      return stringify.call(this, v, ...rest);
    } as typeof JSON.stringify;
  });
  await page.goto("/leaderboard");
  await expect(page.getByRole("alert").filter({ hasText: ko.account.sessionFailed })).toBeVisible();
  await expect(page.getByRole("table", { name: l.boards.pvp })).toBeVisible();
  await expect(page.getByRole("region", { name: l.mine })).toHaveCount(0);

  await page.getByRole("button", { name: ko.account.retry }).click();
  await expect(row(page, l.mine, l.boards.pvp).getByRole("cell")).toHaveText(["7", "2·1·1", l.notListed(4)]);
  await expect(page.getByText(ko.account.sessionFailed)).toHaveCount(0);
});

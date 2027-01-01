// 끝난 전투가 결과, 내 전적, 순위표에 이어지고, 탈퇴하면 이름만 사라진다 (#107)
import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";
import { battle, ended, newPlayer, resign, sql } from "./kit";

const t = ko.leaderboard, r = ko.result;
const gone = "탈퇴한 사용자";

test("the tenth battle puts a player on the board, and a withdrawal leaves the row without the name", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const name = await newPlayer(page);
  // 이번 시즌의 아홉 판을 이긴 것으로 넣는다. 득실이 커서 순위표의 줄을 이 값으로 알아본다
  sql(`with me as (select user_id from game.profiles where display_name = '${name}'),
      m as (insert into game.matches (kind, map_id, season, credits, attacker_user_id, seed, rule_version, data_version, phase, speed, end_reason, end_minute, end_hash, ended_at)
        select 'solo', 'dabu', 'summer', 100, user_id, 1, 'r', 'd', 'ended', 1, 'time', 2160, 'x', now() - n * interval '1 hour' from me, generate_series(1, 9) n returning id, attacker_user_id, ended_at)
    insert into game.results (match_id, side, user_id, board, board_season, ended_at, verdict, points, end_reason, score, losses, faction, opponent_faction)
    select id, 'attacker', attacker_user_id, 'vs_builtin', to_char(now() at time zone 'Asia/Seoul', 'YYYY-Q'), ended_at, 'win', 3, 'time',
      '{"mine":{"objectives":9,"enemyLosses":0,"bonus":0},"enemy":{"objectives":0,"enemyLosses":0,"bonus":0}}', '{}', 'rok', 'kpa' from m`);
  const row = (on: Page) => on.getByRole("table", { name: t.mine }).getByRole("row").filter({ hasText: t.boards.vs_builtin }).getByRole("cell");
  await page.goto("/leaderboard");
  await expect(row(page)).toHaveText(["27", "9·0·0", t.notListed(9)]);

  await battle(page, "manual");
  await resign(page).click();
  await page.getByRole("dialog", { name: ko.battle.resign.title }).getByRole("button", { name: ko.battle.resign.confirm }).click();
  await ended(page).click();
  await expect(page.getByRole("region", { name: r.standing })).toContainText(new RegExp(`${r.unranked} → \\d+${r.rankSuffix}`));

  await page.getByRole("link", { name: r.toLeaderboard, exact: true }).last().click();
  await expect(row(page)).toHaveText(["27", "9·0·1", /^\d+$/]);
  const past = page.getByRole("table", { name: t.pastMatches }).getByRole("row");
  await expect(past).toHaveCount(11);
  await expect(past.nth(1)).toContainText(r.verdicts.loss);

  // 로그인하지 않은 사람이 보는 순위표
  const stranger = await (await browser.newContext()).newPage();
  const asked: (string | undefined)[] = [];
  const mails: string[] = [];
  for (const on of [page, stranger])
    on.on("response", async (x) => {
      if (!x.url().includes("/api/leaderboard")) return;
      asked.push(x.request().headers().authorization);
      if ((await x.text()).includes("@")) mails.push(x.url());
    });
  const board = async (on: Page) => {
    await on.goto("/leaderboard");
    await on.getByRole("tab", { name: t.boards.vs_builtin }).click();
    return on.getByRole("table", { name: t.boards.vs_builtin }).getByRole("row");
  };
  await expect((await board(stranger)).filter({ hasText: name })).toContainText("9·0·1");
  await expect((await board(page)).filter({ hasText: name })).toHaveCount(1);

  await page.goto("/settings");
  await expect(page.getByText(t.mineSummary(9, 0, 1))).toBeVisible();
  await page.getByRole("button", { name: ko.account.accountCard.withdraw, exact: true }).click();
  await page.getByRole("button", { name: ko.account.accountCard.confirm }).click();
  await expect(page).toHaveURL("/");
  await expect((await board(stranger)).filter({ hasText: gone })).toContainText("9·0·1");
  await expect(stranger.getByText(name)).toHaveCount(0);
  expect(asked.length).toBeGreaterThanOrEqual(9); // 세 순위표를 세 번
  expect(asked.filter(Boolean)).toEqual([]);
  expect(mails).toEqual([]);
});

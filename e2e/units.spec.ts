import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.units;
type StatKey = keyof typeof t.stats;

// 기대값은 카탈로그(src/api/fake/data.ts, 엔진 편제표에서 만든다)의 값이다. 린트가 화면 밖에서도 가짜 서버 import를 막아 여기 적는다.
const FACTIONS = ["국군", "북한군", "중국군", "일본군"];
const CITED = {
  unit: "rok-reg",
  key: "strength" as StatKey,
  sources: [
    { grade: "A", cite: "가짜 1차 문서(화면 개발용)", page: "12" },
    { grade: "C", cite: "가짜 백과 항목(화면 개발용)", page: null },
  ],
};
const UNSOURCED = { unit: "rok-reg", key: "softAttack" as StatKey };

const statRow = (page: Page, key: StatKey) =>
  page
    .getByRole("table", { name: t.statsCaption })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: t.stats[key], exact: true }) });

test("OR-5: a unit entry shows its stats, description and sources", async ({ page }) => {
  await page.goto("/units");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t.title);

  const factionNav = page.getByRole("navigation", { name: t.factionsLabel });
  for (const name of FACTIONS) await expect(factionNav.getByRole("link", { name, exact: true })).toBeVisible();

  await expect(page.getByRole("heading", { level: 2, name: "사단 본부" })).toBeVisible();
  await expect(page.getByText("사단장과 참모부. 10헥스(5km) 안의 부대는 사기를 더 빨리 회복한다.")).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: /^사단 본부$/ })).toBeVisible(); // 편제
  for (const key of Object.keys(t.stats) as StatKey[]) {
    const row = statRow(page, key);
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("cell")).not.toBeEmpty();
  }
  await expect(statRow(page, "strength")).toContainText(t.unsourced);
});

test("one value shows several sources with grades and the estimate mark", async ({ page }) => {
  await page.goto(`/units?unit=${CITED.unit}`);
  const row = statRow(page, CITED.key);
  await expect(row.getByText(t.estimated, { exact: true })).toBeVisible();
  const items = row.getByRole("listitem");
  await expect(items).toHaveCount(CITED.sources.length);
  for (const [i, c] of CITED.sources.entries()) {
    await expect(items.nth(i)).toContainText(c.cite);
    await expect(items.nth(i).getByText(c.grade, { exact: true })).toBeVisible();
    if (c.page) await expect(items.nth(i)).toContainText(c.page);
  }
  await expect(row).not.toContainText(t.unsourced);
});

test("a value without sources says the source is unconfirmed", async ({ page }) => {
  await page.goto(`/units?unit=${UNSOURCED.unit}`);
  const row = statRow(page, UNSOURCED.key);
  await expect(row).toContainText(t.unsourced);
  await expect(row.getByRole("listitem")).toHaveCount(0);
});

test("the screen explains the grades and the estimate mark", async ({ page }) => {
  await page.goto("/units");
  const legend = page.getByRole("region", { name: t.gradesTitle });
  for (const def of Object.values(t.grades)) await expect(legend).toContainText(def);
  await expect(legend).toContainText(t.estimatedNote);
});

test("/units?unit=<id> opens that entry and the list keeps the URL in step", async ({ page }) => {
  await page.goto("/units?unit=kpa-a76");
  await expect(page.getByRole("heading", { level: 2, name: "76mm 포병대대 (ZiS-3)" })).toBeVisible();
  const factionNav = page.getByRole("navigation", { name: t.factionsLabel });
  await expect(factionNav.getByRole("link", { name: "북한군", exact: true })).toHaveAttribute("aria-current", "true");

  await page.getByRole("navigation", { name: t.listLabel }).getByRole("link", { name: "보병연대 (3개 대대)", exact: true }).click();
  await expect(page).toHaveURL("/units?unit=kpa-reg");
  await expect(page.getByRole("heading", { level: 2, name: "보병연대 (3개 대대)" })).toBeVisible();

  await factionNav.getByRole("link", { name: "일본군", exact: true }).click();
  await expect(page).toHaveURL("/units?faction=ija");
  await expect(page.getByRole("heading", { level: 2, name: "사단 본부" })).toBeVisible();

  await page.reload();
  await expect(factionNav.getByRole("link", { name: "일본군", exact: true })).toHaveAttribute("aria-current", "true");
});

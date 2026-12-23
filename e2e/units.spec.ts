import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.units;
type StatKey = keyof typeof t.stats;

// 기대값은 조사 기록(docs/research/data/*.records.json)의 등급·출처·쪽이다. 린트가 화면 밖에서도 @/api/core import를 막아 여기 적는다.
const FACTIONS = ["국군", "북한군", "중국군", "일본군"];
const ROK_003 = { grade: "A", cite: "Roy E. Appleman, South to the Naktong, North to the Yalu (June-November 1950), U.S. Army in the Korean War, Office of the Chief of Military History, 1961 (govinfo 수록 PDF, 852쪽)", page: "인쇄 p.15 (Table 1) / PDF p.43" };
const KPA_059 = { grade: "A", cite: "History of the North Korean Army", page: "Appendix I, p.31 / PDF p.185" };
const KPA_064 = { grade: "A", cite: "History of the North Korean Army", page: "Appendix I, p.27 / PDF p.181" };
const KPA_005 = { grade: "A", cite: "South to the Naktong, North to the Yalu", page: "인쇄 p.11 / PDF p.39" };
const KPA_051 = { grade: "A", cite: "History of the North Korean Army", page: "Chart 4c, 4a / PDF p.118, 116" };
const PVA_039 = { grade: "C", cite: 'Wikipedia, "76 mm divisional gun M1942 (ZiS-3)"', page: "웹: Specifications(infobox)" };
// pva-011~016·019의 일곱 기록이 모두 이 쪽을 가리킨다
const PVA_011 = { grade: "A", cite: "HQ IX Corps, Office of AC of S G-2, Enemy Tactics, Techniques, and Doctrine, 1951년 9월 14일", page: "차트 No.3 (쪽번호 없음) / PDF p.7" };
const PVA_009 = { grade: "C", cite: 'Wikipedia, "People\'s Volunteer Army"', page: "웹: Organization 절" };
const CITED: { name: string; unit: string; key: StatKey; estimated: boolean; sources: (typeof ROK_003)[] }[] = [
  { name: "an estimated value shows its source, grade and the estimate mark", unit: "rok-reg", key: "strength", estimated: true, sources: [ROK_003] },
  { name: "one value shows several sources with grades", unit: "pva-a76", key: "range", estimated: false, sources: [KPA_059, PVA_039] },
  { name: "a value with C sources only shows no other grade", unit: "pva-reg", key: "strength", estimated: false, sources: [PVA_009] },
  { name: "records that point at the same page show one source line", unit: "pva-reg", key: "softAttack", estimated: true, sources: [PVA_011] },
  { name: "one source cited at different pages keeps a line for each page", unit: "kpa-at", key: "hardAttack", estimated: false, sources: [KPA_064, KPA_005, KPA_051] },
];
const RULED: { unit: string; key: StatKey; reason: string }[] = [
  { unit: "rok-reg", key: "softAttack", reason: "조사 기록 없음" },
  { unit: "rok-reg", key: "detection", reason: "식 없음" },
  { unit: "rok-reg", key: "range", reason: "구조 값" },
];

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
  await expect(statRow(page, "strength")).toContainText("게임 규칙 값 조사 기록 없음");
});

for (const { name, unit, key, estimated, sources } of CITED) {
  test(name, async ({ page }) => {
    await page.goto(`/units?unit=${unit}`);
    const row = statRow(page, key);
    const items = row.getByRole("listitem");
    await expect(items).toHaveText(sources.map((c) => `${c.grade} ${c.cite}, ${c.page}`));
    await expect(row.getByText(t.estimated, { exact: true })).toHaveCount(estimated ? 1 : 0);
    await expect(row).not.toContainText(t.unsourced);
  });
}

test("a game rule value says so with its reason, not that its source is unconfirmed", async ({ page }) => {
  for (const { unit, key, reason } of RULED) {
    await page.goto(`/units?unit=${unit}`);
    const row = statRow(page, key);
    await expect(row).toContainText(`게임 규칙 값 ${reason}`);
    await expect(row.getByRole("listitem")).toHaveCount(0);
    await expect(page.getByRole("article")).not.toContainText("출처 미확인");
  }
});

test("the cost and the cap show their sources, or that they are game rule values", async ({ page }) => {
  const fact = (term: string) => page.getByRole("article").locator("dt", { hasText: term }).locator("xpath=following-sibling::dd[1]");
  await page.goto("/units?unit=rok-reg");
  await expect(fact(t.cost)).toContainText(/^18/);
  await expect(fact(t.cost).getByText(t.estimated, { exact: true })).toHaveCount(1);
  await expect(fact(t.cost).getByRole("listitem")).toHaveText([`${ROK_003.grade} ${ROK_003.cite}, ${ROK_003.page}`]);
  await expect(fact(t.cap)).toContainText(/^3/);
  await expect(fact(t.cap).getByRole("listitem")).toHaveCount(1);

  await page.goto("/units?unit=rok-at");
  await expect(fact(t.cost)).toHaveText("4 게임 규칙 값 게임 규칙 값에서 계산");
  await expect(fact(t.cap)).toHaveText("2 게임 규칙 값 조사 기록 없음");
  await page.goto("/units?unit=rok-hq");
  await expect(fact(t.cost)).toHaveText("0 게임 규칙 값 구조 값");
});

test("the screen explains the grades, the estimate mark and the game rule values", async ({ page }) => {
  await page.goto("/units");
  const legend = page.getByRole("region", { name: t.gradesTitle });
  for (const def of Object.values(t.grades)) await expect(legend).toContainText(def);
  await expect(legend).toContainText(t.estimatedNote);
  await expect(legend).toContainText("게임 규칙 값: 역사 출처가 있을 수 없거나 조사 기록이 없어, 게임이 정한 값");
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

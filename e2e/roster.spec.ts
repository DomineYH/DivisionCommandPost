import { expect, test, type Locator, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.battle, r = ko.battle.rosterView;
// seed의 전투: demo는 혼자 연습(배속 조절, 수동 지휘), versus는 친선전(배속 ×1 고정, 내장 AI 지휘).
// worn은 개발 사용자(북한군)가 방어측인 친선전으로, 120분째에 제19연대 1대대가 와해돼 있다.
// 국군 제11연대는 1·2·3대대 세 부대다.
const INF = "제11연대";
const LOST_GROUP = "제19연대", LOST = `${LOST_GROUP} 1대대`;
const B1 = `${INF} 1대대`, B2 = `${INF} 2대대`;
const drawer = (page: Page) => page.getByRole("region", { name: t.roster });
const table = (scope: Locator) => scope.getByRole("table", { name: r.table });
// 그룹 머리줄에는 버튼이 없다
const unitRows = (scope: Locator) => table(scope).locator("tbody tr").filter({ has: scope.page().getByRole("button") });
const row = (scope: Locator, name: string) => unitRows(scope).filter({ has: scope.page().getByRole("button", { name, exact: true }) });
const panel = (page: Page) => page.getByRole("complementary", { name: t.panel });
const selection = (page: Page) => panel(page).getByRole("region", { name: t.selection });
const pace = (page: Page) => page.getByRole("group", { name: t.pace });
const canvas = (page: Page) => page.getByRole("img", { name: ko.map.label }).locator("canvas");
const cellNumbers = async (rows: Locator, col: number) =>
  (await rows.locator(`td:nth-child(${col + 1})`).allTextContents()).map((s) => Number(s.split("/")[0].replace(/,/g, "")));

test.beforeEach(() => test.slow());

// 가짜 서버는 페이지 안에서 Date.now로 돈다. 날짜를 고정하면 전투 시각이 흐르지 않아(타이머는 돈다) 부하로 늦어져도 전투가 끝나지 않는다.
const freeze = (page: Page) => page.clock.setFixedTime(Date.now());
// 표의 줄을 위에서부터: 그룹 머리줄은 [그룹], 부대 줄은 부대 이름
const order = (scope: Locator) =>
  table(scope)
    .locator("tbody tr")
    .evaluateAll((trs) => trs.map((tr) => (tr.querySelector("th") ? `[${tr.querySelector("th")!.textContent}]` : tr.querySelector("td:nth-child(2)")!.textContent!)));

async function open(page: Page, url: string) {
  await page.goto(url);
  await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
}

async function openRoster(page: Page, url: string) {
  await open(page, url);
  await page.keyboard.press("u");
  await expect(drawer(page)).toBeVisible();
}

test("BT-5: the drawer shows summary tiles and every unit, sorts four ways, and picks units on the map", async ({ page }) => {
  await openRoster(page, "/battle");
  await page.keyboard.press("Space"); // 멈춰 둔다: 지도가 매 프레임 다시 그리지 않게
  await expect(pace(page).getByRole("button", { name: t.pause })).toHaveAttribute("aria-pressed", "true");
  const d = drawer(page);
  for (const label of [r.men, r.morale, r.ready, r.ammo, r.command]) await expect(d.getByRole("term").filter({ hasText: label })).toBeVisible();
  await expect(d.getByRole("definition").filter({ hasText: t.setupModes.manual })).toBeVisible();
  for (const c of Object.values(r.cols)) await expect(table(d).getByRole("columnheader", { name: c, exact: true })).toBeVisible();

  // 편제 순: 그룹 머리줄이 있고, 머리줄로 그룹을 고른다
  await expect(table(d).getByRole("rowheader", { name: INF, exact: true })).toBeVisible();
  await d.getByRole("checkbox", { name: r.pickGroup(INF) }).check();
  await expect(selection(page).getByRole("heading", { name: t.many(3) })).toBeVisible();
  await expect(d.getByText(r.picked(3))).toBeVisible();
  await d.getByRole("checkbox", { name: r.pickUnit(B2) }).uncheck();
  await expect(selection(page).getByRole("heading", { name: t.many(2) })).toBeVisible();
  await expect(d.getByRole("checkbox", { name: r.pickGroup(INF) })).not.toBeChecked();

  // 행을 누르면 그 부대 하나만 고른다
  await row(d, B2).click();
  await expect(selection(page).getByRole("heading", { name: B2, exact: true })).toBeVisible();
  await expect(d.getByRole("checkbox", { name: r.pickUnit(B2) })).toBeChecked();
  await expect(d.getByRole("checkbox", { name: r.pickUnit(B1) })).not.toBeChecked();

  // 사기 낮은 순, 병력 적은 순: 오름차순이고 그룹 머리줄이 없다
  const all = await unitRows(d).count();
  for (const [sort, col] of [["morale", 4], ["strength", 3]] as const) {
    await d.getByRole("button", { name: r.sorts[sort] }).click();
    await expect(d.getByRole("button", { name: r.sorts[sort] })).toHaveAttribute("aria-pressed", "true");
    await expect(table(d).getByRole("rowheader")).toHaveCount(0);
    await expect(unitRows(d)).toHaveCount(all);
    const xs = await cellNumbers(unitRows(d), col);
    expect(xs).toEqual(xs.toSorted((a, b) => a - b));
  }

  // 접으면 한 줄 요약, 펼치면 표
  await d.getByRole("button", { name: r.fold }).click();
  await expect(table(d)).toHaveCount(0);
  for (const label of [r.men, r.morale, r.ready, r.ammo]) await expect(d.getByRole("term").filter({ hasText: label })).toBeVisible();
  await expect(d.getByRole("term").filter({ hasText: r.command })).toHaveCount(0);
  await d.getByRole("button", { name: r.unfold }).click();
  await expect(table(d)).toBeVisible();

  // 높이 손잡이: 기본 40%, 키보드와 끌기로 바꾼다
  const grip = d.getByRole("separator", { name: r.resize });
  await expect(grip).toHaveAttribute("aria-valuenow", "40");
  const h0 = (await d.boundingBox())!.height;
  expect(h0).toBeCloseTo(900 * 0.4, 0);
  await grip.focus();
  await page.keyboard.press("ArrowUp");
  await expect(grip).toHaveAttribute("aria-valuenow", "45");
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + 135, { steps: 5 });
  await page.mouse.up();
  await expect(grip).toHaveAttribute("aria-valuenow", "30");

  // U로 닫는다
  await page.keyboard.press("u");
  await expect(drawer(page)).toHaveCount(0);
});

test("with the drawer open the map still takes clicks, orders, zoom and drag", async ({ page }) => {
  await open(page, "/battle");
  await page.keyboard.press("Space");
  await expect(pace(page).getByRole("button", { name: t.pause })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("u");
  const d = drawer(page);
  // 행을 누르면 지도가 그 부대를 가운데로 옮긴다: 선택을 지우고 지도 가운데를 누르면 그 부대가 골라진다
  await row(d, B1).click();
  await expect(selection(page).getByRole("heading", { name: B1, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(selection(page).getByRole("heading", { name: t.noneTitle })).toBeVisible();
  const box = (await canvas(page).boundingBox())!;
  const mid = { x: box.width / 2, y: box.height / 2 };
  expect(mid.y + box.y).toBeLessThan((await d.boundingBox())!.y); // 가운데는 서랍 위에 보인다
  await canvas(page).click({ position: mid });
  await expect(selection(page).getByRole("heading", { name: B1, exact: true })).toBeVisible();

  // 끌기: 지도를 왼쪽으로 150px 옮기면 부대도 150px 왼쪽에 있다
  await page.mouse.move(box.x + mid.x, box.y + mid.y);
  await page.mouse.down();
  await page.mouse.move(box.x + mid.x - 150, box.y + mid.y, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await canvas(page).click({ position: { x: mid.x - 150, y: mid.y } });
  await expect(selection(page).getByRole("heading", { name: B1, exact: true })).toBeVisible();

  // 확대(가운데 기준 ×1.25): 부대는 가운데에서 187.5px 왼쪽으로 간다
  await page.getByRole("button", { name: ko.map.zoomIn }).click();
  await page.keyboard.press("Escape");
  await canvas(page).click({ position: { x: mid.x - 187.5, y: mid.y } });
  await expect(selection(page).getByRole("heading", { name: B1, exact: true })).toBeVisible();

  // 명령: 이동을 골라 서랍 위로 보이는 칸을 누른다
  await page.keyboard.press("m");
  await expect(panel(page).getByText(t.aim.move)).toBeVisible();
  await canvas(page).click({ position: { x: mid.x, y: mid.y - 80 } });
  await expect(selection(page).getByText(new RegExp(`^${t.current} ${t.orders.move} `))).toBeVisible({ timeout: 5_000 });
  await expect(d).toBeVisible();
});

test("solo: the roster can be a modal that pauses the battle while open and restores the pace on close", async ({ page }) => {
  await freeze(page); // ×5로 180분은 실제 36초: 부하로 늦어지면 시험 중에 전투가 끝난다
  await open(page, "/battle");
  const pause = pace(page).getByRole("button", { name: t.pause }), x5 = pace(page).getByRole("button", { name: t.speed(5), exact: true });
  await page.keyboard.press("3");
  await expect(x5).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("u");
  await drawer(page).getByRole("button", { name: r.asModal }).click();
  const modal = page.getByRole("dialog", { name: t.roster });
  await expect(modal).toBeVisible();
  await expect(table(modal)).toBeVisible();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await modal.getByRole("button", { name: ko.ui.close }).click();
  await expect(modal).toBeHidden();
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await expect(x5).toHaveAttribute("aria-pressed", "true");

  // 모달 형태는 기억한다. 이미 멈춰 있었으면 Esc로 닫아도 멈춘 채다
  await page.keyboard.press("Space");
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("u");
  await expect(modal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await expect(pause).toHaveAttribute("aria-pressed", "true");

  // 서랍으로 돌아가면 다시 흐른다
  await page.keyboard.press("Space");
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("u");
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await modal.getByRole("button", { name: r.asDrawer }).click();
  await expect(modal).toBeHidden();
  await expect(drawer(page)).toBeVisible();
  await expect(pause).toHaveAttribute("aria-pressed", "false");
});

test("solo: leaving the battle screen with the roster modal open does not leave the battle paused", async ({ page }) => {
  await freeze(page);
  // 화면 사이를 앱 안에서 옮겨 다닌다: 다시 불러오면 가짜 서버가 새로 seed돼 확인할 것이 사라진다
  await page.goto("/army");
  await page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: t.title, exact: true }).click();
  await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
  const pause = pace(page).getByRole("button", { name: t.pause });
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("u");
  await drawer(page).getByRole("button", { name: r.asModal }).click();
  await expect(page.getByRole("dialog", { name: t.roster })).toBeVisible();
  await expect(pause).toHaveAttribute("aria-pressed", "true");

  await page.goBack(); // 모달이 열린 채 다른 화면으로
  await expect(page).toHaveURL(/\/army$/);
  await expect(canvas(page)).toHaveCount(0);
  await page.goForward();
  await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("dialog", { name: t.roster })).toHaveCount(0);
  await expect(pause).toHaveAttribute("aria-pressed", "false");
});

test("versus: no modal choice, and the battle keeps running with the drawer open", async ({ page }) => {
  await openRoster(page, "/battle?match=versus");
  await expect(drawer(page).getByRole("button", { name: r.asModal })).toHaveCount(0);
  await expect(page.getByRole("region", { name: t.status }).getByText(t.fixed(1))).toBeVisible();
  const clock = page.getByRole("region", { name: t.status }).getByText(/^\d+일차 \d\d:\d\d$/);
  const before = await clock.textContent();
  await expect(clock).not.toHaveText(before!, { timeout: 10_000 });
  await expect(drawer(page)).toBeVisible();
});

test("AI-3: units are taken into manual and handed back to the built-in AI from the roster, in bulk and one by one", async ({ page }) => {
  await openRoster(page, "/battle?match=versus");
  const d = drawer(page), ai = t.setupModes.builtin;
  await expect(d.getByRole("definition").filter({ hasText: `${ai} · ${r.manualCount(0)}` })).toBeVisible();
  await d.getByRole("checkbox", { name: r.pickGroup(INF) }).check();
  await d.getByRole("button", { name: t.toManual, exact: true }).first().click();
  // 수동 지정은 지연 뒤에 반영된다
  await expect(d.getByRole("definition").filter({ hasText: r.manualCount(3) })).toBeVisible({ timeout: 5_000 });
  for (const n of [1, 2, 3]) await expect(row(d, `${INF} ${n}대대`).getByText(t.manualMark, { exact: true })).toBeVisible();

  await d.getByRole("button", { name: r.sorts.manual }).click();
  const names = await unitRows(d).locator("td:nth-child(2)").allTextContents();
  expect(names.slice(0, 3).toSorted()).toEqual([1, 2, 3].map((n) => `${INF} ${n}대대`));

  // 한 부대만 행의 버튼으로 돌려준다: 그 행을 고르지는 않는다
  await row(d, B1).getByRole("button", { name: t.toAi(ai) }).click();
  await expect(d.getByRole("definition").filter({ hasText: r.manualCount(2) })).toBeVisible({ timeout: 5_000 });
  await expect(row(d, B1).getByText(ai, { exact: true })).toBeVisible();
  await expect(selection(page).getByRole("heading", { name: t.many(3) })).toBeVisible();

  // 나머지를 한꺼번에 돌려준다
  await d.getByRole("button", { name: t.toAi(ai) }).first().click();
  await expect(d.getByRole("definition").filter({ hasText: r.manualCount(0) })).toBeVisible({ timeout: 5_000 });
});

test("BT-5: a destroyed unit stays in the roster, dimmed at the bottom, and can't be picked or ordered — a click only moves the map", async ({ page }) => {
  await freeze(page); // 남은 60분이 흘러 전투가 끝나지 않게
  await openRoster(page, "/battle?match=worn");
  const d = drawer(page), lost = row(d, LOST);
  await expect(lost).toHaveAttribute("data-gone", "true");
  await expect(lost.getByText(r.destroyed, { exact: true })).toBeVisible();
  await expect(d.getByRole("checkbox", { name: r.pickUnit(LOST) })).toBeDisabled();
  await expect(lost.getByRole("button", { name: t.toManual })).toHaveCount(0);

  // 편제 순: 그룹 안 맨 아래. 그룹 머리줄은 살아 있는 부대만 고른다
  const rows = await order(d);
  const head = rows.indexOf(`[${LOST_GROUP}]`), end = rows.findIndex((x, i) => i > head && x.startsWith("["));
  const members = rows.slice(head + 1, end < 0 ? undefined : end);
  expect(members.at(-1)).toBe(LOST);
  expect(members.length).toBeGreaterThan(1);
  await d.getByRole("checkbox", { name: r.pickGroup(LOST_GROUP) }).check();
  await expect(d.getByText(r.picked(members.length - 1))).toBeVisible();
  await expect(selection(page).getByRole("heading", { name: t.many(members.length - 1) })).toBeVisible();
  await expect(d.getByRole("checkbox", { name: r.pickUnit(LOST) })).not.toBeChecked();

  // 다른 정렬에서도 맨 아래
  for (const sort of ["morale", "strength", "manual"] as const) {
    await d.getByRole("button", { name: r.sorts[sort] }).click();
    await expect(d.getByRole("button", { name: r.sorts[sort] })).toHaveAttribute("aria-pressed", "true");
    expect((await order(d)).at(-1)).toBe(LOST);
  }

  // 누르면 고르지 않는다
  await page.keyboard.press("Escape");
  await expect(selection(page).getByRole("heading", { name: t.noneTitle })).toBeVisible();
  await lost.click();
  await expect(selection(page).getByRole("heading", { name: t.noneTitle })).toBeVisible();
  await expect(lost).toHaveAttribute("data-picked", "false");
});

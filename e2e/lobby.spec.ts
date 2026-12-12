import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.lobby;
const r = t.room;

// 한 문서 안에서만 가짜 서버가 이어진다: 흐름 안에서는 클라이언트 이동만 쓴다.
// 상대 사용자는 가짜 자료(seed)다: 백마고지(준비 완료)·다부동의 공개 방, 두 명이 찬 철원1952의 방, 대기열의 압록강.
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const tab = (page: Page, name: string) => page.getByRole("tab", { name }).click();
const kind = (page: Page, k: keyof typeof t.kinds) => page.getByRole("radio", { name: new RegExp(`^${t.kinds[k]}`) });
const row = (page: Page, name: string) => page.getByRole("row").filter({ hasText: name });

async function openCodeOf(page: Page, host: string) {
  await tab(page, t.tabs.open);
  return (await row(page, host).getByRole("cell").nth(6).textContent())!;
}

test("lobby shows the three tabs and auto matching", async ({ page }) => {
  await page.goto("/lobby");
  await expect(h1(page)).toHaveText(t.title);
  for (const name of Object.values(t.tabs)) await expect(page.getByRole("tab", { name })).toBeVisible();
  await expect(page.getByRole("region", { name: t.auto.title })).toContainText(t.auto.note);
});

test("MM-1: room kinds show their leaderboard and allowed speeds; the created room opens its waiting room", async ({ page }) => {
  await page.goto("/lobby");
  const speed = page.getByLabel(t.speed);
  const board = page.getByText(new RegExp(`^${t.kinds.ranked} · `));

  await expect(kind(page, "ranked")).toBeChecked();
  await expect(board).toHaveText(`${t.kinds.ranked} · ${t.boardOf} ${t.boards.pvp}`);
  await expect(speed.locator("option")).toHaveText(["×1", `×2 (${t.speedDefault})`, "×5"]);
  await expect(speed).toHaveValue("2");

  const expected = { friendly: t.noBoard, practice: t.noBoard, league: `${t.boardOf} ${t.boards.ai_league}`, solo: `${t.boardOf} ${t.boards.vs_builtin}` } as const;
  for (const [k, text] of Object.entries(expected) as [keyof typeof expected, string][]) {
    await kind(page, k).check();
    await expect(page.getByText(`${t.kinds[k]} · ${text}`, { exact: true })).toBeVisible();
  }
  await expect(speed.locator("option")).toHaveText(["×1", `×2 (${t.speedDefault})`, "×5", "×10"]);
  await speed.selectOption("10");
  await kind(page, "league").check();
  await expect(speed.locator("option")).toHaveText(["×1", `×2 (${t.speedDefault})`, "×5"]);
  await expect(speed).toHaveValue("2");

  // 리그전의 표준 편성은 98~100크레딧이라 80으로는 방어측이 편성을 낼 수 없다
  const credits = page.getByLabel(t.credits);
  await expect(credits.locator("option")).toHaveText(["100", "130"]);
  await kind(page, "ranked").check();
  await expect(credits.locator("option")).toHaveText(["80", "100", "130"]);
  await credits.selectOption("80");
  await kind(page, "friendly").check();
  await expect(credits).toHaveValue("80");
  await kind(page, "league").check();
  await expect(credits).toHaveValue("100");
  await credits.selectOption("130");
  await kind(page, "ranked").check();
  await expect(credits).toHaveValue("130");

  await page.getByLabel(t.season).selectOption({ label: t.seasons.winter });
  await speed.selectOption("5");
  await page.getByLabel(t.credits).selectOption("130");
  await page.getByLabel(t.sides).selectOption({ label: t.sideOptions.host_defender });
  const mapName = (await page.getByLabel(t.map).locator("option:checked").textContent())!;
  await page.getByRole("button", { name: t.create, exact: true }).click();

  await expect(page).toHaveURL(/\/lobby\/room\/[^/]+$/);
  await expect(h1(page)).toHaveText(r.title);
  const settings = page.getByRole("region", { name: r.settings });
  for (const text of [`${t.kinds.ranked} · ${t.boardOf} ${t.boards.pvp}`, mapName, t.seasons.winter, "×5", "130", t.sideOptions.host_defender])
    await expect(settings).toContainText(text);
  const me = row(page, "칠곡의밤");
  await expect(me).toContainText(r.host);
  await expect(me).toContainText(r.defender);
  await expect(me).toContainText(r.notReady);
  await expect(me).toContainText(r.connected);
  await expect(page.getByText(r.empty)).toBeVisible();

  const invite = page.getByRole("region", { name: r.invite });
  const code = (await invite.locator("dd").first().textContent())!;
  await expect(invite).toContainText(`/lobby/join/${code}`);
  await page.getByRole("button", { name: r.copyCode }).click();
  await expect(page.getByRole("status").filter({ hasText: r.copied })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
  await page.getByRole("button", { name: r.copyLink }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/lobby/join/${code}$`));

  // 공개 방이라 공개 대기실에 보인다
  await page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: t.title, exact: true }).click();
  await tab(page, t.tabs.open);
  await expect(row(page, code)).toContainText("1/2");
});

test("MM-2: entering a room code joins that room; a wrong code shows why", async ({ page }) => {
  await page.goto("/lobby");
  const code = await openCodeOf(page, "다부동");
  await tab(page, t.tabs.code);
  await page.getByRole("textbox", { name: t.code }).fill("ZZZZ");
  await page.getByRole("button", { name: t.join }).click();
  await expect(alert(page)).toHaveText(t.errors.room_not_found);

  await page.getByRole("textbox", { name: t.code }).fill(` ${code.toLowerCase()} `);
  await page.getByRole("button", { name: t.join }).click();
  await expect(h1(page)).toHaveText(r.title);
  await expect(row(page, "다부동")).toContainText(r.host);
  await expect(row(page, "칠곡의밤")).toContainText(r.notReady);
  await expect(page.getByText(r.empty)).toHaveCount(0);

  await page.getByRole("button", { name: r.setReady, exact: true }).click();
  await expect(row(page, "칠곡의밤")).toContainText(r.ready);
  await page.getByRole("button", { name: r.unsetReady }).click();
  await expect(row(page, "칠곡의밤")).toContainText(r.notReady);
  await page.getByRole("button", { name: r.leave }).click();
  await expect(page).toHaveURL("/lobby");
});

test("MM-2: an invite link opens the room straight away, after sign-in at the same URL when signed out", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/lobby/join/ZZZZ");
  await page.getByRole("button", { name: ko.account.signIn.google }).click();
  await page.getByLabel(ko.account.name.label).fill("의정부");
  await page.getByRole("button", { name: ko.account.name.save }).click();
  await expect(alert(page)).toHaveText(t.errors.room_not_found);
  await page.getByRole("link", { name: r.toLobby }).click();
  const code = await openCodeOf(page, "다부동");

  // 새 문서지만 seed 방은 같은 코드로 다시 생긴다
  await page.goto(`/lobby/join/${code}`);
  await page.getByRole("button", { name: ko.account.signIn.google }).click();
  await page.getByLabel(ko.account.name.label).fill("의정부");
  await page.getByRole("button", { name: ko.account.name.save }).click();
  await expect(page).toHaveURL(/\/lobby\/room\/[^/]+$/);
  await expect(row(page, "다부동")).toContainText(r.host);
  await expect(row(page, "의정부")).toContainText(r.me);
  await context.close();
});

test("MM-3: joining from the open list; when both are ready the match starts and the army screen opens", async ({ page }) => {
  await page.goto("/lobby");
  await tab(page, t.tabs.open);
  await expect(row(page, "백마고지")).toContainText("1/2");
  await page.getByRole("button", { name: `백마고지 ${t.join}` }).click();
  await expect(h1(page)).toHaveText(r.title);
  await expect(row(page, "백마고지")).toContainText(r.ready);
  await expect(row(page, "백마고지")).toContainText(r.sideLater);
  await page.getByRole("button", { name: r.setReady, exact: true }).click();
  await expect(page).toHaveURL(/\/army\?match=[^&]+$/);
  await expect(h1(page)).toHaveText(ko.army.title);
});

test("MM-4: auto matching pairs with a waiting player and opens the army screen", async ({ page }) => {
  await page.goto("/lobby");
  await page.getByRole("button", { name: t.auto.enter }).click();
  await expect(page).toHaveURL(/\/army\?match=[^&]+$/);
  await expect(h1(page)).toHaveText(ko.army.title);
});

test("MM-5: a third person cannot enter a full room and the screen says why", async ({ page }) => {
  await page.goto("/lobby");
  const full = await openCodeOf(page, "철원1952");
  await expect(row(page, "철원1952")).toContainText("2/2");
  await page.getByRole("button", { name: `철원1952 ${t.join}` }).click();
  await expect(alert(page)).toHaveText(t.errors.room_full);

  await tab(page, t.tabs.code);
  await page.getByRole("textbox", { name: t.code }).fill(full);
  await page.getByRole("button", { name: t.join }).click();
  await expect(alert(page)).toHaveText(t.errors.room_full);
  await expect(page).toHaveURL("/lobby");

  await page.goto(`/lobby/join/${full}`);
  await expect(alert(page)).toHaveText(t.errors.room_full);
});

test("a one-person room (solo practice) is never public and shows no invite link or room code (F-3)", async ({ page }) => {
  await page.goto("/lobby");
  await expect(page.getByRole("checkbox", { name: t.public })).toBeChecked();
  await kind(page, "solo").check();
  await expect(page.getByRole("checkbox", { name: t.public })).toHaveCount(0);
  await page.getByRole("button", { name: t.create, exact: true }).click();
  await expect(page.getByRole("region", { name: r.settings })).toContainText(t.kinds.solo);
  await expect(page.getByRole("region", { name: r.invite })).toHaveCount(0);
  await expect(page.getByRole("button", { name: r.copyCode })).toHaveCount(0);

  await page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: t.title, exact: true }).click();
  await tab(page, t.tabs.open);
  await expect(row(page, "백마고지")).toBeVisible();
  await expect(row(page, t.kinds.solo)).toHaveCount(0);
});

test("someone who is not in a public room can look at it but gets no ready or leave button (F-2)", async ({ page }) => {
  await page.goto("/lobby");
  await tab(page, t.tabs.open);
  await expect(row(page, "다부동")).toBeVisible();
  await page.goto("/lobby/room/room-2");
  await expect(row(page, "다부동")).toContainText(r.host);
  await expect(page.getByRole("button", { name: r.setReady, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: r.leave })).toHaveCount(0);
});

test("without a clipboard (an insecure page) copying says it failed instead of breaking (F-5)", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.goto("/lobby");
  await page.getByRole("button", { name: t.create, exact: true }).click();
  await page.getByRole("button", { name: r.copyCode }).click();
  await expect(page.getByRole("status").filter({ hasText: r.copyFailed })).toBeVisible();
});

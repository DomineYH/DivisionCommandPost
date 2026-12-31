import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.account;

// 자동 로그인 스위치가 꺼진 로그아웃 상태에서 시작한다. 새로 고치면 가짜 서버가 처음으로 돌아간다
test.use({ storageState: { cookies: [], origins: [] } });

const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
// Next의 라우트 알림 요소도 role=alert라 본문 안에서 찾는다
const alert = (page: Page) => page.getByRole("main").getByRole("alert");

async function saveName(page: Page, name: string) {
  await page.getByLabel(t.name.label).fill(name);
  await page.getByRole("button", { name: t.name.save }).click();
}

test("E1: Google sign-in on the first screen, then the display-name step, then the lobby", async ({ page }) => {
  await page.goto("/");
  await expect(h1(page)).toHaveText(ko.home.title);
  await page.getByRole("button", { name: t.signIn.google }).click();
  await expect(h1(page)).toHaveText(t.name.title);
  await expect(page.getByText(t.name.note)).toBeVisible();
  await saveName(page, "낙동강");
  await expect(page).toHaveURL("/lobby");
  await expect(h1(page)).toHaveText(ko.lobby.title);
  await page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: ko.home.title, exact: true }).click();
  await expect(page.getByText(`${t.signedInAs} 낙동강`)).toBeVisible();
});

test("E2: email sign-in rejects a bad address, waits for the link, and never shows the address afterwards", async ({ page }) => {
  const address = "player@example.com";
  await page.goto("/");
  await page.getByLabel(t.signIn.email).fill("not-an-email");
  await page.getByRole("button", { name: t.signIn.emailSubmit }).click();
  await expect(alert(page)).toHaveText(t.signIn.emailInvalid);

  await page.getByLabel(t.signIn.email).fill(address);
  await page.getByRole("button", { name: t.signIn.emailSubmit }).click();
  await expect(page.getByRole("heading", { name: t.signIn.sentTitle })).toBeVisible();
  await expect(page.getByText(address)).toBeVisible();
  await page.getByRole("button", { name: t.signIn.confirm }).click();

  await expect(h1(page)).toHaveText(t.name.title);
  await saveName(page, "다부동전선");
  await expect(h1(page)).toHaveText(ko.lobby.title);
  expect(await page.content()).not.toContain(address);
});

test("E3: a protected route is blocked at its own URL and opens there after sign-in; public screens need no sign-in", async ({ page }) => {
  await page.goto("/settings");
  await expect(h1(page)).toHaveText(t.signInNeeded);
  await expect(page.getByRole("heading", { name: ko.settings.title, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: t.signIn.google }).click();
  await expect(h1(page)).toHaveText(t.name.title);
  await expect(page).toHaveURL("/settings");
  await saveName(page, "칠곡");
  await expect(page).toHaveURL("/settings");
  await expect(h1(page)).toHaveText(ko.settings.title);

  for (const [path, title] of [["/leaderboard", ko.leaderboard.title], ["/units", ko.units.title]]) {
    await page.goto(path);
    await expect(h1(page)).toHaveText(title);
  }
});

test("E4: signing out from the display-name step blocks protected screens again; signing in again works", async ({ page }) => {
  await page.goto("/lobby");
  await page.getByRole("button", { name: t.signIn.google }).click();
  await expect(h1(page)).toHaveText(t.name.title);
  await page.getByRole("button", { name: t.signOut }).click();
  await expect(h1(page)).toHaveText(t.signInNeeded);
  await expect(page).toHaveURL("/lobby");

  const nav = page.getByRole("navigation", { name: ko.nav.label });
  await nav.getByRole("link", { name: ko.units.title, exact: true }).click();
  await expect(h1(page)).toHaveText(ko.units.title);
  await nav.getByRole("link", { name: ko.home.title, exact: true }).click();
  await expect(page.getByRole("heading", { name: t.signIn.title })).toBeVisible();
  await nav.getByRole("link", { name: ko.army.title, exact: true }).click();
  await expect(h1(page)).toHaveText(t.signInNeeded);

  await page.getByRole("button", { name: t.signIn.google }).click();
  await saveName(page, "임진강");
  await expect(h1(page)).toHaveText(ko.army.title);
});

test("E5: the display-name step shows the server's length and duplicate errors and keeps the typed name", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: t.signIn.google }).click();
  await saveName(page, "가");
  await expect(alert(page)).toHaveText(t.name.invalid);
  await saveName(page, "백마고지");
  await expect(alert(page)).toHaveText(t.name.taken);
  await expect(page.getByLabel(t.name.label)).toHaveValue("백마고지");
  await expect(h1(page)).toHaveText(t.name.title);
  await saveName(page, "  백마  ");
  await expect(h1(page)).toHaveText(ko.lobby.title);
});

test("a signed-in user without a display name sees the name step on public screens too", async ({ page }) => {
  await page.goto("/units");
  await expect(h1(page)).toHaveText(ko.units.title);
  await page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: ko.home.title, exact: true }).click();
  await page.getByRole("button", { name: t.signIn.google }).click();
  await expect(page).toHaveURL("/lobby");
  await page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: ko.leaderboard.title, exact: true }).click();
  await expect(page).toHaveURL("/leaderboard");
  await expect(h1(page)).toHaveText(t.name.title);
});

test("the e-mail link's value leaves the address at once and signs in only when the button is pressed", async ({ page }) => {
  await page.goto("/auth/confirm#token_hash=e2e-hash-1&type=email");
  await expect(h1(page)).toHaveText(ko.confirm.title);
  const submit = page.getByRole("button", { name: ko.confirm.submit });
  await expect(submit).toBeVisible();
  await expect(page).toHaveURL("/auth/confirm");
  expect(await page.content()).not.toContain("e2e-hash-1");
  // 로그인됐다면 이 자리에 이름 정하기가 뜬다
  await expect(h1(page)).toHaveText(ko.confirm.title);
  await submit.click();
  await expect(h1(page)).toHaveText(t.name.title);
  await expect(page).toHaveURL("/lobby");
  await saveName(page, "왜관");
  await expect(h1(page)).toHaveText(ko.lobby.title);
});

test("a used e-mail link says so, and the screen without a link has nothing to press", async ({ page }) => {
  await page.goto("/auth/confirm#token_hash=used&type=email");
  await page.getByRole("button", { name: ko.confirm.submit }).click();
  await expect(alert(page)).toHaveText(ko.confirm.used);
  await page.reload();
  await expect(page.getByText(ko.confirm.used)).toBeVisible();
  await expect(page.getByRole("button", { name: ko.confirm.submit })).toHaveCount(0);
  await page.getByRole("link", { name: ko.confirm.toHome }).click();
  await expect(page.getByRole("heading", { name: t.signIn.title })).toBeVisible();
});

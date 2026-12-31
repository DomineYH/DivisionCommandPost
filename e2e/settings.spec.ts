import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.account;
const k = t.keys;

const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const nav = (page: Page, title: string) =>
  page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: title, exact: true }).click();
const keyRow = (page: Page, provider: "anthropic" | "google") =>
  page
    .getByRole("table", { name: k.caption })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: k.providers[provider], exact: true }) });
const keyInput = (page: Page) => page.getByLabel(`${k.providers.anthropic} ${k.inputLabel}`);
const REGISTERED = new RegExp(`${k.registered} · \\d{4}-\\d{2}-\\d{2} ${k.registeredOn}`);

async function register(page: Page, value: string) {
  const row = keyRow(page, "anthropic");
  await row.getByRole("button", { name: k.register }).click();
  await keyInput(page).fill(value);
  await row.getByRole("button", { name: k.save }).click();
}

test.describe("signed out at start", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("E4: a named user signs out from settings, protected screens close again, and signing in again skips the name step", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: t.signIn.google }).click();
    await page.getByLabel(t.name.label).fill("재입대");
    await page.getByRole("button", { name: t.name.save }).click();
    await expect(h1(page)).toHaveText(ko.lobby.title);

    await nav(page, ko.settings.title);
    await page.getByRole("button", { name: t.signOut }).click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { name: t.signIn.title })).toBeVisible();
    await nav(page, ko.lobby.title);
    await expect(h1(page)).toHaveText(t.signInNeeded);

    await page.getByRole("button", { name: t.signIn.google }).click();
    await expect(h1(page)).toHaveText(ko.lobby.title);
  });
});

test("E6: changing the display name in settings saves it; a taken name is refused and the old name stays", async ({ page }) => {
  await page.goto("/settings");
  const name = page.getByRole("textbox", { name: t.name.label });
  await expect(name).toHaveValue("칠곡의밤");
  await name.fill("새 이름");
  await page.getByRole("button", { name: t.name.save }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText(t.name.saved);

  await name.fill("백마고지");
  await page.getByRole("button", { name: t.name.save }).click();
  await expect(alert(page)).toHaveText(t.name.taken);
  await expect(name).toHaveValue("백마고지");
  await nav(page, ko.home.title);
  await expect(page.getByText(`${t.signedInAs} 새 이름`)).toBeVisible();
});

test("E7: registering a key uses a hidden, unnamed, non-autocompleting input and then shows only the registration date", async ({ page }) => {
  await page.goto("/settings");
  const row = keyRow(page, "anthropic");
  await expect(row).toContainText(k.unregistered);
  await row.getByRole("button", { name: k.register }).click();
  const input = keyInput(page);
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("type", "password");
  await expect(input).toHaveAttribute("autocomplete", "off");
  await expect(input).toHaveAttribute("spellcheck", "false");
  await expect(input).not.toHaveAttribute("name");
  await expect(input).not.toHaveAttribute("value");
  await expect(input).toHaveValue("");
  await input.fill("sk-ant-e2e-0123456789abcdef");
  await row.getByRole("button", { name: k.save }).click();

  await expect(row).toContainText(REGISTERED);
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  await expect(row.getByRole("button", { name: k.replace })).toBeFocused();
  await expect(row.getByRole("button", { name: k.remove })).toBeVisible();
  await expect(keyRow(page, "google")).toContainText(k.unregistered);
});

test("E8: replacing opens an empty input; cancelling keeps the registration, saving replaces it", async ({ page }) => {
  await page.goto("/settings");
  await register(page, "sk-ant-e2e-first-0123456789");
  const row = keyRow(page, "anthropic");
  await expect(row).toContainText(REGISTERED);
  await row.getByRole("button", { name: k.replace }).click();
  await expect(keyInput(page)).toHaveValue("");
  await row.getByRole("button", { name: k.cancel }).click();
  await expect(row).toContainText(REGISTERED);

  await row.getByRole("button", { name: k.replace }).click();
  await keyInput(page).fill("sk-ant-e2e-second-0123456789");
  await row.getByRole("button", { name: k.save }).click();
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  await expect(row).toContainText(REGISTERED);
});

test("E9: deleting asks once in the same row, then the key is unregistered", async ({ page }) => {
  await page.goto("/settings");
  await register(page, "sk-ant-e2e-delete-0123456789");
  const row = keyRow(page, "anthropic");
  await row.getByRole("button", { name: k.remove }).click();
  await expect(row).toContainText(k.confirmRemove);
  await row.getByRole("button", { name: k.remove }).click();
  await expect(row).toContainText(k.unregistered);
  await expect(row.getByRole("button", { name: k.register })).toBeVisible();
});

test("E10: a malformed key shows the fixed error, clears the input and keeps the old registration", async ({ page }) => {
  await page.goto("/settings");
  await register(page, "sk-ant-e2e-keep-0123456789");
  const row = keyRow(page, "anthropic");
  await expect(row).toContainText(REGISTERED);
  await row.getByRole("button", { name: k.replace }).click();
  await keyInput(page).fill("short");
  await row.getByRole("button", { name: k.save }).click();
  await expect(row.getByRole("alert")).toHaveText(k.invalid);
  await expect(keyInput(page)).toHaveValue("");
  await row.getByRole("button", { name: k.cancel }).click();
  await expect(row).toContainText(REGISTERED);
});

test("E11: withdrawing shows what goes and what stays, can be cancelled, and signs out once confirmed", async ({ page }) => {
  const a = t.accountCard;
  await page.goto("/settings");
  const open = page.getByRole("button", { name: a.withdraw, exact: true });
  await expect(open).toHaveAccessibleDescription(a.withdrawNote);
  await open.click();
  const dialog = page.getByRole("dialog", { name: a.withdraw });
  for (const text of [...a.removes, ...a.keeps]) await expect(dialog.getByRole("listitem").filter({ hasText: text })).toBeVisible();
  await expect(dialog.getByText(a.warning)).toBeVisible();
  await expect(dialog.getByRole("button", { name: ko.ui.close })).toBeFocused();
  await dialog.getByRole("button", { name: a.cancel }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("textbox", { name: t.name.label })).toHaveValue("칠곡의밤");

  await open.click();
  await dialog.getByRole("button", { name: a.confirm }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: t.signIn.title })).toBeVisible();
  await nav(page, ko.settings.title);
  await expect(h1(page)).toHaveText(t.signInNeeded);
});

test("a withdrawal that fails after its window was closed says so on the card, and can be tried again", async ({ page }) => {
  // 가짜 서버는 기다리지 않고 답한다. 사용자를 지우는 순간에 창을 닫고 한 번 실패시켜, 보내는 동안 닫은 것을 만든다
  await page.addInitScript(() => {
    const remove = Map.prototype.delete;
    Map.prototype.delete = function (this: Map<unknown, unknown>, key: unknown) {
      const v = this.get(key);
      if (!v || typeof v !== "object" || !("loadouts" in v)) return remove.call(this, key);
      Map.prototype.delete = remove;
      document.querySelector<HTMLDialogElement>("dialog[open]")!.close();
      throw new Error("e2e: withdrawal failed");
    };
  });
  const a = t.accountCard;
  await page.goto("/settings");
  const open = page.getByRole("button", { name: a.withdraw, exact: true });
  const dialog = page.getByRole("dialog", { name: a.withdraw });
  await open.click();
  await dialog.getByRole("button", { name: a.confirm }).click();
  await expect(dialog).toBeHidden();
  await expect(alert(page)).toHaveText(t.errorGeneric);

  await open.click();
  await expect(alert(page)).toHaveCount(0);
  await dialog.getByRole("button", { name: a.confirm }).click();
  await expect(page).toHaveURL("/");
});

test("a failure that was seen in the withdrawal window does not come up again on the card", async ({ page }) => {
  await page.addInitScript(() => {
    const remove = Map.prototype.delete;
    Map.prototype.delete = function (this: Map<unknown, unknown>, key: unknown) {
      const v = this.get(key);
      if (v && typeof v === "object" && "loadouts" in v) throw new Error("e2e: withdrawal failed");
      return remove.call(this, key);
    };
  });
  const a = t.accountCard;
  await page.goto("/settings");
  const dialog = page.getByRole("dialog", { name: a.withdraw });
  for (const close of [() => dialog.getByRole("button", { name: a.cancel }).click(), () => page.keyboard.press("Escape")]) {
    await page.getByRole("button", { name: a.withdraw, exact: true }).click();
    await dialog.getByRole("button", { name: a.confirm }).click();
    await expect(dialog.getByRole("alert")).toHaveText(t.errorGeneric);
    await close();
    await expect(dialog).toBeHidden();
    await expect(alert(page)).toHaveCount(0);
  }
});

// 3: 설정에는 내 전적 한 줄과 순위표로 가는 길만 둔다(전체 표는 순위표 화면)
test("settings shows my record as one summary line with a link to the leaderboards", async ({ page }) => {
  const l = ko.leaderboard;
  await page.goto("/settings");
  const card = page.getByRole("region", { name: l.mine });
  await expect(card).toContainText(l.mineSummary(3, 1, 1)); // 사람 대 사람 2·1·1 + 사람 대 내장 AI 1·0·0
  await expect(card.getByRole("table")).toHaveCount(0);
  await card.getByRole("link", { name: l.toBoards }).click();
  await expect(h1(page)).toHaveText(l.title);
});

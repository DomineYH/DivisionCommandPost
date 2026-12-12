import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.devUi;

// 지금 초점을 가진 요소의 이름과, 초점 표시(외곽선)가 보이는지
async function focused(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const s = getComputedStyle(el);
    const name =
      el.getAttribute("aria-label") ?? el.closest("label")?.querySelector("span")?.textContent ?? el.textContent;
    return { name: name?.trim(), ring: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 };
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/dev/ui");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t.title);
});

test("Tab reaches each basic component with a visible focus ring", async ({ page }) => {
  const want: string[] = [
    t.primary,
    t.secondary,
    t.danger,
    t.roomCode,
    t.side,
    t.tabItems[0].label,
    t.openModal,
    t.showToast,
  ];
  const seen = new Map<string, boolean>();
  for (let i = 0; i < 40 && seen.size < want.length; i++) {
    await page.keyboard.press("Tab");
    const f = await focused(page);
    if (f.name && want.includes(f.name)) seen.set(f.name, f.ring);
  }
  expect(Object.fromEntries(seen)).toEqual(Object.fromEntries(want.map((w) => [w, true])));
  await expect(page.getByRole("button", { name: t.disabled })).toBeDisabled();
});

test("tabs move with the arrow keys", async ({ page }) => {
  const [first, second, third] = t.tabItems;
  await page.getByRole("tab", { name: first.label }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: second.label })).toBeFocused();
  await expect(page.getByRole("tabpanel")).toHaveText(second.text);
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: third.label })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: first.label })).toBeFocused();
});

test("modal keeps focus inside and closes with Escape", async ({ page }) => {
  const opener = page.getByRole("button", { name: t.openModal });
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: t.modalTitle });
  await expect(dialog).toBeVisible();
  for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    expect((await focused(page)).ring).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("modal keeps focus inside after clicking its text, and the close button closes it", async ({ page }) => {
  const opener = page.getByRole("button", { name: t.openModal });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: t.modalTitle });
  for (const [key, name] of [
    ["Shift+Tab", t.danger],
    ["Tab", ko.ui.close],
  ] as const) {
    await dialog.getByText(t.modalText).click();
    await page.keyboard.press(key);
    await expect(dialog.getByRole("button", { name })).toBeFocused();
  }
  await dialog.getByRole("button", { name: ko.ui.close }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("toast announces as a status", async ({ page }) => {
  await page.getByRole("button", { name: t.showToast }).click();
  await expect(page.getByRole("status")).toHaveText(t.toastText);
});

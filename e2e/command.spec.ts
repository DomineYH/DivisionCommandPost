import { expect, test, type Locator, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";
import { Recorder, ends, marker, needles, scan } from "./leak";

const t = ko.battle;
const w = t.window;
const c = ko.army.command;
const k = ko.account.keys;
// seed의 전투: demo 1인 대전, versus 친선전(내장 AI), ranked 순위전(수동), practice 연습전(양 진영 내 것, 외부 AI),
// league 리그전(외부 AI 구간 30분, 100분 전에 시작: 외부 AI 호출 넷째가 실패해 대체 행이 있다)
const MODES = ["manual", "builtin", "external"] as const;

const status = (page: Page) => page.getByRole("region", { name: t.status });
const dialog = (page: Page) => page.getByRole("dialog", { name: w.title });
const form = (page: Page, name: string) => dialog(page).getByRole("form", { name });
const mode = (scope: Locator, m: (typeof MODES)[number]) => scope.getByRole("radio", { name: c.modes[m], exact: true });
const column = (table: Locator, n: number) => table.locator(`tbody td:nth-child(${n})`).allInnerTexts();

// 전투 화면은 지도 그리기로 무겁다. 이 파일의 시험은 창을 여러 번 오가 단계가 많아 다른 스펙과 함께 돌면 90초(slow)를 넘긴다
test.describe.configure({ timeout: 180_000 });

async function open(page: Page, url: string) {
  await page.goto(url);
  await expect(status(page)).toBeVisible({ timeout: 15_000 });
}

// 클라이언트 이동: 새로 고치면 브라우저의 가짜 서버가 다시 seed되어 등록한 키가 사라진다
async function go(page: Page, url: string) {
  await page.evaluate((u) => (window as unknown as { next: { router: { push: (u: string) => void } } }).next.router.push(u), url);
  await expect(status(page)).toBeVisible({ timeout: 15_000 });
}

async function registerKey(page: Page, provider: "anthropic" | "google", key: string) {
  await page.goto("/settings");
  const row = page
    .getByRole("table", { name: k.caption })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: k.providers[provider], exact: true }) });
  await row.getByRole("button", { name: k.register }).click();
  await page.getByLabel(`${k.providers[provider]} ${k.inputLabel}`).fill(key);
  await row.getByRole("button", { name: k.save }).click();
  await expect(row.getByRole("button", { name: k.replace })).toBeVisible();
}

async function openWindow(page: Page, tab: "setup" | "aiLog") {
  await status(page)
    .getByRole("button", { name: tab === "setup" ? new RegExp(`^${t.commandSetup}:`) : t.aiLog })
    .click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("tab", { name: tab === "setup" ? t.commandSetup : t.aiLog })).toHaveAttribute("aria-selected", "true");
}

// 적용하는 시험은 개발 설정의 지연을 3초로 둔다: 반영 대기 표시는 ack의 appliesInMs에서 온다("3초 뒤 반영").
// 다른 작업의 e2e와 겹쳐 느린 화면에서도 대기 표시가 반영 전에 그려지게 한다
const slowApply = (page: Page) => page.addInitScript(() => localStorage.setItem("dcp.dev.delaySec", "3"));

// 적용: 대기 표시가 나왔다가 서버 반영으로 사라진다. 단언 시점에 놓치지 않게 상태 칸의 글자 변화를 모두 적어 둔다.
// 전투 화면은 지도 그리기로 주 스레드가 한 번에 0.7초쯤 막힌다(병렬 e2e에서는 더): 페이지 안 평가 하나가 몇 초 걸려 기다림을 넉넉히 둔다
const BUSY = { timeout: 20_000 };
async function apply(form: Locator) {
  const live = form.getByRole("status");
  await live.evaluate((el) => {
    const seen: string[] = [];
    (el as HTMLElement & { seen?: string[] }).seen = seen;
    new MutationObserver(() => seen.push(el.textContent ?? "")).observe(el, { childList: true, characterData: true, subtree: true });
  });
  await form.getByRole("button", { name: w.apply }).click();
  await expect.poll(() => live.evaluate((el) => (el as HTMLElement & { seen?: string[] }).seen), BUSY).toContain(w.applying(3));
  await expect(live).toHaveText("", BUSY);
  await expect(form.getByRole("button", { name: w.apply })).toBeDisabled();
}

// 지금부터 뜨는 알림의 글을 모두 적는다. 명령 패널의 조준 안내(role="status")는 알림이 아니다
async function recordToasts(page: Page) {
  const seen = await page.evaluateHandle(() => {
    const texts: string[] = [];
    new MutationObserver((records) => {
      for (const el of records.flatMap((r) => [...r.addedNodes]))
        if (el instanceof Element && el.matches('[role="status"]:not(aside *)')) texts.push(el.textContent ?? "");
    }).observe(document.body, { childList: true, subtree: true });
    return texts;
  });
  return () => seen.jsonValue();
}

async function closeWindow(page: Page) {
  await dialog(page).getByRole("button", { name: ko.ui.close }).click();
  await expect(dialog(page)).toBeHidden();
}

test("AI-1·AI-2·AI-5: a friendly offers all three modes; external AI shows provider, model, four efforts, interval, caps, key status and the notices", async ({ page }) => {
  await open(page, "/battle?match=versus");
  await openWindow(page, "setup");
  const d = dialog(page);
  await expect(d.getByText(w.band, { exact: true })).toBeVisible();
  await expect(d.getByText(w.opponentHidden)).toBeVisible();
  const mine = form(page, w.mySide(w.sides.attacker));
  for (const m of MODES) await expect(mode(mine, m)).toBeEnabled();
  await expect(mode(mine, "builtin")).toBeChecked();
  await expect(d.getByText(w.fallbackNote)).toHaveCount(0);

  await mode(mine, "external").check();
  await expect(mine.getByLabel(c.provider).locator("option")).toHaveText(["Anthropic", "Google"]);
  await expect(mine.getByLabel(c.model).locator("option")).toHaveText(["Claude Opus 5.5", "Claude Sonnet 5.5"]);
  await expect(mine.getByLabel(c.effort).locator("option")).toHaveText(["낮음", "보통", "높음", "최고"]);
  await expect(mine.getByLabel(c.interval).locator("option")).toHaveText(["15분", "30분", "60분"]);
  await expect(mine.getByLabel(c.callCap)).toHaveValue("72");
  await expect(mine.getByLabel(c.tokenCap)).toHaveValue("400000");
  await expect(mine.getByText(`${w.key("Anthropic")}: ${w.keyMissing}`)).toBeVisible();
  await expect(mine.getByRole("link", { name: w.toSettings })).toHaveAttribute("href", "/settings");
  await expect(mine.getByText(w.fallbackNote, { exact: true })).toBeVisible();
  await expect(mine.getByText(w.visibleOnly, { exact: true })).toBeVisible();
  await mine.getByLabel(c.provider).selectOption("google");
  await expect(mine.getByLabel(c.effort).locator("option")).toHaveText(["낮음", "보통", "높음"]);
});

test("apply: external AI without a key is refused with the reason; manual is applied after the delay and shows in the status bar", async ({ page }) => {
  await slowApply(page);
  await open(page, "/battle?match=versus");
  await openWindow(page, "setup");
  const mine = form(page, w.mySide(w.sides.attacker));

  // 키 없이 외부 AI를 적용하면 서버가 거부하고 이유를 보인다
  await mode(mine, "external").check();
  await mine.getByRole("button", { name: w.apply }).click();
  await expect(mine.getByRole("alert")).toHaveText(w.errors.key_missing);

  // 수동을 적용하면 지연(L초) 뒤 반영된다
  await mode(mine, "manual").check();
  await apply(mine);
  await closeWindow(page);
  await expect(status(page).getByRole("button", { name: `${t.commandSetup}: ${t.setupModes.manual}` })).toBeVisible();
});

test("ranked: external AI is disabled with the reason shown; manual and built-in AI stay selectable", async ({ page }) => {
  await open(page, "/battle?match=ranked");
  await openWindow(page, "setup");
  const mine = form(page, w.mySide(w.sides.attacker));
  await expect(mode(mine, "manual")).toBeEnabled();
  await expect(mode(mine, "builtin")).toBeEnabled();
  await expect(mode(mine, "external")).toBeDisabled();
  await expect(mine.getByText(c.rankedNoExternal)).toBeVisible();
  await expect(dialog(page).getByText(w.band, { exact: true })).toBeVisible();
});

test("AA-1: in practice both sides are mine, external AI only; each side's setup is applied to that side", async ({ page }) => {
  await slowApply(page);
  await registerKey(page, "google", "test-google-key-0001");
  await go(page, "/battle?match=practice");
  await openWindow(page, "setup");
  await expect(dialog(page).getByText(w.opponentHidden)).toHaveCount(0);
  const atk = form(page, w.sides.attacker), def = form(page, w.sides.defender);
  for (const side of [atk, def]) {
    await expect(mode(side, "manual")).toBeDisabled();
    await expect(mode(side, "builtin")).toBeDisabled();
    await expect(mode(side, "external")).toBeChecked();
    await expect(side.getByText(c.aiOnly)).toBeVisible();
  }
  await expect(def.getByLabel(c.model)).toHaveValue("gemini-pro");
  await expect(def.getByText(new RegExp(`^${w.key("Google")}: 등록됨 · \\d{4}-\\d{2}-\\d{2} 등록$`))).toBeVisible();
  await def.getByLabel(c.effort).selectOption("high");
  await apply(def);

  // 다시 열면 서버에서 읽은 값: 방어측만 바뀌었다
  await closeWindow(page);
  await openWindow(page, "setup");
  await expect(form(page, w.sides.defender).getByLabel(c.effort)).toHaveValue("high");
  await expect(form(page, w.sides.attacker).getByLabel(c.effort)).toHaveValue("medium");
});

// 연습전은 1배속(게임 1분 = 현실 1초), 구간 30분. 호출 상한이 그대로(72회)면 첫 대체는 넷째 호출의 실패(90분)라 그때 호출 수는 4다
test("AA-4: the user changes the call and token caps; the server keeps them, and past the call cap the side falls back to built-in AI", async ({ page }) => {
  await slowApply(page);
  await registerKey(page, "anthropic", "test-anthropic-key-0001");
  await go(page, "/battle?match=practice");
  await openWindow(page, "setup");
  const atk = form(page, w.sides.attacker);
  await atk.getByLabel(c.callCap).fill("1");
  await atk.getByLabel(c.tokenCap).fill("5000");
  await apply(atk);

  // 다시 열면 서버에서 읽은 값: 입력과 이번 전투 사용량 줄 모두 바뀐 상한이다
  await closeWindow(page);
  await openWindow(page, "setup");
  const again = form(page, w.sides.attacker);
  await expect(again.getByLabel(c.callCap)).toHaveValue("1");
  await expect(again.getByLabel(c.tokenCap)).toHaveValue("5000");
  const usage = again.getByText(/^이번 전투 호출 \d+ \/ 1회 · 토큰 [\d,]+ \/ 5,000$/);
  await expect(usage).toBeVisible();
  const before = Number((await usage.innerText()).match(/호출 (\d+)/)![1]);

  await dialog(page).getByRole("tab", { name: t.aiLog }).click();
  const tile = (name: string) => dialog(page).locator("dl > div").filter({ has: page.getByText(name, { exact: true }) }).locator("dd");
  await expect(tile(w.tiles.fallbacks)).toHaveText(/^[1-9]\d*$/, { timeout: 120_000 });
  expect(Number(await tile(w.tiles.calls).innerText())).toBeLessThanOrEqual(Math.max(before, 1));
});

test("AI-4·AI-5: the league log lists external and fallback orders with reasons, and filters them", async ({ page }) => {
  await open(page, "/battle?match=league");
  await page.getByRole("complementary", { name: t.panel }).getByRole("group", { name: t.groups }).getByRole("button", { name: "제11연대", exact: true }).click();
  await openWindow(page, "aiLog");
  const d = dialog(page);
  await expect(d.getByText(w.band, { exact: true })).toBeVisible();
  const tile = (name: string) => d.locator("dl > div").filter({ has: page.getByText(name, { exact: true }) }).locator("dd");
  await expect(tile(w.tiles.calls)).toHaveText(/^\d+$/);
  await expect(tile(w.tiles.avg)).toHaveText(/^\d+\.\d초$/);
  await expect(tile(w.tiles.fallbacks)).toHaveText(/^[1-9]\d*$/);
  await expect(tile(w.tiles.tokens)).toHaveText(/^[\d,]+$/);
  await expect(tile(w.tiles.setup)).toHaveText(w.external("Claude Sonnet 5.5", "보통", 30));

  const table = d.getByRole("table", { name: t.aiLog });
  await expect(table.getByRole("columnheader")).toHaveText(Object.values(w.cols));
  await expect(table.locator("tbody tr").first()).toBeVisible();
  expect(new Set(await column(table, 2))).toEqual(new Set([w.commanders.external, w.commanders.builtin_fallback]));
  for (const reason of await column(table, 5)) expect(reason).not.toBe("");

  const filter = (f: keyof typeof w.filters) => d.getByRole("group", { name: w.filter }).getByRole("button", { name: w.filters[f] }).click();
  await filter("external");
  expect(new Set(await column(table, 2))).toEqual(new Set([w.commanders.external]));
  await filter("fallback");
  expect(new Set(await column(table, 2))).toEqual(new Set([w.commanders.builtin_fallback]));
  await filter("selected");
  const units = await column(table, 3);
  expect(units.length).toBeGreaterThan(0);
  for (const u of units) expect(u).toMatch(/^제11연대 /);
});

test("AA-2·AA-4: the league setup is read-only, with this battle's calls and tokens against the caps", async ({ page }) => {
  await open(page, "/battle?match=league");
  await openWindow(page, "setup");
  const mine = form(page, w.mySide(w.sides.attacker));
  for (const m of MODES) await expect(mode(mine, m)).toBeDisabled();
  await expect(mine.getByLabel(c.model)).toBeDisabled();
  await expect(mine.getByText(w.leagueFixed)).toBeVisible();
  await expect(mine.getByRole("button", { name: w.apply })).toHaveCount(0);
  await expect(mine.getByText(/^이번 전투 호출 [1-9]\d* \/ 72회 · 토큰 [\d,]+ \/ 400,000$/)).toBeVisible();
});

// 리그전은 AI끼리의 전투다: 부대를 골라 볼 수만 있고, 명령 버튼·단축키·지도 우클릭·수동 지정이 없다(#43)
test("AI-3: in a league battle units can be picked and read, but there is no way to order them or take them into manual", async ({ page }) => {
  await open(page, "/battle?match=league");
  const panel = page.getByRole("complementary", { name: t.panel });
  const map = page.getByRole("img", { name: ko.map.label });
  const selection = panel.getByRole("region", { name: t.selection });
  await panel.getByRole("group", { name: t.groups }).getByRole("button", { name: "제11연대", exact: true }).click();
  await expect(selection.getByRole("heading", { name: t.many(3) })).toBeVisible();
  await expect(selection.getByText(t.aiCommand(t.setupModes.external))).toBeVisible();

  await expect(panel.getByRole("region", { name: t.commands, exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: t.toManual, exact: true })).toHaveCount(0);
  for (const key of ["m", "a", "f", "r"]) {
    await page.keyboard.press(key);
    await expect(map).toHaveAttribute("data-mode", "select");
  }
  // 명령을 냈다면 뜨는 알림(화면의 수동 지정이든 서버의 거부든)이 없고, 서버가 받은 수동 지정도 없다.
  // 알림은 3초면 사라져 느린 화면에서는 확인할 때 이미 없을 수 있다: 뜬 것을 모두 적고, 끝에 배속 키의 알림 하나만 남았는지 본다
  const toasts = await recordToasts(page);
  await page.keyboard.press("s");
  await page.waitForTimeout(500);
  await map.locator("canvas").click({ button: "right" });
  await page.waitForTimeout(500);
  await page.keyboard.press("1");
  await expect.poll(toasts, BUSY).toContain(t.fixedSpeed);
  expect(await toasts()).toEqual([t.fixedSpeed]);
  await expect(selection.getByRole("heading", { name: t.many(3) })).toBeVisible();
  await expect(selection.getByText(t.aiCommand(t.setupModes.external))).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(selection.getByText(t.leagueHelp)).toBeVisible();
});

for (const match of ["versus", "practice"])
  test(`AI-3: the ${match} battle keeps the order buttons, the shortcuts and manual`, async ({ page }) => {
    await open(page, `/battle?match=${match}`);
    const panel = page.getByRole("complementary", { name: t.panel });
    await panel.getByRole("group", { name: t.groups }).getByRole("button", { name: "제11연대", exact: true }).click();
    await expect(panel.getByRole("region", { name: t.commands, exact: true }).getByRole("button")).toHaveCount(5);
    await page.keyboard.press("m");
    await expect(page.getByRole("img", { name: ko.map.label })).toHaveAttribute("data-mode", "move");
    await page.keyboard.press("Escape");
    await panel.getByRole("button", { name: t.toManual, exact: true }).click();
    await expect(panel.getByText(t.manualMark, { exact: true })).toBeVisible(BUSY);
  });

test("solo: the window pauses the battle while open and closing restores the pace; an already paused battle stays paused", async ({ page }) => {
  await open(page, "/battle");
  const pause = status(page).locator(`button[aria-label="${t.pause}"]`); // 창이 열리면 바깥은 inert라 역할로 찾지 않는다
  const clock = status(page).locator("strong").first();
  await expect(pause).toHaveAttribute("aria-pressed", "false");

  await openWindow(page, "aiLog");
  await expect(dialog(page).getByText(w.paused)).toBeVisible();
  await expect(dialog(page).getByText(w.band, { exact: true })).toHaveCount(0);
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  const at = await clock.innerText();
  await page.waitForTimeout(2500); // 게임 1분 = 현실 1초(×1): 멈추지 않았다면 시각이 바뀐다
  await expect(clock).toHaveText(at);
  await dialog(page).getByRole("tab", { name: t.commandSetup }).click();
  await expect(dialog(page).getByText(w.opponentBuiltin)).toBeVisible();
  await closeWindow(page);
  await expect(pause).toHaveAttribute("aria-pressed", "false");

  await pause.click();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await openWindow(page, "setup");
  await closeWindow(page);
  await page.waitForTimeout(1500);
  await expect(pause).toHaveAttribute("aria-pressed", "true");
});

// 창이 열린 채 전투 화면을 떠나도(설정 링크) 창이 건 일시정지는 풀린다. 이미 멈춰 있던 전투는 떠났다 와도 멈춘 채다
test("solo: leaving the battle screen with the window open restores the pace it paused, and only that", async ({ page }) => {
  await open(page, "/battle");
  const pause = status(page).locator(`button[aria-label="${t.pause}"]`);
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await openWindow(page, "setup");
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  const mine = form(page, w.mySide(w.sides.attacker));
  await mode(mine, "external").check();
  await mine.getByRole("link", { name: w.toSettings }).click();
  await expect(page).toHaveURL(/settings/);
  await go(page, "/battle");
  await expect(pause).toHaveAttribute("aria-pressed", "false");

  await pause.click();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await openWindow(page, "setup");
  await mode(form(page, w.mySide(w.sides.attacker)), "external").check();
  await form(page, w.mySide(w.sides.attacker)).getByRole("link", { name: w.toSettings }).click();
  await expect(page).toHaveURL(/settings/);
  await go(page, "/battle");
  await page.waitForTimeout(1500);
  await expect(pause).toHaveAttribute("aria-pressed", "true");
});

// 화면이 키를 받지 않는다: 설정에서 등록한 키(전체·Base64·무작위 부분 8자 창·전체 앞뒤 8자)가 두 탭을 연 뒤에도 DOM(글자·속성), 가짜 서버의 요청·응답(JSON), 네트워크·저장소 어디에도 없다
test("key leak: a registered key appears nowhere in the DOM, the fake server's responses, or any other surface while both tabs are used", async ({ page, context }) => {
  // 가짜 서버는 요청·응답을 JSON으로 왕복시킨다(client.ts): 그 문자열마다 바늘을 찾는다. 응답 전부를 쌓아 두면 화면이 느려져
  // 찾은 바늘의 번호만 적는다. 응답을 실제로 훑었는지는 키 상태·지휘 설정·AI 기록 응답의 표지로 확인한다
  await page.addInitScript(() => {
    const stringify = JSON.stringify;
    JSON.stringify = function (this: unknown, ...a: Parameters<typeof stringify>) {
      const s = stringify.apply(this, a);
      const scan = (window as unknown as { __scan?: { needles: string[]; hits: number[]; cover: Record<string, boolean> } }).__scan;
      if (scan && typeof s === "string") {
        scan.needles.forEach((n, i) => s.includes(n) && scan.hits.push(i));
        for (const c of Object.keys(scan.cover)) if (s.includes(c)) scan.cover[c] = true;
      }
      return s;
    } as typeof stringify;
  });
  await slowApply(page);
  const rec = new Recorder(page);
  const key = marker();
  const ns = [...needles(key.full, key.secret), ...ends(key.full)];
  await registerKey(page, "anthropic", key.full);
  await page.evaluate((needles) => {
    const cover = { '"registered":true': false, '"mode":"external"': false, '"entries":': false };
    (window as unknown as { __scan: unknown }).__scan = { needles, hits: [], cover };
  }, ns);

  await go(page, "/battle?match=versus");
  await openWindow(page, "setup");
  const mine = form(page, w.mySide(w.sides.attacker));
  await mode(mine, "external").check();
  await expect(mine.getByText(new RegExp(`^${w.key("Anthropic")}: 등록됨 · \\d{4}-\\d{2}-\\d{2} 등록$`))).toBeVisible();
  await apply(mine);
  // 탭은 하나씩만 그려진다: 탭마다 DOM(글자·속성)을 찍어 둔다
  const dom = async () => `${await page.content()}\n${await page.evaluate(() => document.body.innerText)}`;
  const setupDom = await dom();
  await dialog(page).getByRole("tab", { name: t.aiLog }).click();
  await expect(dialog(page).getByRole("table", { name: t.aiLog })).toBeVisible();
  await expect(dialog(page).locator("dl dd").last()).toHaveText(w.external("Claude Opus 5.5", "보통", 30));
  const logDom = await dom();

  const fake = await page.evaluate(() => {
    const s = (window as unknown as { __scan: { hits: number[]; cover: Record<string, boolean> } }).__scan;
    return { hits: s.hits, cover: s.cover };
  });
  expect(fake.cover, "the fake server responses were scanned").toEqual({ '"registered":true': true, '"mode":"external"': true, '"entries":': true });
  expect(fake.hits, "fake server requests and responses holding the key (needle numbers)").toEqual([]);
  const surfaces = { ...(await rec.snapshot(page, context)), "dom.setupTab": setupDom, "dom.aiLogTab": logDom };
  expect(scan(surfaces, ns), "surfaces holding the key").toEqual([]);
});

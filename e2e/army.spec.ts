import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.army;
const l = ko.lobby;
const k = ko.account.keys;

// 한 문서 안에서만 가짜 서버가 이어진다: 두 번째 전투부터는 내비게이션으로 로비에 간다.
// 카탈로그(출하 자료, 비용·보유 상한): 국군 보병연대 18·3, 105mm 포병대대 (M3) 7·1. 북한군 보병연대 27·3, 76mm 포병대대 (ZiS-3) 7·2,
// SU-76 자주포대대 11·1, 정찰중대 3·2. 사단 본부는 0·1. 리그전 표준 편성은 내장 AI의 편성(일본군: 보병연대 3·야포병대대 2·수색연대 1·전차 1·공병 1).
const REG = "보병연대 (3개 대대)";
const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const remaining = (page: Page) => page.getByLabel(t.remaining);
const more = (page: Page, unit: string) => page.getByRole("button", { name: t.more(unit) });
const less = (page: Page, unit: string) => page.getByRole("button", { name: t.less(unit) });
const radio = (page: Page, name: string) => page.getByRole("radio", { name: new RegExp(`^${name}`) });
const submit = (page: Page) => page.getByRole("button", { name: t.submit });
const toBattle = (page: Page) => expect(page).toHaveURL(/\/battle\?match=[^&]+$/);

async function registerAnthropicKey(page: Page) {
  await expect(h1(page)).toHaveText(ko.settings.title);
  const row = page.getByRole("table", { name: k.caption }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: k.providers.anthropic, exact: true }) });
  await row.getByRole("button", { name: k.register }).click();
  await page.getByLabel(`${k.providers.anthropic} ${k.inputLabel}`).fill("sk-ant-e2e-army-0123456789");
  await row.getByRole("button", { name: k.save }).click();
  await expect(row).toContainText(k.registered);
}

async function expectExternalOnly(page: Page) {
  await expect(radio(page, t.command.modes.external)).toBeChecked();
  await expect(radio(page, t.command.modes.manual)).toBeDisabled();
  await expect(radio(page, t.command.modes.builtin)).toBeDisabled();
  await expect(page.getByText(t.command.aiOnly)).toBeVisible();
}

async function buy(page: Page, unit: string, n: number) {
  for (let i = 0; i < n; i++) await more(page, unit).click();
}

async function toLobby(page: Page, fresh: boolean) {
  if (fresh) await page.goto("/lobby");
  else await page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: l.title, exact: true }).click();
  await expect(h1(page)).toHaveText(l.title);
}

// 한 사람 방을 만들고 준비하면 바로 편성 화면이 열린다
async function oneSeatMatch(page: Page, o: { kind?: "solo" | "practice"; sides: "host_attacker" | "host_defender"; fresh?: boolean }) {
  await toLobby(page, o.fresh ?? true);
  await page.getByRole("radio", { name: new RegExp(`^${l.kinds[o.kind ?? "solo"]}`) }).check();
  await page.getByLabel(l.credits).selectOption("100");
  await page.getByLabel(l.sides).selectOption({ label: l.sideOptions[o.sides] });
  await page.getByRole("button", { name: l.create, exact: true }).click();
  await page.getByRole("button", { name: l.room.setReady, exact: true }).click();
  await expect(page).toHaveURL(/\/army\?match=[^&]+$/);
  await expect(h1(page)).toHaveText(t.title);
}

// 공개 대기실의 준비된 seed 방에 들어가 준비한다
async function joinSeedRoom(page: Page, host: string, fresh = true) {
  await toLobby(page, fresh);
  await page.getByRole("tab", { name: l.tabs.open }).click();
  await page.getByRole("button", { name: `${host} ${l.join}` }).click();
  await page.getByRole("button", { name: l.room.setReady, exact: true }).click();
  await expect(page).toHaveURL(/\/army\?match=[^&]+$/);
}

test("OR-1: pick a faction and buy within credits and caps; the + button locks at either limit", async ({ page }) => {
  await oneSeatMatch(page, { sides: "host_defender" });
  await expect(page.getByText(t.sideTitle(t.sides.defender, l.kinds.solo))).toBeVisible();
  await expect(remaining(page)).toHaveText("100");
  await expect(page.getByText(t.defenderNote)).toBeVisible();
  await expect(submit(page)).toBeDisabled();

  // 보정(#88)은 고르기 전에 라디오의 이름에서, 고른 뒤에 장부에서 알 수 있다
  const bonus = page.getByText(/^진영 보정:/);
  await expect(radio(page, "일본군")).toHaveAccessibleName(/방어 크레딧 1\.15배$/);
  await expect(radio(page, "중국군")).not.toHaveAccessibleName(/공격 점수/);
  await expect(bonus).toHaveCount(0);
  await radio(page, "일본군").check();
  await expect(remaining(page)).toHaveText("115");
  await expect(bonus).toHaveText("진영 보정: 방어할 때 크레딧을 1.15배 받는다. 역사 자료가 아닌 게임 규칙이다.");
  await buy(page, REG, 3);
  await expect(remaining(page)).toHaveText("46"); // 115 − 69

  await radio(page, "북한군").check();
  await expect(bonus).toHaveCount(0);
  await expect(remaining(page)).toHaveText("100");
  await expect(page.getByRole("link", { name: REG })).toHaveAttribute("href", "/units?unit=kpa-reg");
  await buy(page, REG, 3);
  await expect(more(page, REG)).toBeDisabled(); // 보유 상한 3
  await buy(page, "SU-76 자주포대대", 1);
  await buy(page, "76mm 포병대대 (ZiS-3)", 1);
  await expect(remaining(page)).toHaveText("1"); // 100 − 81 − 11 − 7
  await expect(more(page, "정찰중대")).toBeDisabled(); // 3 > 1
  await expect(more(page, "사단 본부")).toBeEnabled(); // 비용 0
  await less(page, REG).click();
  await expect(more(page, "정찰중대")).toBeEnabled();

  // 진영을 바꾸면 그 진영의 부대로 처음부터 산다
  await radio(page, "중국군").check();
  await expect(remaining(page)).toHaveText("100");
  await buy(page, REG, 2);
  await radio(page, t.command.modes.builtin).check();
  await submit(page).click();
  await toBattle(page);

  // 공격측은 1.3배를 서버가 곱해 준다
  await oneSeatMatch(page, { sides: "host_attacker", fresh: false });
  await expect(page.getByText(t.sideTitle(t.sides.attacker, l.kinds.solo))).toBeVisible();
  await expect(remaining(page)).toHaveText("130");
  await expect(page.getByText(t.attackerNote)).toBeVisible();
  await expect(radio(page, "일본군")).not.toHaveAccessibleName(/크레딧/);
  await radio(page, "중국군").check();
  await expect(radio(page, "중국군")).toHaveAccessibleName(/공격 점수 \+6$/);
  await expect(remaining(page)).toHaveText("130");
  await expect(bonus).toHaveText("진영 보정: 공격할 때 점수 6점을 갖고 시작한다. 역사 자료가 아닌 게임 규칙이다.");
});

test("OR-2: a saved loadout loads back with its faction; one over this match's credits is blocked until trimmed", async ({ page }) => {
  await oneSeatMatch(page, { sides: "host_attacker" });
  await radio(page, "북한군").check();
  await buy(page, REG, 3);
  await buy(page, "76mm 포병대대 (ZiS-3)", 1);
  await buy(page, "SU-76 자주포대대", 1);
  await buy(page, "정찰중대", 2);
  await expect(remaining(page)).toHaveText("25"); // 130 − 105
  await page.getByLabel(t.saved.name).fill("전면 공세");
  await page.getByRole("button", { name: t.saved.save }).click();
  await expect(page.getByRole("status").filter({ hasText: t.saved.savedToast })).toBeVisible();

  await radio(page, "국군").check();
  await expect(remaining(page)).toHaveText("130");
  await page.getByRole("button", { name: t.saved.load }).click();
  await expect(radio(page, "북한군")).toBeChecked();
  await expect(remaining(page)).toHaveText("25");

  // 방어측 100 크레딧 전투에서 같은 편성을 불러오면 화면이 막는다
  await oneSeatMatch(page, { sides: "host_defender", fresh: false });
  await expect(page.getByLabel(t.saved.pick)).toHaveValue(/.+/);
  await page.getByRole("button", { name: t.saved.load }).click();
  await expect(remaining(page)).toHaveText("-5");
  await expect(alert(page)).toHaveText(t.problems.credit_exceeded);
  await expect(submit(page)).toBeDisabled();
  await less(page, "정찰중대").click();
  await less(page, "정찰중대").click();
  await expect(alert(page)).toHaveCount(0);
  await submit(page).click();
  await toBattle(page);
});

test("AI-1: each side picks manual, built-in or external AI; external without a key stops at completion and points to settings", async ({ page }) => {
  await joinSeedRoom(page, "백마고지");
  for (const mode of Object.values(t.command.modes)) await expect(radio(page, mode)).toBeEnabled();
  await buy(page, REG, 1);
  await radio(page, t.command.modes.external).check();
  await page.getByLabel(t.command.provider).selectOption({ label: k.providers.anthropic });
  await page.getByLabel(t.command.model).selectOption({ label: "Claude Sonnet 5.5" });
  await submit(page).click();
  await expect(alert(page)).toContainText(t.keyMissing(k.providers.anthropic));
  await expect(page).toHaveURL(/\/army\?/);

  await alert(page).getByRole("link", { name: t.toSettings }).click();
  await registerAnthropicKey(page);

  await page.goBack();
  await expect(h1(page)).toHaveText(t.title);
  await buy(page, REG, 1);
  await radio(page, t.command.modes.external).check();
  await submit(page).click();
  await toBattle(page);
});

test("AI-8: a ranked match offers no external AI and says why", async ({ page }) => {
  await toLobby(page, true);
  await page.getByRole("button", { name: l.auto.enter }).click();
  await expect(page).toHaveURL(/\/army\?match=[^&]+$/);
  await expect(radio(page, t.command.modes.external)).toBeDisabled();
  await expect(page.getByText(t.command.rankedNoExternal)).toBeVisible();
  await expect(radio(page, t.command.modes.builtin)).toBeEnabled();
});

test("league: the standard loadout is shown read-only, command is external AI only with a fixed 30-minute interval", async ({ page }) => {
  await page.goto("/settings");
  await registerAnthropicKey(page);
  await joinSeedRoom(page, "장진호", false);
  const standard = page.getByRole("region", { name: t.standardTitle });
  await expect(standard).toContainText(t.standardNote);
  await expect(standard.getByRole("button")).toHaveCount(0);
  await expect(page.getByText(t.saved.title)).toHaveCount(0);
  await radio(page, "일본군").check();
  await expect(standard.getByRole("row").filter({ hasText: REG }).getByRole("cell").last()).toHaveText("3");
  await expect(standard.getByRole("link", { name: REG })).toHaveAttribute("href", "/units?unit=ija-reg");
  await expectExternalOnly(page);
  await expect(page.getByLabel(t.command.interval, { exact: false })).toBeDisabled();
  await expect(page.getByLabel(t.command.interval, { exact: false })).toHaveValue("30");
  await submit(page).click();
  await toBattle(page);
});

test("practice (AA-1·AA-4): one user sets external AI and the caps for both sides in turn; a side whose provider has no key is stopped", async ({ page }) => {
  await page.goto("/settings");
  await registerAnthropicKey(page);
  await oneSeatMatch(page, { kind: "practice", sides: "host_attacker", fresh: false });
  await expect(page.getByText(t.sideTitle(t.sides.attacker, l.kinds.practice))).toBeVisible();
  await expectExternalOnly(page);
  await expect(page.getByLabel(t.command.interval).locator("option")).toHaveText(["15분", "30분", "60분"]);
  await page.getByLabel(t.command.interval).selectOption("60");
  await page.getByLabel(t.command.callCap).fill("12");
  await page.getByLabel(t.command.tokenCap).fill("90000");
  await buy(page, REG, 1);
  await submit(page).click();

  await expect(page.getByText(t.sideTitle(t.sides.defender, l.kinds.practice))).toBeVisible();
  await expect(remaining(page)).toHaveText("100");
  await expectExternalOnly(page);
  // 35: 수비 쪽 차례는 공격 쪽 설정을 넘겨받지 않고 기본값으로 시작한다
  await expect(page.getByLabel(t.command.interval)).toHaveValue("30");
  await expect(page.getByLabel(t.command.callCap)).toHaveValue("72");
  await expect(page.getByLabel(t.command.tokenCap)).toHaveValue("400000");
  await page.getByLabel(t.command.provider).selectOption({ label: k.providers.google });
  await buy(page, REG, 1);
  await submit(page).click();
  await expect(alert(page)).toContainText(t.keyMissing(k.providers.google));
  await expect(page.getByText(t.sideTitle(t.sides.defender, l.kinds.practice))).toBeVisible();

  await page.getByLabel(t.command.provider).selectOption({ label: k.providers.anthropic });
  await expect(page.getByText(t.keyMissing(k.providers.google))).toHaveCount(0); // 16: 설정을 바꾸면 제출 전에 경고가 사라진다
  await page.getByLabel(t.command.callCap).fill("7");
  await page.getByLabel(t.command.tokenCap).fill("30000");
  await submit(page).click();
  await toBattle(page);
  // AA-4: 진영마다 편성에서 정한 상한이 서버에 실려 전투의 지휘 방식 창에 그 값으로 열린다
  const b = ko.battle;
  await page.getByRole("region", { name: b.status }).getByRole("button", { name: new RegExp(`^${b.commandSetup}:`) }).click();
  const win = page.getByRole("dialog", { name: b.window.title });
  const side = (s: "attacker" | "defender") => win.getByRole("form", { name: b.window.sides[s] });
  await expect(side("attacker").getByLabel(t.command.callCap)).toHaveValue("12");
  await expect(side("attacker").getByLabel(t.command.tokenCap)).toHaveValue("90000");
  await expect(side("defender").getByLabel(t.command.callCap)).toHaveValue("7");
  await expect(side("defender").getByLabel(t.command.tokenCap)).toHaveValue("30000");
  await win.getByRole("button", { name: ko.ui.close }).click();
  await expect(win).toBeHidden();
  // 두 진영 모두 냈다: 편성 화면으로 돌아오면 더 낼 진영이 없다
  await page.goBack();
  await expect(page.getByText(t.done)).toBeVisible();
});

test("a unit's name opens its codex entry in a new tab, keeping the loadout in progress", async ({ page, context }) => {
  await oneSeatMatch(page, { sides: "host_defender" });
  await buy(page, "105mm 포병대대 (M3)", 1);
  const [codex] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "105mm 포병대대 (M3)" }).click()]);
  await expect(codex).toHaveURL(/\/units\?unit=rok-m3$/);
  await expect(codex.getByRole("heading", { level: 2, name: "105mm 포병대대 (M3)" })).toBeVisible();
  await expect(remaining(page)).toHaveText("93");
});

// 15: 상한 숫자 입력을 비우면 0이 아니라 빈 칸으로 남고, 빈 칸으로는 낼 수 없다
test("clearing a cap input leaves it empty rather than 0, and typing again gives that value", async ({ page }) => {
  await oneSeatMatch(page, { kind: "practice", sides: "host_attacker" });
  const cap = page.getByLabel(t.command.callCap);
  await cap.fill("");
  await expect(cap).toHaveValue("");
  await cap.pressSequentially("15");
  await expect(cap).toHaveValue("15");
  const tokens = page.getByLabel(t.command.tokenCap);
  await tokens.fill("");
  await expect(tokens).toHaveValue("");
  expect(await tokens.evaluate((e: HTMLInputElement) => e.validity.valueMissing), "an empty cap blocks the form").toBe(true);
});

// #66: 편성 제한 시간과 나가기
const timer = (page: Page) => page.getByRole("timer", { name: ko.deploy.remaining });
const leave = (page: Page) => page.getByRole("button", { name: ko.deploy.loadout.leave });

test("leaving a queue match while choosing units goes back to the lobby, where auto matching looks for a new opponent", async ({ page }) => {
  await toLobby(page, true);
  await page.getByRole("button", { name: l.auto.enter }).click();
  await expect(page).toHaveURL(/\/army\?match=[^&]+$/);
  await expect(timer(page)).toHaveText(/^[45]:\d\d$/);
  await buy(page, REG, 1);
  await leave(page).click();
  await expect(page).toHaveURL("/lobby");
  await page.getByRole("button", { name: l.auto.enter }).click();
  await expect(page.getByRole("status").filter({ hasText: l.auto.waiting })).toBeVisible(); // 나온 경기로 돌아가지 않고 새 상대를 기다린다
});

test("when five minutes pass on the army screen it says the match is void and links to the lobby", async ({ page }) => {
  await page.clock.install();
  await joinSeedRoom(page, "백마고지");
  await expect(timer(page)).toHaveText(/^[45]:\d\d$/);
  await page.clock.fastForward("05:01");
  await expect(page.getByRole("status")).toHaveText([ko.deploy.loadout.voided]); // 배열이면 부대 표의 수량(status)이 사라질 때까지 기다린다
  await expect(submit(page)).toHaveCount(0);
  await page.getByRole("link", { name: t.toLobby }).click();
  await expect(h1(page)).toHaveText(l.title);
});

test("a one-person match shows no loadout time limit but can be left", async ({ page }) => {
  await oneSeatMatch(page, { sides: "host_attacker" });
  await expect(leave(page)).toBeVisible();
  await expect(timer(page)).toHaveCount(0);
  await leave(page).click();
  await expect(page).toHaveURL("/lobby");
});

// 편성을 냈는데 전투 화면이 늦게 열리는 동안 경기는 전투까지 갔다. 그때 누른 나가기는 기권이 아니다.
// 시계를 멈춰 알림을 막고, duel(상대가 먼저 낸 순위전)의 배치 10분은 시각만 옮겨 넘긴다
test("leaving from an army screen that is behind the match does not resign the battle, and the screen shows the way there", async ({ page }) => {
  await page.clock.install();
  await page.goto("/army?match=duel");
  await buy(page, REG, 1);
  let open = () => {};
  const held = new Promise<void>((r) => (open = r));
  await page.route(/\/battle\?/, async (route) => (await held, route.continue()));
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 2_000);
  const asked = page.waitForRequest(/\/battle\?/);
  await submit(page).click();
  await asked;
  await page.clock.setSystemTime(now + 11 * 60_000);
  await leave(page).click();
  await expect(page.getByRole("link", { name: t.toBattle })).toBeVisible();
  await expect(leave(page)).toHaveCount(0);

  open();
  await toBattle(page);
  await page.clock.resume();
  await expect(page.getByRole("region", { name: ko.battle.status })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(ko.battle.ended)).toHaveCount(0);
});
